// Serves the game's files on Railway. Plain static hosting there adds a security header that blocks the
// 3D player textures (blob: URLs), so the game is served by this small server instead.
import { createServer } from "node:http";
import { createReadStream, statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";

const ROOT = process.cwd();
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream", ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".wav": "audio/wav",
  ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2", ".ttf": "font/ttf",
};
const HIDDEN = new Set(["server.mjs", "package.json"]);

createServer((req, res) => {
  let path;
  try { path = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400).end(); return; }
  if (path === "/healthz") { res.writeHead(200, { "content-type": "text/plain" }).end("ok"); return; }
  if (path.endsWith("/")) path += "index.html";
  const rel = normalize(path).replace(/^([/\\])+/, "");
  if (rel.split(sep).some((p) => p.startsWith(".")) || HIDDEN.has(rel)) { res.writeHead(404).end("Not found"); return; }
  const file = join(ROOT, rel);
  let st;
  try { st = statSync(file); if (st.isDirectory()) { res.writeHead(301, { location: path + "/" }).end(); return; } }
  catch { res.writeHead(404, { "content-type": "text/plain" }).end("Not found"); return; }
  const ext = extname(file).toLowerCase();
  const html = ext === ".html" || rel === "version.json";
  res.writeHead(200, {
    "content-type": TYPES[ext] || "application/octet-stream",
    "content-length": st.size,
    "cache-control": html ? "no-cache" : "public, max-age=3600",
    "x-content-type-options": "nosniff",
  });
  if (req.method === "HEAD") { res.end(); return; }
  createReadStream(file).pipe(res);
}).listen(Number(process.env.PORT) || 8080, "0.0.0.0", () => console.log("game server up"));
