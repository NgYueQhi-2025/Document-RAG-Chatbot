const EMBEDDING_DIMENSIONS = 1536;
const OPENAI_EMBEDDING_MODEL = process.env.OPENAI_EMBEDDING_MODEL || "text-embedding-3-small";
const providerAuthFailedUntil = new Map();
const AUTH_COOLDOWN_MS = 5 * 60 * 1000;

/**
 * L2-normalize a vector and guarantee exact target dimensionality (1536 for pgvector).
 */
function normalizeVector(vec, targetDim = EMBEDDING_DIMENSIONS) {
  const out = new Array(targetDim).fill(0);
  const len = Math.min(vec.length, targetDim);
  let normSq = 0;

  for (let i = 0; i < len; i++) {
    const val = Number(vec[i]) || 0;
    out[i] = val;
    normSq += val * val;
  }

  const norm = Math.sqrt(normSq);
  if (norm > 0) {
    for (let i = 0; i < targetDim; i++) {
      out[i] = out[i] / norm;
    }
  }
  return out;
}

/**
 * Deterministic 1536-dim lexical/semantic hash embedding fallback
 * (word unigrams + bigrams + character trigrams with sublinear TF weighting).
 * Ensures cosine search always works even when external embedding APIs are offline.
 */
function hashString(str, seed = 2166136261) {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function localFallbackEmbed(text) {
  const vec = new Array(EMBEDDING_DIMENSIONS).fill(0);
  const cleaned = String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return vec;

  const words = cleaned.split(" ").filter((w) => w.length > 1);
  const counts = new Map();

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    counts.set(`w:${w}`, (counts.get(`w:${w}`) || 0) + 2.0);
    if (i + 1 < words.length) {
      const bg = `b:${w}_${words[i + 1]}`;
      counts.set(bg, (counts.get(bg) || 0) + 1.5);
    }
    if (w.length >= 4) {
      for (let j = 0; j <= w.length - 3; j++) {
        const tri = `t:${w.slice(j, j + 3)}`;
        counts.set(tri, (counts.get(tri) || 0) + 0.35);
      }
    }
  }

  for (const [feature, rawWeight] of counts.entries()) {
    const weight = 1 + Math.log(rawWeight);
    const h1 = hashString(feature, 2166136261);
    const h2 = hashString(feature, 374761393);
    const idx = h1 % EMBEDDING_DIMENSIONS;
    const sign = (h2 & 1) === 0 ? 1 : -1;
    vec[idx] += sign * weight;
  }

  return normalizeVector(vec, EMBEDDING_DIMENSIONS);
}

/**
 * OpenAI text-embedding-3-small (1536 dims) batch embedding via REST API.
 */
async function embedWithOpenAI(texts) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  const response = await fetch("https://api.openai.com/v1/embeddings", {
    method: "POST",
    signal: AbortSignal.timeout(15000),
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: OPENAI_EMBEDDING_MODEL,
      input: texts,
      dimensions: EMBEDDING_DIMENSIONS,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => "");
    throw new Error(`OpenAI Embeddings HTTP ${response.status}: ${errText.slice(0, 200)}`);
  }

  const data = await response.json();
  if (!data?.data || data.data.length !== texts.length) {
    throw new Error("OpenAI Embeddings returned unexpected payload shape");
  }

  const sorted = [...data.data].sort((a, b) => a.index - b.index);
  return {
    embeddings: sorted.map((item) => normalizeVector(item.embedding, EMBEDDING_DIMENSIONS)),
    model: `openai:${OPENAI_EMBEDDING_MODEL}`,
  };
}

/**
 * Google Gemini embedding (gemini-embedding-001 with outputDimensionality: 1536,
 * or text-embedding-004 normalized to 1536 dims).
 */
