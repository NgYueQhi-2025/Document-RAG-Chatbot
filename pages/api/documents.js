const fs = require("fs");
const path = require("path");
const db = require("../../lib/db");

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", ["GET"]);
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const [documents, storageStatus] = await Promise.all([
      db.listDocuments(),
      db.getStorageStatus(),
    ]);

    let sqlMigration = null;
    if (!storageStatus.supabaseReady) {
      const sqlPath = path.join(process.cwd(), "sql", "enable-pgvector.sql");
      if (fs.existsSync(sqlPath)) {
        sqlMigration = fs.readFileSync(sqlPath, "utf8");
      }
    }

    return res.status(200).json({
      documents,
      storageStatus,
      sqlMigration,
    });
  } catch (err) {
    console.error("[api/documents] Error:", err);
    return res.status(500).json({ error: err?.message || "Failed to fetch documents" });
  }
}
