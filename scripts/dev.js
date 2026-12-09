// Local dev server: static files + /api/* backed by an in-memory store. No Vercel CLI needed.
// Usage: npm run dev   (admin password "dev" unless ADMIN_PASSWORD is set)
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHandlers } from '../lib/handlers.js';
import { createMemoryStore } from '../lib/store.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const ORIGIN = `http://localhost:${PORT}`;
const BLOB_PREFIX = '/__blob/';

const store = createMemoryStore({ baseUrl: ORIGIN + BLOB_PREFIX });
const handlers = createHandlers({
  store,
  env: { ADMIN_PASSWORD: process.env.ADMIN_PASSWORD ?? 'dev', SESSION_SECRET: 'dev-secret', DEV_PHOTO_ORIGIN: ORIGIN + BLOB_PREFIX },
});
const ROUTES = {
  'POST /api/login': handlers.login,
  'POST /api/logout': handlers.logout,
  'GET /api/listings': handlers.getListings,
  'PUT /api/listings': handlers.putListings,
  'POST /api/upload': handlers.upload,
};
const SPA_PATHS = new Set(['/about', '/services', '/listings', '/contact']);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
};

async function toRequest(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;
  return new Request(ORIGIN + req.url, { method: req.method, headers: req.headers, body });
}

async function send(res, response) {
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(Buffer.from(await response.arrayBuffer()));
}

async function serveStatic(pathname, res) {
  let file = pathname === '/' ? '/index.html' : pathname;
  if (SPA_PATHS.has(file)) file = '/index.html';
  if (!extname(file)) file += '.html'; // cleanUrls
  const full = normalize(join(ROOT, file));
  if (!full.startsWith(normalize(ROOT)) || full.includes('node_modules')) return false;
  try {
    if (!(await stat(full)).isFile()) return false;
    res.writeHead(200, { 'content-type': TYPES[extname(full)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(await readFile(full));
    return true;
  } catch {
    return false;
  }
}

http.createServer(async (req, res) => {
  try {
    const { pathname } = new URL(req.url, ORIGIN);
    const route = ROUTES[`${req.method} ${pathname}`];
    if (route) return send(res, await route(await toRequest(req)));
    if (pathname.startsWith(BLOB_PREFIX)) {
      const f = store.readPhoto(pathname.slice(BLOB_PREFIX.length));
      if (f) { res.writeHead(200, { 'content-type': f.contentType }); return res.end(Buffer.from(f.body)); }
    }
    if (req.method === 'GET' && (await serveStatic(decodeURIComponent(pathname), res))) return;
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  } catch (err) {
    console.error(err);
    res.writeHead(500).end('Server error');
  }
}).listen(PORT, () => console.log(`Dev server on ${ORIGIN}  (admin password: ${process.env.ADMIN_PASSWORD ? '[from env]' : 'dev'})`));
