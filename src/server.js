// Small static server for the sketch page, its assets and artkit's runtime.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ARTKIT_ROOT } from './page.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.glsl': 'text/plain; charset=utf-8',
  '.frag': 'text/plain; charset=utf-8',
  '.vert': 'text/plain; charset=utf-8',
  '.obj': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const RUNTIME_FILES = {
  '/__artkit/runtime.js': path.join(ARTKIT_ROOT, 'runtime/artkit.js'),
  '/__artkit/clock.js': path.join(ARTKIT_ROOT, 'runtime/clock.js'),
};

/**
 * state: { html, bundle, libFiles: Map<urlPath, file>, urlPath }, mutable so
 * preview can swap in a rebuilt page. extraRoutes(req, res, url) may handle a
 * request and return true. onServe(file) is told about every project file
 * served from root.
 */
export function startServer({ root, state, host = '127.0.0.1', port = 0, extraRoutes, onServe }) {
  const send = (res, code, body, type = 'text/plain; charset=utf-8') => {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    res.end(body);
  };
  // track: report the file to onServe (project files, for artkit capture).
  const sendFile = (res, file, track = false) => {
    fs.stat(file, (err, st) => {
      if (err || !st.isFile()) return send(res, 404, 'not found');
      if (track && onServe) onServe(file);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Content-Length': st.size,
        'Cache-Control': 'no-store',
        'Access-Control-Allow-Origin': '*',
      });
      fs.createReadStream(file).pipe(res);
    });
  };

  const server = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return send(res, 400, 'bad request');
    }
    const p = decodeURIComponent(url.pathname);
    if (extraRoutes && extraRoutes(req, res, url)) return;
    if (p === state.urlPath) return send(res, 200, state.html, MIME['.html']);
    if (p === '/__artkit/bundle.js' && state.bundle != null) return send(res, 200, state.bundle, MIME['.js']);
    if (RUNTIME_FILES[p]) return sendFile(res, RUNTIME_FILES[p]);
    if (state.libFiles.has(p)) return sendFile(res, state.libFiles.get(p));
    if (p === '/favicon.ico') return send(res, 204, '');
    // Everything else: files under the project root (the sketch's folder tree).
    const file = path.join(root, path.normalize(p));
    if (file !== root && !file.startsWith(root + path.sep)) return send(res, 403, 'forbidden');
    // p5 2.x looks for "./<language>.json" friendly-error translations next to
    // the page, then falls back to a CDN. Answer locally so renders stay
    // offline and quiet; English messages are built in anyway.
    if (/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*\.json$/.test(path.basename(file)) && !fs.existsSync(file)) {
      return send(res, 200, '{}', MIME['.json']);
    }
    sendFile(res, file, true);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      const { port: actual } = server.address();
      resolve({ server, port: actual, origin: `http://${host === '0.0.0.0' ? '127.0.0.1' : host}:${actual}` });
    });
  });
}
