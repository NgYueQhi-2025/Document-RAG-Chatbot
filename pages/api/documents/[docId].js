const db = require("../../../lib/db");

export default async function handler(req, res) {
  const { docId } = req.query;
  if (!docId) {
    return res.status(400).json({ error: "Missing docId" });
  }

  if (req.method === "GET") {
    try {
      const [doc, chunks, messages, storageStatus] = await Promise.all([
        db.getDocument(docId),
        db.getDocumentChunks(docId),
        db.getChatMessages(docId),
        db.getStorageStatus(),
      ]);

      if (!doc) {
        return res.status(404).json({ error: "Document not found" });
      }

      const { raw_text, ...docMeta } = doc;
      const chunkSummaries = (chunks || []).map((c) => ({
        id: c.id,
        chunkIndex: c.chunk_index,
        tokenCount: c.token_count,
        pageEstimate: c.page_estimate || 1,
        preview:
          c.content.length > 180 ? `${c.content.slice(0, 180).trim()}...` : c.content,
      }));

      return res.status(200).json({
        document: docMeta,
        chunks: chunkSummaries,
        messages,
        storageStatus,
      });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Failed to fetch document" });
    }
  }

  if (req.method === "DELETE") {
    try {
      await db.deleteDocument(docId);
      return res.status(200).json({ deleted: true, id: docId });
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Failed to delete document" });
    }
  }

  res.setHeader("Allow", ["GET", "DELETE"]);
  return res.status(405).json({ error: "Method not allowed" });
}
