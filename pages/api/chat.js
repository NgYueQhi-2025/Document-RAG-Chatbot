const db = require("../../lib/db");
const { embed } = require("../../lib/embedder");
const { searchTopChunks, DEFAULT_TOP_K } = require("../../lib/vectorSearch");
const { streamRAGAnswer } = require("../../lib/claudeRAG");

export const config = {
  api: {
    responseLimit: false,
  },
};

export default async function handler(req, res) {
  if (req.method === "GET") {
    const docId = req.query.docId;
    if (!docId) {
      return res.status(400).json({ error: "Missing query parameter: docId" });
    }
    try {
      const [document, messages] = await Promise.all([
        db.getDocument(docId),
        db.getChatMessages(docId),
      ]);
      if (!document) {
        return res.status(404).json({ error: "Document not found" });
      }
      const { raw_text, ...docMeta } = document;
      return res.status(200).json({ document: docMeta, messages });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Failed to load chat history" });
    }
  }

  if (req.method === "DELETE") {
    const docId = req.query.docId || req.body?.docId;
    if (!docId) {
      return res.status(400).json({ error: "Missing docId" });
    }
    try {
      await db.clearChatMessages(docId);
      return res.status(200).json({ cleared: true });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Failed to clear chat history" });
    }
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", ["GET", "POST", "DELETE"]);
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { docId, query, topK = DEFAULT_TOP_K } = req.body || {};
  const trimmedQuery = String(query || "").trim();

  if (!docId || !trimmedQuery) {
    return res.status(400).json({ error: "Both docId and query are required." });
  }

  const doc = await db.getDocument(docId);
  if (!doc) {
    return res.status(404).json({ error: "Document not found." });
  }

  if (doc.status !== "ready") {
    return res.status(409).json({
      error: `Document is currently '${doc.status}'. Process it before chatting.`,
    });
  }

  // Configure Server-Sent Events (SSE) headers
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Content-Encoding", "none");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  if (typeof res.flushHeaders === "function") {
    res.flushHeaders();
  }

  const sendEvent = (event, data) => {
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    if (typeof res.flush === "function") {
      res.flush();
    }
  };

  try {
    // Load conversation history before persisting current turn
    const priorMessages = await db.getChatMessages(docId);
    const history = priorMessages.slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    // Step 6a: Embed user query
    sendEvent("status", { stage: "embedding", message: "Embedding your question..." });
    const { embedding: queryEmbedding, model: queryEmbedModel } = await embed(trimmedQuery, {
      taskType: "RETRIEVAL_QUERY",
    });

    // Step 6b: Cosine similarity search for Top-5 chunks
    sendEvent("status", { stage: "searching", message: "Searching top 5 matching chunks..." });
    const topChunks = await searchTopChunks({
      documentId: docId,
      queryEmbedding,
      topK: Number(topK) || DEFAULT_TOP_K,
    });

    const formattedSources = topChunks.map((chunk, idx) => ({
      sourceNumber: idx + 1,
      rank: chunk.rank,
      id: chunk.id,
      chunkIndex: chunk.chunkIndex,
      pageEstimate: chunk.pageEstimate,
      tokenCount: chunk.tokenCount,
      similarity: chunk.similarity,
      searchEngine: chunk.searchEngine,
      content: chunk.content,
      preview:
        chunk.content.length > 220
          ? `${chunk.content.slice(0, 220).trim()}...`
          : chunk.content,
    }));

    sendEvent("sources", {
      sources: formattedSources,
      embeddingModel: queryEmbedModel,
      searchEngine: formattedSources[0]?.searchEngine || "cosine",
    });

    // Save user message
    await db.addChatMessage({
      documentId: docId,
      role: "user",
      content: trimmedQuery,
      sources: [],
    });

    // Step 7: Stream grounded answer with inline [Source N] citations
    sendEvent("status", { stage: "answering", message: "Generating grounded answer..." });
    let fullAnswer = "";
    let usedModel = null;

    for await (const piece of streamRAGAnswer({
      query: trimmedQuery,
      chunks: topChunks,
      history,
      documentTitle: doc.title,
    })) {
      if (piece?.token) {
        fullAnswer += piece.token;
        usedModel = piece.model || usedModel;
        sendEvent("token", { text: piece.token, model: usedModel });
      }
    }

    const savedAssistant = await db.addChatMessage({
      documentId: docId,
      role: "assistant",
      content: fullAnswer,
      sources: formattedSources,
      model: usedModel,
    });

    sendEvent("done", {
      messageId: savedAssistant?.id,
      model: usedModel,
      sourceCount: formattedSources.length,
    });
    res.end();
  } catch (err) {
    console.error("[api/chat] SSE error:", err);
    sendEvent("error", { error: err?.message || "Failed to generate answer" });
    res.end();
  }
}
