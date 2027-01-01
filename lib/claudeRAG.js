/**
 * RAG Answer Generation & SSE Token Streaming Module
 * Supports:
 *   1. Anthropic Claude (Messages API streaming) when ANTHROPIC_API_KEY is set
 *   2. Google Gemini (Generative Language API SSE streaming) when GEMINI_API_KEY is set
 *   3. OpenAI Chat Completions (SSE streaming) when OPENAI_API_KEY is set
 *   4. Grounded extractive fallback if all external providers fail
 */

function buildRAGSystemPrompt(documentTitle) {
  return [
    `You are a precise, helpful AI document analyst answering questions about "${documentTitle || "the uploaded PDF document"}".`,
    "",
    "STRICT GROUNDING & CITATION RULES:",
    "1. Base your answer strictly on the retrieved context chunks provided below.",
    "2. Cite supporting evidence inline using square brackets like [Source 1], [Source 2], etc., immediately after each claim.",
    "3. If multiple sources support a statement, cite them like [Source 1][Source 3].",
    "4. If the provided context does not contain enough information to answer the question, explicitly state what is missing rather than inventing facts.",
    "5. Keep answers well-structured, clear, and concise (use short paragraphs or bullet points when appropriate).",
  ].join("\n");
}

function buildContextBlock(chunks) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return "No relevant document chunks were retrieved.";
  }

  return chunks
    .map((chunk, idx) => {
      const sourceNum = idx + 1;
      const pct = Math.round(Math.max(0, Math.min(1, Number(chunk.similarity || 0))) * 100);
      return [
        `[Source ${sourceNum} | Chunk #${chunk.chunkIndex + 1} | Est. Page ${chunk.pageEstimate || 1} | Cosine Similarity ${pct}%]`,
        chunk.content,
      ].join("\n");
    })
    .join("\n\n---\n\n");
}

function buildUserPrompt(query, chunks) {
  return [
    "RETRIEVED DOCUMENT CONTEXT (Top-5 Cosine Similarity Chunks):",
    "",
    buildContextBlock(chunks),
    "",
    "USER QUESTION:",
    query,
    "",
    "Provide a grounded answer with inline [Source N] citations:",
  ].join("\n");
}

/**
 * Helper to iterate SSE `data:` payloads from a fetch ReadableStream.
 */
async function* parseSSEStream(bodyStream) {
  const reader = bodyStream.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() || "";

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (!payload || payload === "[DONE]") continue;
        yield payload;
      }
    }
    if (buffer.trim().startsWith("data:")) {
      const payload = buffer.trim().slice(5).trim();
      if (payload && payload !== "[DONE]") yield payload;
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * Stream answer from Anthropic Claude Messages API.
 */
async function* streamAnthropic({ systemPrompt, userPrompt, history = [] }) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return;

  const model = process.env.ANTHROPIC_MODEL || "claude-3-5-sonnet-20241022";
  const messages = [
    ...history.slice(-6).map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content || ""),
    })),
    { role: "user", content: userPrompt },
  ];

  const response = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model,
      max_tokens: 1500,
      temperature: 0.2,
      stream: true,
      system: systemPrompt,
      messages,
    }),
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => "");
    throw new Error(`Anthropic HTTP ${response.status}: ${errText.slice(0, 220)}`);
  }

  for await (const payload of parseSSEStream(response.body)) {
    try {
      const event = JSON.parse(payload);
      if (event.type === "content_block_delta" && event.delta?.text) {
        yield { token: event.delta.text, model: `claude:${model}` };
      }
    } catch {
      // ignore non-JSON SSE events
    }
  }
}

/**
 * Stream answer from Google Gemini API (streamGenerateContent?alt=sse).
 */
async function* streamGemini({ systemPrompt, userPrompt, history = [] }) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return;

  const candidateModels = [
    process.env.GEMINI_MODEL,
    "gemini-2.5-flash",
    "gemini-2.0-flash",
    "gemini-1.5-flash",
  ].filter((m, idx, arr) => Boolean(m) && arr.indexOf(m) === idx);

  const contents = [
    ...history.slice(-6).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: String(m.content || "") }],
    })),
    {
      role: "user",
      parts: [{ text: userPrompt }],
    },
  ];

  let lastError = null;

  for (const model of candidateModels) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 2048,
        },
      }),
    });

    if (!response.ok || !response.body) {
      const errText = await response.text().catch(() => "");
      lastError = new Error(`Gemini (${model}) HTTP ${response.status}: ${errText.slice(0, 220)}`);
      continue;
    }

    let yieldedAny = false;
    for await (const payload of parseSSEStream(response.body)) {
      try {
        const chunk = JSON.parse(payload);
        const parts = chunk?.candidates?.[0]?.content?.parts || [];
        for (const part of parts) {
          if (part?.text) {
            yieldedAny = true;
            yield { token: part.text, model: `gemini:${model}` };
          }
        }
      } catch {
        // skip malformed SSE chunk
      }
    }

    if (yieldedAny) return;
    lastError = new Error(`Gemini (${model}) stream ended with no text tokens`);
  }

  if (lastError) throw lastError;
}

