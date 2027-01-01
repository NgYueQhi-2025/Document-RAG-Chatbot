const fs = require("fs");
const path = require("path");
const { createClient } = require("@supabase/supabase-js");

const DATA_DIR = path.join(process.cwd(), ".data");
const STORE_PATH = path.join(DATA_DIR, "rag-store.json");
const UPLOAD_DIR = path.join(process.cwd(), ".data", "uploads");

let supabaseClient = null;
let supabaseHealthCache = { checkedAt: 0, ready: false, reason: "Not checked" };
const HEALTH_TTL_MS = 15000;

function ensureLocalDirs() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

function readLocalStore() {
  ensureLocalDirs();
  if (!fs.existsSync(STORE_PATH)) {
    return { documents: [], chunks: [], messages: [] };
  }
  try {
    const raw = fs.readFileSync(STORE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return {
      documents: Array.isArray(parsed.documents) ? parsed.documents : [],
      chunks: Array.isArray(parsed.chunks) ? parsed.chunks : [],
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
    };
  } catch {
    return { documents: [], chunks: [], messages: [] };
  }
}

function writeLocalStore(store) {
  ensureLocalDirs();
  fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2), "utf8");
}

function getSupabaseClient() {
  const url = process.env.SUPABASE_URL;
  const key =
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_ANON_KEY;

  if (!url || !key) return null;
  if (!supabaseClient) {
    supabaseClient = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return supabaseClient;
}

async function checkSupabaseReady(force = false) {
  const now = Date.now();
  if (!force && now - supabaseHealthCache.checkedAt < HEALTH_TTL_MS) {
    return supabaseHealthCache;
  }

  const client = getSupabaseClient();
  if (!client) {
    supabaseHealthCache = {
      checkedAt: now,
      ready: false,
      configured: false,
      reason: "SUPABASE_URL or SUPABASE_SECRET_KEY is not configured",
    };
    return supabaseHealthCache;
  }

  try {
    const queryPromise = client.from("documents").select("id").limit(1);
    const timeoutPromise = new Promise((_, reject) =>
      setTimeout(() => reject(new Error("Supabase health check timed out")), 4000)
    );
    const { error } = await Promise.race([queryPromise, timeoutPromise]);
    if (error) {
      supabaseHealthCache = {
        checkedAt: now,
        ready: false,
        configured: true,
        reason: error.message || "Supabase tables not initialized",
      };
      return supabaseHealthCache;
    }

    supabaseHealthCache = {
      checkedAt: now,
      ready: true,
      configured: true,
      reason: "Connected to Supabase PostgreSQL + pgvector",
    };
    return supabaseHealthCache;
  } catch (err) {
    supabaseHealthCache = {
      checkedAt: now,
      ready: false,
      configured: true,
      reason: err?.message || "Supabase connection error",
    };
    return supabaseHealthCache;
  }
}

function formatVectorLiteral(vec) {
  if (!Array.isArray(vec)) return null;
  return `[${vec.map((n) => (Number.isFinite(n) ? Number(n.toFixed(6)) : 0)).join(",")}]`;
}

function parseVectorLiteral(val) {
  if (Array.isArray(val)) return val.map(Number);
  if (typeof val === "string") {
    const cleaned = val.trim().replace(/^\[/, "").replace(/\]$/, "");
    if (!cleaned) return [];
    return cleaned.split(",").map(Number);
  }
  return [];
}

function getUploadPath(documentId) {
  ensureLocalDirs();
  return path.join(UPLOAD_DIR, `${documentId}.pdf`);
}

function saveUploadedFile(documentId, buffer) {
  const dest = getUploadPath(documentId);
  fs.writeFileSync(dest, buffer);
  return dest;
}

function readUploadedFile(documentId) {
  const dest = getUploadPath(documentId);
  if (!fs.existsSync(dest)) return null;
  return fs.readFileSync(dest);
}

function removeUploadedFile(documentId) {
  const dest = getUploadPath(documentId);
  if (fs.existsSync(dest)) {
    try {
      fs.unlinkSync(dest);
    } catch {
      // ignore cleanup error
    }
  }
}

async function getStorageStatus() {
  const health = await checkSupabaseReady();
  return {
    mode: health.ready ? "supabase-pgvector" : "local-fallback",
    supabaseConfigured: Boolean(health.configured),
    supabaseReady: Boolean(health.ready),
    reason: health.reason,
  };
}

async function createDocument(doc) {
  const now = new Date().toISOString();
  const record = {
    id: doc.id,
    title: doc.title,
    file_name: doc.file_name || doc.fileName || `${doc.title}.pdf`,
    file_size: Number(doc.file_size || doc.fileSize || 0),
    page_count: Number(doc.page_count || 0),
    char_count: Number(doc.char_count || 0),
    chunk_count: Number(doc.chunk_count || 0),
    status: doc.status || "uploaded",
    error_message: doc.error_message || null,
    embedding_model: doc.embedding_model || null,
    raw_text: doc.raw_text || null,
    created_at: doc.created_at || now,
    updated_at: now,
  };

  const health = await checkSupabaseReady();
  if (health.ready) {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from("documents")
      .insert(record)
      .select("*")
      .single();
    if (!error && data) return data;
    console.warn("[db] Supabase createDocument failed, falling back to local:", error?.message);
  }

  const store = readLocalStore();
  store.documents.unshift(record);
  writeLocalStore(store);
  return record;
}

async function updateDocument(id, patch) {
  const updatedPatch = {
    ...patch,
    updated_at: new Date().toISOString(),
  };

  const health = await checkSupabaseReady();
  if (health.ready) {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from("documents")
      .update(updatedPatch)
      .eq("id", id)
      .select("*")
      .single();
    if (!error && data) return data;
    console.warn("[db] Supabase updateDocument failed, falling back to local:", error?.message);
  }

  const store = readLocalStore();
  const idx = store.documents.findIndex((d) => d.id === id);
  if (idx === -1) return null;
  store.documents[idx] = { ...store.documents[idx], ...updatedPatch };
  writeLocalStore(store);
  return store.documents[idx];
}

async function getDocument(id) {
  const health = await checkSupabaseReady();
  if (health.ready) {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from("documents")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (!error && data) return data;
  }

  const store = readLocalStore();
  return store.documents.find((d) => d.id === id) || null;
}

async function listDocuments() {
  const health = await checkSupabaseReady();
  if (health.ready) {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from("documents")
      .select("id,title,file_name,file_size,page_count,char_count,chunk_count,status,error_message,embedding_model,created_at,updated_at")
      .order("created_at", { ascending: false });
    if (!error && Array.isArray(data)) return data;
  }

  const store = readLocalStore();
  return store.documents
    .map(({ raw_text, ...meta }) => meta)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
}

async function deleteDocument(id) {
  removeUploadedFile(id);

  const health = await checkSupabaseReady();
  if (health.ready) {
    const client = getSupabaseClient();
    const { error } = await client.from("documents").delete().eq("id", id);
    if (!error) return true;
  }

  const store = readLocalStore();
  store.documents = store.documents.filter((d) => d.id !== id);
  store.chunks = store.chunks.filter((c) => c.document_id !== id);
  store.messages = store.messages.filter((m) => m.document_id !== id);
  writeLocalStore(store);
  return true;
}

async function replaceDocumentChunks(documentId, chunks) {
  const health = await checkSupabaseReady();
  if (health.ready) {
    const client = getSupabaseClient();
    const { error: delError } = await client
      .from("document_chunks")
      .delete()
      .eq("document_id", documentId);
    if (delError) {
      throw new Error(`Failed to clear existing chunks: ${delError.message}`);
    }

    const batchSize = 50;
    for (let i = 0; i < chunks.length; i += batchSize) {
      const batch = chunks.slice(i, i + batchSize).map((chunk) => ({
        document_id: documentId,
        chunk_index: chunk.chunkIndex,
        content: chunk.content,
        token_count: chunk.tokenCount,
        page_estimate: chunk.pageEstimate || 1,
        metadata: chunk.metadata || {},
        embedding: formatVectorLiteral(chunk.embedding),
      }));

      const { error: insError } = await client.from("document_chunks").insert(batch);
      if (insError) {
        throw new Error(`Failed to store pgvector chunks: ${insError.message}`);
      }
    }
    return { storedCount: chunks.length, storage: "supabase-pgvector" };
  }

  const store = readLocalStore();
  store.chunks = store.chunks.filter((c) => c.document_id !== documentId);
  const now = new Date().toISOString();
  const nextIdStart =
    store.chunks.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;

  chunks.forEach((chunk, offset) => {
    store.chunks.push({
      id: nextIdStart + offset,
      document_id: documentId,
      chunk_index: chunk.chunkIndex,
      content: chunk.content,
      token_count: chunk.tokenCount,
      page_estimate: chunk.pageEstimate || 1,
      metadata: chunk.metadata || {},
      embedding: chunk.embedding,
      created_at: now,
    });
  });

  writeLocalStore(store);
  return { storedCount: chunks.length, storage: "local-fallback" };
}

async function getDocumentChunks(documentId) {
  const health = await checkSupabaseReady();
  if (health.ready) {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from("document_chunks")
      .select("id,document_id,chunk_index,content,token_count,page_estimate,metadata,embedding,created_at")
      .eq("document_id", documentId)
      .order("chunk_index", { ascending: true });
    if (!error && Array.isArray(data)) {
      return data.map((row) => ({
        ...row,
        embedding: parseVectorLiteral(row.embedding),
      }));
    }
  }

  const store = readLocalStore();
  return store.chunks
    .filter((c) => c.document_id === documentId)
    .sort((a, b) => a.chunk_index - b.chunk_index);
}

async function matchDocumentChunksPgvector(documentId, queryEmbedding, topK = 5) {
  const health = await checkSupabaseReady();
  if (!health.ready) return null;

  const client = getSupabaseClient();
  const { data, error } = await client.rpc("match_document_chunks", {
    query_embedding: formatVectorLiteral(queryEmbedding),
    target_document_id: documentId,
    match_count: topK,
    similarity_threshold: -1.0,
  });

  if (error || !Array.isArray(data)) {
    console.warn("[db] match_document_chunks RPC unavailable, using client cosine fallback:", error?.message);
    return null;
  }

  return data.map((row) => ({
    id: row.id,
    documentId: row.document_id,
    chunkIndex: row.chunk_index,
    content: row.content,
    tokenCount: row.token_count,
    pageEstimate: row.page_estimate,
    metadata: row.metadata || {},
    similarity: Number(row.similarity || 0),
    searchEngine: "pgvector-cosine",
  }));
}

async function addChatMessage({ documentId, role, content, sources = [], model = null }) {
  const now = new Date().toISOString();
  const health = await checkSupabaseReady();
  if (health.ready) {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from("chat_messages")
      .insert({
        document_id: documentId,
        role,
        content,
        sources,
        model,
        created_at: now,
      })
      .select("*")
      .single();
    if (!error && data) return data;
  }

  const store = readLocalStore();
  const nextId =
    store.messages.reduce((max, item) => Math.max(max, Number(item.id) || 0), 0) + 1;
  const record = {
    id: nextId,
    document_id: documentId,
    role,
    content,
    sources,
    model,
    created_at: now,
  };
  store.messages.push(record);
  writeLocalStore(store);
  return record;
}

async function getChatMessages(documentId) {
  const health = await checkSupabaseReady();
  if (health.ready) {
    const client = getSupabaseClient();
    const { data, error } = await client
      .from("chat_messages")
      .select("*")
      .eq("document_id", documentId)
      .order("created_at", { ascending: true });
    if (!error && Array.isArray(data)) return data;
  }

  const store = readLocalStore();
  return store.messages
    .filter((m) => m.document_id === documentId)
    .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
}

async function clearChatMessages(documentId) {
  const health = await checkSupabaseReady();
  if (health.ready) {
    const client = getSupabaseClient();
    const { error } = await client
      .from("chat_messages")
      .delete()
      .eq("document_id", documentId);
    if (!error) return true;
  }

  const store = readLocalStore();
  store.messages = store.messages.filter((m) => m.document_id !== documentId);
  writeLocalStore(store);
  return true;
}

module.exports = {
  getSupabaseClient,
  checkSupabaseReady,
  getStorageStatus,
  saveUploadedFile,
  readUploadedFile,
  removeUploadedFile,
  createDocument,
  updateDocument,
  getDocument,
  listDocuments,
  deleteDocument,
  replaceDocumentChunks,
  getDocumentChunks,
  matchDocumentChunksPgvector,
  addChatMessage,
  getChatMessages,
  clearChatMessages,
  // Backward-compatible aliases from starter kit
  addDocument: createDocument,
  getDocuments: listDocuments,
};
