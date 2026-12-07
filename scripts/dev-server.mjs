// scripts/dev-server.mjs
//
// Serves public/ locally with the same security headers the deployment sends. Vercel applies the
// headers in vercel.json; a plain static server does not, so without this a CSP regression stays
// invisible until deploy. Run with `npm run dev` (PORT defaults to 3000).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../public/', import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2'
};

// Pull the catch-all header set out of vercel.json so local and deployed behaviour match.
async function deploymentHeaders() {
  try {
    const raw = await readFile(new URL('../vercel.json', import.meta.url), 'utf8');
    const config = JSON.parse(raw);
    const block = (config.headers || []).find((entry) => entry.source === '/(.*)');
    const headers = {};
    for (const { key, value } of block?.headers || []) headers[key] = value;
    return headers;
  } catch {
    return {};
  }
}

const baseHeaders = await deploymentHeaders();

http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host}`);
    let path = decodeURIComponent(url.pathname);
    if (path === '/' || path === '') path = '/index.html';
    const target = normalize(join(ROOT, path));
    if (!target.startsWith(ROOT)) { res.writeHead(403).end('forbidden'); return; }
    const body = await readFile(target);
    res.writeHead(200, {
      ...baseHeaders,
      'Content-Type': TYPES[extname(target)] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    }).end(body);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' }).end('not found');
  }
}).listen(PORT, HOST, () => console.log(`Marginalia dev server: http://${HOST}:${PORT} (headers from vercel.json)`));
