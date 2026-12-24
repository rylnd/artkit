// Live preview: serves the sketch in a scaled frame, reloads when files change.
import fs from 'node:fs';
import path from 'node:path';
import { buildPage } from './page.js';
import { resolveConfig } from './config.js';
import { startServer } from './server.js';

const shellHtml = (name) => `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>${name.replace(/</g, '&lt;')} · artkit preview</title>
<style>
  :root { color-scheme: dark; font: 13px/1.4 ui-sans-serif, system-ui, sans-serif; }
  html, body { margin: 0; height: 100%; background: #18181b; color: #e4e4e7; }
  body { display: flex; flex-direction: column; }
  header { display: flex; gap: 12px; align-items: center; padding: 8px 12px; background: #27272a; border-bottom: 1px solid #3f3f46; flex: none; }
  header b { font-weight: 600; }
  header .meta { color: #a1a1aa; }
  header .spacer { flex: 1; }
  input { width: 9em; background: #18181b; color: inherit; border: 1px solid #52525b; border-radius: 4px; padding: 3px 6px; font: inherit; }
  button { background: #3f3f46; color: inherit; border: 1px solid #52525b; border-radius: 4px; padding: 3px 10px; font: inherit; cursor: pointer; }
  button:hover { background: #52525b; }
  #stage { flex: 1; position: relative; overflow: hidden; }
  #wrap { position: absolute; box-shadow: 0 2px 24px #0008; }
  iframe { border: 0; transform-origin: 0 0; display: block; background: #fff; }
  #err { display: none; position: absolute; left: 12px; right: 12px; bottom: 12px; background: #7f1d1d; color: #fee2e2; border-radius: 6px; padding: 10px 12px; white-space: pre-wrap; font: 12px/1.4 ui-monospace, monospace; max-height: 40%; overflow: auto; }
</style>
</head>
<body>
<header>
  <b id="name"></b><span class="meta" id="meta"></span>
  <span class="spacer"></span>
  <label>seed <input id="seed" spellcheck="false"></label>
  <button id="newseed" title="Random seed (N)">New seed</button>
  <button id="reload" title="Reload (R)">Reload</button>
</header>
<div id="stage"><div id="wrap"><iframe id="frame"></iframe></div><div id="err"></div></div>
<script>
  const $ = (id) => document.getElementById(id);
  let info = null;
  const params = new URLSearchParams(location.search);
  let seed = params.get('seed');

  function fit() {
    if (!info) return;
    const st = $('stage').getBoundingClientRect();
    const s = Math.min((st.width - 32) / info.width, (st.height - 32) / info.height, 1);
    const w = info.width * s, h = info.height * s;
    Object.assign($('frame').style, { width: info.width + 'px', height: info.height + 'px', transform: 'scale(' + s + ')' });
    Object.assign($('wrap').style, { width: w + 'px', height: h + 'px', left: (st.width - w) / 2 + 'px', top: (st.height - h) / 2 + 'px' });
    $('meta').textContent = info.width + '×' + info.height + ' · ' + info.mode + ' · ' + Math.round(s * 100) + '%';
  }

  async function load() {
    info = await (await fetch('/__artkit/info.json')).json();
    if (seed == null) seed = info.seed;
    $('name').textContent = info.name;
    $('seed').value = seed;
    history.replaceState(null, '', '?seed=' + encodeURIComponent(seed));
    $('err').style.display = info.error ? 'block' : 'none';
    $('err').textContent = info.error || '';
    fit();
    if (!info.error) $('frame').src = info.url + '?seed=' + encodeURIComponent(seed) + '&t=' + Date.now();
  }

  $('newseed').onclick = () => { seed = String(Math.floor(Math.random() * 1e9)); load(); };
  $('reload').onclick = () => load();
  $('seed').onchange = (e) => { seed = e.target.value; load(); };
  addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT') return;
    if (e.key === 'n') $('newseed').click();
    if (e.key === 'r') $('reload').click();
  });
  addEventListener('resize', fit);
  addEventListener('message', (e) => {
    if (e.data && e.data.artkit === 'error') { $('err').style.display = 'block'; $('err').textContent = e.data.message; }
  });
  new EventSource('/__artkit/events').addEventListener('reload', () => load());
  load();
</script>
</body>
</html>
`;

export async function preview({ sketchPath, root, cwd, configFile, flags, port, host, log }) {
  let state = { html: '', bundle: null, libFiles: new Map(), urlPath: '/__artkit-missing' };
  let cfg = null;
  let error = null;
  let watchFiles = [];

  const rebuild = async () => {
    try {
      const source = fs.readFileSync(sketchPath, 'utf8');
      ({ cfg } = resolveConfig({ sketchPath, source, configFile, flags }));
      const built = await buildPage({ sketchPath, source, cfg, root, preview: true });
      Object.assign(state, built);
      watchFiles = built.watchFiles;
      error = null;
      log(`${path.relative(cwd, sketchPath)} · ${built.info.kind}${built.info.libs.length ? ' · libs: ' + built.info.libs.join(', ') : ''}`);
    } catch (err) {
      error = err.message;
      log(`error: ${err.message}`);
    }
  };
  await rebuild();

  const clients = new Set();
  const broadcast = (event) => {
    for (const res of clients) res.write(`event: ${event}\ndata: {}\n\n`);
  };

  const extraRoutes = (req, res, url) => {
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(shellHtml(path.basename(sketchPath)));
      return true;
    }
    if (url.pathname === '/__artkit/info.json') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(
        JSON.stringify({
          name: path.basename(sketchPath),
          url: state.urlPath,
          width: cfg?.width ?? 1080,
          height: cfg?.height ?? 1080,
          mode: cfg?.mode ?? '?',
          seed: cfg?.seed ?? '1',
          error,
        }),
      );
      return true;
    }
    if (url.pathname === '/__artkit/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write(': connected\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return true;
    }
    return false;
  };

  const { origin, port: actual } = await startServer({ root, state, host, port, extraRoutes });

  // Poll for changes: works on Docker Desktop bind mounts where fs events can be unreliable.
  const sketchDir = path.dirname(sketchPath);
  const outDir = path.join(cwd, 'out');
  const snapshot = () => {
    const files = new Set(watchFiles);
    if (configFile) files.add(path.resolve(configFile));
    files.add(sketchPath.replace(/\.[^.\/]+$/, '') + '.artkit.json');
    try {
      for (const f of fs.readdirSync(sketchDir)) {
        const full = path.join(sketchDir, f);
        if (full !== outDir && !f.startsWith('.') && f !== 'node_modules') files.add(full);
      }
    } catch {}
    const parts = [];
    for (const f of [...files].sort()) {
      try {
        const st = fs.statSync(f);
        if (st.isFile()) parts.push(`${f}:${st.mtimeMs}:${st.size}`);
      } catch {}
    }
    return parts.join('|');
  };
  let last = snapshot();
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    const now = snapshot();
    if (now === last) return;
    last = now;
    busy = true;
    await rebuild();
    busy = false;
    broadcast('reload');
  }, 400);

  log(`preview on http://localhost:${process.env.ARTKIT_PUBLIC_PORT || actual}  (Ctrl-C to stop)`);
  return { origin };
}
