// Builds the page a sketch runs in: resolves libraries and generates the HTML.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageConfig } from './config.js';

export const ARTKIT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWN_MODULES = path.join(ARTKIT_ROOT, 'node_modules');
export const PAGE_NAME = '__artkit.html';

const pkgVersion = (name) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(OWN_MODULES, name, 'package.json'), 'utf8')).version;
  } catch {
    return '?';
  }
};

/** Libraries baked into the image, usable offline by name. */
export const BUILTIN_LIBS = {
  p5: { file: path.join(OWN_MODULES, 'p5/lib/p5.min.js'), version: pkgVersion('p5') },
  'p5@2': { file: path.join(OWN_MODULES, 'p5/lib/p5.min.js'), version: pkgVersion('p5') },
  'p5@1': { file: path.join(OWN_MODULES, 'p5-v1/lib/p5.min.js'), version: pkgVersion('p5-v1') },
  d3: { file: path.join(OWN_MODULES, 'd3/dist/d3.min.js'), version: pkgVersion('d3') },
};

const isP5Lib = (l) => /^p5(@\d)?$/.test(l) || /\/p5(\.min)?\.js$/.test(l);

export function detectLibs(source) {
  const found = [];
  if (/\bfunction\s+(setup|draw)\s*\(|\b(setup|draw)\s*=\s*(async\s*)?(\(|function)|\bcreateCanvas\s*\(|\bnew\s+p5\s*\(/.test(source)) found.push('p5');
  if (/\bd3\.\w/.test(source)) found.push('d3');
  return found;
}

/**
 * Resolves a lib spec to { url } (remote) or { file } (served locally).
 * Specs: builtin name (p5, p5@1, d3), a relative/absolute .js path, or an
 * http(s) URL.
 */
export function resolveLib(spec, { sketchDir, root }) {
  if (/^https?:\/\//.test(spec)) return { spec, url: spec };
  if (BUILTIN_LIBS[spec]) return { spec, file: BUILTIN_LIBS[spec].file };
  if (/^(\.{1,2}\/|\/)/.test(spec) || /\.m?js$/.test(spec)) {
    const candidates = [path.resolve(sketchDir, spec), path.resolve(root, spec)];
    const hit = candidates.find((p) => fs.existsSync(p));
    if (hit) return { spec, file: hit };
    if (/^(\.{1,2}\/|\/)/.test(spec)) throw new Error(`lib "${spec}" not found`);
  }
  throw new Error(`lib "${spec}" not found. Use p5, p5@1, d3, a .js path, or an https:// URL.`);
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const jsonForScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

/**
 * Prepares everything needed to serve a sketch.
 * Returns { html, libFiles, urlPath, info }.
 */
export async function buildPage({ sketchPath, source, cfg, root }) {
  const sketchDir = path.dirname(sketchPath);
  const relDir = path.relative(root, sketchDir).split(path.sep).join('/');
  const baseUrl = '/' + (relDir ? relDir + '/' : '');
  const isHtml = /\.html?$/i.test(sketchPath);

  const libs = [...cfg.libs];
  const auto = [];
  if (!isHtml && cfg.autoLibs) {
    const hasP5 = libs.some(isP5Lib);
    for (const name of detectLibs(source)) {
      if (name === 'p5' && hasP5) continue;
      if (!libs.includes(name)) {
        libs.unshift(name);
        auto.push(name);
      }
    }
  }
  const ctx = { sketchDir, root };
  const resolved = libs.map((spec) => resolveLib(spec, ctx));
  const libFiles = new Map(); // url path -> file
  const libTags = resolved.map((lib, i) => {
    if (lib.url) return `<script src="${escapeHtml(lib.url)}"></script>`;
    const urlPath = `/__artkit/lib/${i}/${path.basename(lib.file)}`;
    libFiles.set(urlPath, lib.file);
    return `<script src="${urlPath}"></script>`;
  });

  const config = pageConfig(cfg);
  const head = [
    `<script>window.__ARTKIT_CONFIG__ = ${jsonForScript(config)};</script>`,
    `<script src="/__artkit/runtime.js"></script>`,
    ...libTags,
  ].join('\n');

  let html;
  if (isHtml) {
    html = /<head[^>]*>/i.test(source)
      ? source.replace(/<head[^>]*>/i, (m) => `${m}\n${head}\n`)
      : `${head}\n${source}`;
  } else {
    const bg = cfg.background === 'transparent' ? 'transparent' : cfg.background;
    const sketchTag = `<script src="${baseUrl}${encodeURIComponent(path.basename(sketchPath))}"></script>`;
    html = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(path.basename(sketchPath))}</title>
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: ${escapeHtml(bg)}; }
  body > canvas, body > svg, main > canvas { display: block; }
</style>
${head}
</head>
<body>
${sketchTag}
</body>
</html>
`;
  }

  return {
    html,
    libFiles,
    urlPath: baseUrl + PAGE_NAME,
    info: {
      kind: isHtml ? 'html' : 'script',
      libs: resolved.map((l) => l.spec),
      autoLibs: auto,
    },
  };
}
