const { getEncoding } = require("js-tiktoken");

const DEFAULT_CHUNK_SIZE = 500;
const DEFAULT_CHUNK_OVERLAP = 50;

let cachedEncoder = null;

function getEncoder() {
  if (!cachedEncoder) {
    cachedEncoder = getEncoding("cl100k_base");
  }
  return cachedEncoder;
}

/**
 * Count exact cl100k_base BPE tokens for a string.
 */
function countTokens(text) {
  if (!text || typeof text !== "string") return 0;
  try {
    return getEncoder().encode(text).length;
  } catch {
    return Math.ceil(text.trim().split(/\s+/).filter(Boolean).length * 1.33);
  }
}

/**
 * Normalize extracted PDF text while preserving paragraph breaks and page breaks.
 */
function normalizeText(rawText) {
  if (!rawText || typeof rawText !== "string") return "";
  return rawText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Split text into 500-token chunks with 50-token overlap using cl100k_base tokens.
 * Tracks approximate page number and character offsets for source citations.
 *
 * @param {string} text - Raw extracted text from PDF
 * @param {object|number} optionsOrSize - Options { chunkSize, overlap, pageCount } or numeric chunkSize
 * @returns {Array<{chunkIndex: number, content: string, tokenCount: number, pageEstimate: number, metadata: object}>}
 */
function chunkText(text, optionsOrSize = {}) {
  const options =
    typeof optionsOrSize === "number"
      ? { chunkSize: optionsOrSize, overlap: Math.min(DEFAULT_CHUNK_OVERLAP, Math.floor(optionsOrSize / 10)) }
      : optionsOrSize || {};

  const chunkSize = Math.max(50, Number(options.chunkSize || DEFAULT_CHUNK_SIZE));
  const overlap = Math.max(0, Math.min(chunkSize - 10, Number(options.overlap ?? DEFAULT_CHUNK_OVERLAP)));
  const pageCount = Math.max(1, Number(options.pageCount || 1));

  const cleaned = normalizeText(text);
  if (!cleaned) return [];

  const enc = getEncoder();
  const allTokens = enc.encode(cleaned);
  const totalTokens = allTokens.length;

  if (totalTokens === 0) return [];

  const chunks = [];
  const step = chunkSize - overlap;
  let start = 0;
  let chunkIndex = 0;

  while (start < totalTokens) {
    let end = Math.min(start + chunkSize, totalTokens);
    let sliceTokens = allTokens.slice(start, end);
    let decoded = enc.decode(sliceTokens);

    // If not at the very end, gently snap back to a sentence or paragraph boundary
    // within the last 18% of the chunk so sentences remain clean and readable.
    if (end < totalTokens) {
      const minKeepChars = Math.floor(decoded.length * 0.82);
      const tail = decoded.slice(minKeepChars);
      const boundaryMatch = tail.match(/[\s\S]*([.!?]\s+|\n\n|\n)/);
      if (boundaryMatch && boundaryMatch[0].length > 0) {
        const snappedText = decoded.slice(0, minKeepChars + boundaryMatch[0].length).trim();
        if (snappedText.length > 0) {
          const snappedTokens = enc.encode(snappedText);
          if (snappedTokens.length >= Math.floor(chunkSize * 0.65)) {
            decoded = snappedText;
            end = start + snappedTokens.length;
          }
        }
      }
    }

    const content = decoded.trim();
    if (content.length > 0) {
      const tokenCount = enc.encode(content).length;
      const midRatio = (start + end) / (2 * totalTokens);
      const pageEstimate = Math.min(pageCount, Math.max(1, Math.ceil(midRatio * pageCount)));

      chunks.push({
        chunkIndex,
        content,
        tokenCount,
        pageEstimate,
        metadata: {
          tokenStart: start,
          tokenEnd: end,
          chunkSizeTarget: chunkSize,
          overlapTokens: overlap,
          totalDocumentTokens: totalTokens,
        },
      });
      chunkIndex += 1;
    }

    if (end >= totalTokens) break;

    const nextStart = end - overlap;
    start = nextStart > start ? nextStart : start + step;
  }

  return chunks;
}

module.exports = {
  chunkText,
  countTokens,
  normalizeText,
  DEFAULT_CHUNK_SIZE,
  DEFAULT_CHUNK_OVERLAP,
};
