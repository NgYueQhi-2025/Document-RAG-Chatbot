const crypto = require("crypto");

const COOKIE_NAME = "rag_session";
const SECRET = process.env.AUTH_SECRET || "finlatics-project-3-rag-secret";

function signToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SECRET).update(data).digest("base64url");
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes(".")) return null;
  const [data, sig] = token.split(".");
  const expected = crypto.createHmac("sha256", SECRET).update(data).digest("base64url");
  if (sig !== expected) return null;
  try {
    return JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader = "") {
  const map = {};
  cookieHeader.split(";").forEach((part) => {
    const idx = part.indexOf("=");
    if (idx > 0) {
      map[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  });
  return map;
}

export default function handler(req, res) {
  const segments = Array.isArray(req.query.newAuth) ? req.query.newAuth : [];
  const action = segments[0] || "session";

  if (action === "session" && req.method === "GET") {
    const cookies = parseCookies(req.headers.cookie || "");
    const user = verifyToken(cookies[COOKIE_NAME]);
    return res.status(200).json({
      authenticated: Boolean(user),
      user: user || { name: "Guest Researcher", email: "guest@rag-studio.local", role: "guest" },
    });
  }

  if (action === "signin" && req.method === "POST") {
    const { name = "Workspace User", email = "user@rag-studio.local" } = req.body || {};
    const user = {
      name: String(name).trim() || "Workspace User",
      email: String(email).trim() || "user@rag-studio.local",
      role: "member",
      signedInAt: new Date().toISOString(),
    };
    const token = signToken(user);
    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`
    );
    return res.status(200).json({ authenticated: true, user });
  }

  if (action === "signout" && req.method === "POST") {
    res.setHeader(
      "Set-Cookie",
      `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
    );
    return res.status(200).json({ authenticated: false, user: null });
  }

  return res.status(200).json({
    endpoints: ["/api/auth/session", "/api/auth/signin", "/api/auth/signout"],
  });
}
