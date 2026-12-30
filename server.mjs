// Serves the game's files on Railway. Plain static hosting there adds a security header that blocks the
// 3D player textures (blob: URLs), so the game is served by this small server instead.
// It compresses text and 3D models (gzip, cached in memory), answers "not changed" (304) to phones that
// already have a file, and serves byte ranges so iPhones can play the music and videos.
import { createServer } from "node:http";
import { createReadStream, statSync, readFileSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";
import { gzipSync } from "node:zlib";

const ROOT = process.cwd();
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
  ".svg": "image/svg+xml", ".ico": "image/x-icon", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream", ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".wav": "audio/wav",
  ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2", ".ttf": "font/ttf",
};
const SQUEEZE = new Set([".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".svg", ".glb", ".gltf", ".bin", ".txt"]);
const HIDDEN = new Set(["server.mjs", "package.json"]);
const gzCache = new Map(); // file -> { key, body }
const GZ_MAX = 400 * 1024 * 1024;
let gzBytes = 0;

function gzipped(file, st) {
  const key = st.size + ":" + st.mtimeMs;
  const hit = gzCache.get(file);
  if (hit && hit.key === key) return hit.body;
  const body = gzipSync(readFileSync(file), { level: 6 });
  if (hit) gzBytes -= hit.body.length;
  if (gzBytes + body.length < GZ_MAX) { gzCache.set(file, { key, body }); gzBytes += body.length; }
  return body;
}

createServer((req, res) => {
  let path;
  try { path = decodeURIComponent(new URL(req.url, "http://x").pathname); } catch { res.writeHead(400).end(); return; }
  if (path === "/merch") { res.writeHead(302, { location: "https://usjaialai.com", "cache-control": "no-store" }).end(); return; }   // the Merch Store button: counted in the request log, then on to the store
  if (path === "/healthz") { res.writeHead(200, { "content-type": "text/plain" }).end("ok"); return; }
  if (path === "/favicon.ico") path = "/icon-192.png";
  if (path.endsWith("/")) path += "index.html";
  const rel = normalize(path).replace(/^([/\\])+/, "");
  if (rel.split(sep).some((p) => p.startsWith(".")) || HIDDEN.has(rel)) { res.writeHead(404).end("Not found"); return; }
  const file = join(ROOT, rel);
  let st;
  try { st = statSync(file); if (st.isDirectory()) { res.writeHead(301, { location: path + "/" }).end(); return; } }
  catch { res.writeHead(404, { "content-type": "text/plain" }).end("Not found"); return; }
  const ext = extname(file).toLowerCase();
  const html = ext === ".html" || rel === "version.json";
  const etag = 'W/"' + st.size.toString(36) + "-" + Math.floor(st.mtimeMs).toString(36) + '"';
  const head = {
    "content-type": TYPES[ext] || "application/octet-stream",
    "cache-control": html ? "no-cache" : "public, max-age=3600",
    "x-content-type-options": "nosniff",
    etag,
    vary: "Accept-Encoding",
  };
  if (req.headers["if-none-match"] === etag) { res.writeHead(304, head).end(); return; }

  const canGzip = SQUEEZE.has(ext) && /\bgzip\b/.test(req.headers["accept-encoding"] || "") && st.size > 1024;
  if (canGzip) {
    let body;
    try { body = gzipped(file, st); } catch { body = null; }
    if (body) {
      res.writeHead(200, { ...head, "content-encoding": "gzip", "content-length": body.length });
      res.end(req.method === "HEAD" ? undefined : body);
      return;
    }
  }

  head["accept-ranges"] = "bytes";
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || "");
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : Math.max(0, st.size - Number(range[2]));
    let end = range[1] && range[2] ? Math.min(Number(range[2]), st.size - 1) : st.size - 1;
    if (start >= st.size || start > end) { res.writeHead(416, { "content-range": "bytes */" + st.size }).end(); return; }
    res.writeHead(206, { ...head, "content-range": `bytes ${start}-${end}/${st.size}`, "content-length": end - start + 1 });
    if (req.method === "HEAD") { res.end(); return; }
    createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { ...head, "content-length": st.size });
  if (req.method === "HEAD") { res.end(); return; }
  createReadStream(file).pipe(res);
}).listen(Number(process.env.PORT) || 8080, "0.0.0.0", () => console.log("game server up"));
