const db = require("./db");

const DEFAULT_TOP_K = 5;

/**
 * Compute cosine similarity between two numeric vectors.
 * Returns a value in [-1, 1] where 1 means identical direction.
 */
function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || b.length === 0) {
    return 0;
  }
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < len; i++) {
    const va = Number(a[i]) || 0;
    const vb = Number(b[i]) || 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }

  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return dot / denom;
}

/**
 * Search top-K most similar chunks for a document using cosine similarity.
 * Uses Supabase pgvector RPC (`<=>` cosine operator) first, with seamless
 * in-memory cosine similarity fallback when pgvector RPC isn't active.
 */
async function searchTopChunks({ documentId, queryEmbedding, topK = DEFAULT_TOP_K }) {
  const k = Math.max(1, Math.min(20, Number(topK || DEFAULT_TOP_K)));

  // 1. Try native PostgreSQL pgvector cosine search via RPC
  const pgvectorMatches = await db.matchDocumentChunksPgvector(documentId, queryEmbedding, k);
  if (Array.isArray(pgvectorMatches) && pgvectorMatches.length > 0) {
    return pgvectorMatches.map((item, idx) => ({
      rank: idx + 1,
      id: item.id,
      documentId: item.documentId,
      chunkIndex: item.chunkIndex,
      content: item.content,
      tokenCount: item.tokenCount,
      pageEstimate: item.pageEstimate || 1,
      metadata: item.metadata || {},
      similarity: Number(item.similarity.toFixed(4)),
      searchEngine: "pgvector-cosine",
    }));
  }

  // 2. Fallback: exact cosine similarity across stored chunk embeddings
  const chunks = await db.getDocumentChunks(documentId);
  if (!chunks || chunks.length === 0) return [];

  const scored = chunks
    .map((chunk) => ({
      id: chunk.id,
      documentId: chunk.document_id,
      chunkIndex: chunk.chunk_index,
      content: chunk.content,
      tokenCount: chunk.token_count,
      pageEstimate: chunk.page_estimate || 1,
      metadata: chunk.metadata || {},
      similarity: Number(cosineSimilarity(queryEmbedding, chunk.embedding).toFixed(4)),
      searchEngine: "cosine-fallback",
    }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, k)
    .map((item, idx) => ({
      rank: idx + 1,
      ...item,
    }));

  return scored;
}

/**
 * Starter-compatible vector search returning indices sorted by cosine similarity.
 */
function search(queryEmbedding, embeddings, topK = DEFAULT_TOP_K) {
  if (!Array.isArray(embeddings) || embeddings.length === 0) return [];
  return embeddings
    .map((vec, index) => ({ index, similarity: cosineSimilarity(queryEmbedding, vec) }))
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, topK);
}

module.exports = {
  cosineSimilarity,
  searchTopChunks,
  search,
  DEFAULT_TOP_K,
};