async function embedWithGemini(texts, taskType = "RETRIEVAL_DOCUMENT") {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;

  const candidateModels = [
    process.env.GEMINI_EMBEDDING_MODEL,
    "gemini-embedding-001",
    "text-embedding-004",
  ].filter(Boolean);

  let lastError = null;

  for (const model of candidateModels) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:batchEmbedContents?key=${encodeURIComponent(apiKey)}`;
      const requests = texts.map((text) => {
        const req = {
          model: `models/${model}`,
          content: { parts: [{ text: String(text || " ") }] },
          taskType,
        };
        if (model.includes("gemini-embedding")) {
          req.outputDimensionality = EMBEDDING_DIMENSIONS;
        }
        return req;
      });

      const response = await fetch(endpoint, {
        method: "POST",
        signal: AbortSignal.timeout(15000),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requests }),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        lastError = new Error(`Gemini ${model} HTTP ${response.status}: ${errText.slice(0, 200)}`);
        continue;
      }

      const data = await response.json();
      if (!Array.isArray(data?.embeddings) || data.embeddings.length !== texts.length) {
        lastError = new Error(`Gemini ${model} returned unexpected payload`);
        continue;
      }

      return {
        embeddings: data.embeddings.map((item) =>
          normalizeVector(item.values || [], EMBEDDING_DIMENSIONS)
        ),
        model: `gemini:${model}`,
      };
    } catch (err) {
      lastError = err;
    }
  }

  if (lastError) throw lastError;
  return null;
}

/**
 * Generate embeddings for a batch of texts using the configured provider chain:
 * 1. OpenAI text-embedding-3-small (1536 dims)
 * 2. Gemini gemini-embedding-001 / text-embedding-004 (1536 dims)
 * 3. Deterministic local semantic hash fallback (1536 dims)
 */
async function embedBatch(texts, options = {}) {
  const safeTexts = texts.map((t) => String(t || "").trim() || " ");
  const taskType = options.taskType || "RETRIEVAL_DOCUMENT";
  const preferred = (process.env.EMBEDDING_PROVIDER || "").toLowerCase();

  const providers = [];
  if (preferred === "gemini") {
    providers.push("gemini", "openai");
  } else {
    providers.push("openai", "gemini");
  }

  // Batch in chunks of 32 for API rate-limit and payload safety
  const BATCH_SIZE = 32;
  const allEmbeddings = [];
  let usedModel = null;
  let activeProvider = null;

  for (const provider of providers) {
    const failedUntil = providerAuthFailedUntil.get(provider) || 0;
    if (Date.now() < failedUntil) continue;
    try {
      const tempEmbeddings = [];
      let providerModel = null;

      for (let i = 0; i < safeTexts.length; i += BATCH_SIZE) {
        const slice = safeTexts.slice(i, i + BATCH_SIZE);
        const result =
          provider === "openai"
            ? await embedWithOpenAI(slice)
            : await embedWithGemini(slice, taskType);

        if (!result) {
          providerModel = null;
          break;
        }
        tempEmbeddings.push(...result.embeddings);
        providerModel = result.model;
      }

      if (providerModel && tempEmbeddings.length === safeTexts.length) {
        allEmbeddings.push(...tempEmbeddings);
        usedModel = providerModel;
        activeProvider = provider;
        break;
      }
    } catch (err) {
      if (String(err?.message || "").includes("HTTP 401") || String(err?.message || "").includes("HTTP 403")) {
        providerAuthFailedUntil.set(provider, Date.now() + AUTH_COOLDOWN_MS);
      }
      console.warn(`[embedder] ${provider} failed, trying next provider:`, err.message);
    }
  }

  if (!activeProvider) {
    console.warn("[embedder] Using deterministic 1536-dim local fallback embeddings.");
    for (const t of safeTexts) {
      allEmbeddings.push(localFallbackEmbed(t));
    }
    usedModel = "local:hashed-semantic-1536";
  }

  return {
    embeddings: allEmbeddings,
    model: usedModel,
    dimensions: EMBEDDING_DIMENSIONS,
  };
}

/**
 * Generate a single 1536-dim embedding vector for a query or chunk.
 */
async function embed(text, options = {}) {
  const { embeddings, model } = await embedBatch([text], {
    taskType: options.taskType || "RETRIEVAL_QUERY",
  });
  return {
    embedding: embeddings[0],
    model,
    dimensions: EMBEDDING_DIMENSIONS,
  };
}

module.exports = {
  embed,
  embedBatch,
  localFallbackEmbed,
  normalizeVector,
  EMBEDDING_DIMENSIONS,
};
