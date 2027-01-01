const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { formidable } = require("formidable");
const db = require("../../lib/db");

export const config = {
  api: {
    bodyParser: false,
  },
};

function cleanTitleFromFilename(fileName) {
  return String(fileName || "Untitled Document")
    .replace(/\.pdf$/i, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", ["POST"]);
    return res.status(405).json({ error: "Method not allowed. Use POST." });
  }

  try {
    const form = formidable({
      multiples: false,
      maxFileSize: 25 * 1024 * 1024, // 25 MB limit
      keepExtensions: true,
    });

    const [fields, files] = await form.parse(req);
    const uploaded = Array.isArray(files.file) ? files.file[0] : files.file;

    if (!uploaded) {
      return res.status(400).json({ error: "No PDF file provided under form field 'file'." });
    }

    const originalName = uploaded.originalFilename || "document.pdf";
    const mimeType = uploaded.mimetype || "";
    const isPdf =
      mimeType === "application/pdf" ||
      originalName.toLowerCase().endsWith(".pdf");

    if (!isPdf) {
      if (uploaded.filepath && fs.existsSync(uploaded.filepath)) {
        fs.unlinkSync(uploaded.filepath);
      }
      return res.status(400).json({
        error: "Only PDF files (.pdf) are supported.",
      });
    }

    const buffer = fs.readFileSync(uploaded.filepath);
    try {
      fs.unlinkSync(uploaded.filepath);
    } catch {
      // ignore temp cleanup failure
    }

    // Verify PDF magic header (%PDF-)
    const headerStr = buffer.subarray(0, 8).toString("utf8");
    if (!headerStr.includes("%PDF")) {
      return res.status(400).json({
        error: "The uploaded file does not appear to be a valid PDF document.",
      });
    }

    const docId = crypto.randomUUID();
    const customTitleRaw = Array.isArray(fields.title) ? fields.title[0] : fields.title;
    const title = (customTitleRaw && String(customTitleRaw).trim()) || cleanTitleFromFilename(originalName);

    db.saveUploadedFile(docId, buffer);

    const document = await db.createDocument({
      id: docId,
      title,
      file_name: path.basename(originalName),
      file_size: buffer.length,
      status: "uploaded",
    });

    return res.status(201).json({
      message: "PDF uploaded successfully",
      document,
    });
  } catch (err) {
    console.error("[api/upload] Error:", err);
    return res.status(500).json({
      error: err?.message || "Failed to upload PDF file.",
    });
  }
}