/**
 * Stream answer from OpenAI Chat Completions API.
 */
async function* streamOpenAI({ systemPrompt, userPrompt, history = [] }) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return;

  const model = process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini";
  const messages = [
    { role: "system", content: systemPrompt },
    ...history.slice(-6).map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content || ""),
    })),
    { role: "user", content: userPrompt },
  ];

  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 1500,
      stream: true,
      messages,
    }),
  });

  if (!response.ok || !response.body) {
    const errText = await response.text().catch(() => "");
    throw new Error(`OpenAI HTTP ${response.status}: ${errText.slice(0, 220)}`);
  }

  for await (const payload of parseSSEStream(response.body)) {
    try {
      const chunk = JSON.parse(payload);
      const token = chunk?.choices?.[0]?.delta?.content;
      if (token) {
        yield { token, model: `openai:${model}` };
      }
    } catch {
      // skip
    }
  }
}

/**
 * Grounded extractive fallback if no remote LLM provider succeeds.
 */
async function* streamExtractiveFallback({ query, chunks, errors }) {
  const header = `Based on the top matching passages retrieved from the document for **"${query}"**:\n\n`;
  const bullets = chunks
    .slice(0, 3)
    .map((c, idx) => {
      const snippet = c.content.replace(/\s+/g, " ").trim().slice(0, 280);
      return `- ${snippet}${c.content.length > 280 ? "..." : ""} [Source ${idx + 1}]`;
    })
    .join("\n\n");

  const footer =
    errors.length > 0
      ? `\n\n> *Note: Live LLM generation was unavailable (${errors[0]}), so a grounded extractive summary from your retrieved chunks is shown above.*`
      : "";

  const fullText = `${header}${bullets}${footer}`;
  const words = fullText.split(/(\s+)/);
  for (const w of words) {
    if (!w) continue;
    yield { token: w, model: "local:extractive-rag" };
    await new Promise((r) => setTimeout(r, 12));
  }
}

/**
 * Unified streaming RAG generator with automatic provider fallback.
 * Priority: Anthropic Claude -> Google Gemini -> OpenAI -> Grounded Extractive Fallback
 */
async function* streamRAGAnswer({ query, chunks, history = [], documentTitle = "" }) {
  const systemPrompt = buildRAGSystemPrompt(documentTitle);
  const userPrompt = buildUserPrompt(query, chunks);

  const providers = [];
  if (process.env.ANTHROPIC_API_KEY) providers.push({ name: "anthropic", fn: streamAnthropic });
  if (process.env.GEMINI_API_KEY) providers.push({ name: "gemini", fn: streamGemini });
  if (process.env.OPENAI_API_KEY) providers.push({ name: "openai", fn: streamOpenAI });

  const errors = [];

  for (const provider of providers) {
    try {
      let emitted = false;
      for await (const piece of provider.fn({ systemPrompt, userPrompt, history })) {
        emitted = true;
        yield piece;
      }
      if (emitted) return;
    } catch (err) {
      console.warn(`[claudeRAG] ${provider.name} streaming failed:`, err.message);
      errors.push(err.message);
    }
  }

  for await (const piece of streamExtractiveFallback({ query, chunks, errors })) {
    yield piece;
  }
}

/**
 * Non-streaming convenience helper (preserves starter-kit signature).
 */
async function getAnswer(query, context) {
  const chunks = Array.isArray(context)
    ? context
    : [{ chunkIndex: 0, content: String(context || ""), similarity: 1, pageEstimate: 1 }];
  let out = "";
  for await (const piece of streamRAGAnswer({ query, chunks })) {
    out += piece.token;
  }
  return out;
}

module.exports = {
  streamRAGAnswer,
  getAnswer,
  buildRAGSystemPrompt,
  buildContextBlock,
};
