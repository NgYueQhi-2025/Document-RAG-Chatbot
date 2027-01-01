const pdfParse = require("pdf-parse/lib/pdf-parse.js");
const db = require("../../lib/db");
const { chunkText, DEFAULT_CHUNK_SIZE, DEFAULT_CHUNK_OVERLAP } = require("../../lib/chunker");
const { embedBatch, EMBEDDING_DIMENSIONS } = require("../../lib/embedder");

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  const { documentId, chunkSize = DEFAULT_CHUNK_SIZE, overlap = DEFAULT_CHUNK_OVERLAP } =
    req.body || {};

  if (!documentId) {
    return res.status(400).json({ error: "Missing required field: documentId" });
  }

  try {
    const doc = await db.getDocument(documentId);
    if (!doc) {
      return res.status(404).json({ error: `Document not found: ${documentId}` });
    }

    await db.updateDocument(documentId, {
      status: "processing",
      error_message: null,
    });

    // Step 2: Extract text with pdf-parse
    let extractedText = "";
    let pageCount = doc.page_count || 1;

    const pdfBuffer = db.readUploadedFile(documentId);
    if (pdfBuffer) {
      // Pass an exact-length Uint8Array (byteOffset=0) so legacy pdf.js never reads pooled Buffer slab memory
      const exactBytes = Uint8Array.from(pdfBuffer);
      const parsed = await pdfParse(exactBytes);
      extractedText = (parsed?.text || "").trim();
      pageCount = Math.max(1, Number(parsed?.numpages || 1));
    } else if (doc.raw_text) {
      extractedText = String(doc.raw_text).trim();
    } else {
      throw new Error("Uploaded PDF file is no longer available on disk. Please re-upload.");
    }

    if (!extractedText || extractedText.length < 10) {
      throw new Error(
        "No extractable text found in this PDF. It may be a scanned image-only PDF without an embedded text layer."
      );
    }

    // Step 3: Chunk text (500 tokens, 50 tokens overlap)
    const chunks = chunkText(extractedText, {
      chunkSize: Number(chunkSize) || DEFAULT_CHUNK_SIZE,
      overlap: Number(overlap) ?? DEFAULT_CHUNK_OVERLAP,
      pageCount,
    });

    if (chunks.length === 0) {
      throw new Error("Document chunking produced 0 chunks.");
    }

    // Step 4: Embed all chunks (1536-dim vectors)
    const { embeddings, model: embeddingModel } = await embedBatch(
      chunks.map((c) => c.content),
      { taskType: "RETRIEVAL_DOCUMENT" }
    );

    const chunksWithEmbeddings = chunks.map((chunk, idx) => ({
      ...chunk,
      embedding: embeddings[idx],
    }));

    // Step 5: Store chunks & vectors in pgvector (Supabase) or local fallback
    const storeResult = await db.replaceDocumentChunks(documentId, chunksWithEmbeddings);

    const updatedDoc = await db.updateDocument(documentId, {
      status: "ready",
      page_count: pageCount,
      char_count: extractedText.length,
      chunk_count: chunksWithEmbeddings.length,
      embedding_model: embeddingModel,
      raw_text: extractedText,
      error_message: null,
    });

    const totalTokens = chunks.reduce((sum, c) => sum + c.tokenCount, 0);

    return res.status(200).json({
      message: "Document processed and indexed successfully",
      document: updatedDoc,
      pipeline: {
        extractedChars: extractedText.length,
        pageCount,
        chunkCount: chunks.length,
        totalTokens,
        chunkSize: Number(chunkSize) || DEFAULT_CHUNK_SIZE,
        overlap: Number(overlap) ?? DEFAULT_CHUNK_OVERLAP,
        embeddingModel,
        dimensions: EMBEDDING_DIMENSIONS,
        storage: storeResult.storage,
      },
    });
  } catch (err) {
    console.error("[api/process] Error:", err);
    await db
      .updateDocument(documentId, {
        status: "error",
        error_message: err?.message || "Document processing failed",
      })
      .catch(() => {});

    return res.status(500).json({
      error: err?.message || "Failed to process PDF document.",
    });
  }
}
