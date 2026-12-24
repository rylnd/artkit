// Builds the page a sketch runs in: resolves libraries, bundles module sketches
// and generates the HTML.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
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

/** node_modules folders searched for libraries, nearest first. */
export function moduleDirs(sketchDir, root) {
  const dirs = [];
  let dir = sketchDir;
  for (;;) {
    dirs.push(path.join(dir, 'node_modules'));
    if (dir === root || dir === path.dirname(dir)) break;
    dir = path.dirname(dir);
  }
  dirs.push(OWN_MODULES);
  return [...new Set(dirs)].filter((d) => fs.existsSync(d));
}

export function isModuleSketch(file, source, setting) {
  if (setting === true || setting === false) return setting;
  if (/\.(ts|mts|tsx|jsx|mjs)$/.test(file)) return true;
  return /^\s*(import\s*[\w*{'"]|export\s)/m.test(source);
}

const isP5Lib = (l) => /^p5(@\d)?$/.test(l) || /\/p5(\.min)?\.js$/.test(l);

export function detectLibs(source) {
  const found = [];
  if (/\bfunction\s+(setup|draw)\s*\(|\b(setup|draw)\s*=\s*(async\s*)?(\(|function)|\bcreateCanvas\s*\(|\bnew\s+p5\s*\(/.test(source)) found.push('p5');
  if (/\bd3\.\w/.test(source)) found.push('d3');
  return found;
}

/**
 * Resolves a lib spec to { url } (remote) or { file } (served locally).
 * Specs: builtin name (p5, p5@1, d3), npm package or package/subpath installed
 * with `artkit add`, a relative/absolute .js path, or an http(s) URL.
 */
export function resolveLib(spec, { sketchDir, root }) {
  if (/^https?:\/\//.test(spec)) return { spec, url: spec };
  if (BUILTIN_LIBS[spec]) return { spec, file: BUILTIN_LIBS[spec].file, builtin: spec, version: BUILTIN_LIBS[spec].version };
  if (/^(\.{1,2}\/|\/)/.test(spec) || /\.m?js$/.test(spec)) {
    const candidates = [path.resolve(sketchDir, spec), path.resolve(root, spec)];
    const hit = candidates.find((p) => fs.existsSync(p));
    if (hit) return { spec, file: hit, local: true };
    if (/^(\.{1,2}\/|\/)/.test(spec)) throw new Error(`lib "${spec}" not found`);
  }
  // npm package, optionally with a subpath: "three", "simplex-noise/dist/esm/simplex-noise.js"
  const parts = spec.split('/');
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
  const sub = parts.slice(spec.startsWith('@') ? 2 : 1).join('/');
  for (const dir of moduleDirs(sketchDir, root)) {
    const pkgDir = path.join(dir, name);
    const pkgJson = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pkgJson)) continue;
    const pkg = JSON.parse(fs.readFileSync(pkgJson, 'utf8'));
    const found = { spec, package: name, version: pkg.version };
    if (sub) {
      const f = path.join(pkgDir, sub);
      if (fs.existsSync(f)) return { ...found, file: f };
      throw new Error(`lib "${spec}": ${sub} not found in ${name}`);
    }
    const entry = [pkg.unpkg, pkg.jsdelivr, typeof pkg.browser === 'string' ? pkg.browser : null, pkg.main, 'index.js'].find(
      (e) => typeof e === 'string' && fs.existsSync(path.join(pkgDir, e)),
    );
    if (entry) return { ...found, file: path.join(pkgDir, entry) };
    throw new Error(`lib "${spec}": couldn't find a browser build in ${name}; name the file, e.g. ${name}/dist/${name}.min.js`);
  }
  throw new Error(`lib "${spec}" isn't installed. Run \`artkit add ${name}\` or use a full https:// URL.`);
}

/** The npm package a file belongs to: { name, version, builtin }, or null. */
export function packageOf(file) {
  const marker = `${path.sep}node_modules${path.sep}`;
  const i = file.lastIndexOf(marker);
  if (i < 0) return null;
  const rest = file.slice(i + marker.length).split(path.sep);
  const name = rest[0].startsWith('@') ? rest.slice(0, 2).join('/') : rest[0];
  const dir = file.slice(0, i + marker.length) + name;
  let version = '?';
  try {
    version = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version;
  } catch {}
  return { name, version, builtin: dir.startsWith(OWN_MODULES + path.sep) };
}

const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const jsonForScript = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

/**
 * esbuild plugin for `import p5 from 'p5'`. The built-in p5 is loaded as a
 * regular script and the import reads the global, so p5's friendly-error
 * checker doesn't mistake p5's own source (inside the bundle) for user code.
 * A p5 you installed yourself is bundled, wrapped so artkit can hook it.
 */
const p5Plugin = (state) => ({
  name: 'artkit-p5',
  setup(build) {
    build.onResolve({ filter: /^p5$/ }, async (args) => {
      if (args.pluginData?.artkitInner) return undefined;
      const real = await build.resolve('p5', {
        kind: args.kind,
        resolveDir: args.resolveDir,
        importer: args.importer,
        pluginData: { artkitInner: true },
      });
      if (state.globalP5 || real.errors.length || real.path.startsWith(OWN_MODULES + path.sep)) {
        state.usedGlobalP5 = true;
        return { path: 'p5', namespace: 'artkit-p5-global' };
      }
      return { path: real.path, namespace: 'artkit-p5', pluginData: { real: real.path } };
    });
    build.onLoad({ filter: /.*/, namespace: 'artkit-p5-global' }, () => ({
      contents: 'const P = globalThis.p5;\nif (!P) throw new Error("p5 failed to load");\nexport default P;\n',
    }));
    build.onLoad({ filter: /.*/, namespace: 'artkit-p5' }, (args) => ({
      contents:
        `import P from ${JSON.stringify(args.pluginData.real)};\n` +
        `globalThis.__artkitHookP5?.(P);\nexport * from ${JSON.stringify(args.pluginData.real)};\nexport default P;\n`,
      resolveDir: path.dirname(args.pluginData.real),
    }));
  },
});

export async function bundleSketch(file, { sketchDir, root }, p5State = {}) {
  try {
    const result = await esbuild.build({
      entryPoints: [file],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      target: 'es2022',
      sourcemap: 'inline',
      metafile: true,
      absWorkingDir: root,
      nodePaths: moduleDirs(sketchDir, root),
      external: ['http://*', 'https://*'],
      loader: { '.glsl': 'text', '.vert': 'text', '.frag': 'text', '.wgsl': 'text', '.txt': 'text', '.csv': 'text', '.svg': 'text' },
      plugins: [p5Plugin(p5State)],
      logLevel: 'silent',
    });
    return { code: result.outputFiles[0].text, inputs: Object.keys(result.metafile?.inputs || {}), usedGlobalP5: !!p5State.usedGlobalP5 };
  } catch (err) {
    const msgs = (err.errors || []).map((e) => {
      const loc = e.location ? `${e.location.file}:${e.location.line}:${e.location.column}: ` : '';
      let hint = '';
      const m = e.text.match(/Could not resolve "([^"]+)"/);
      if (m && !m[1].startsWith('.')) hint = `\n  → install it with: artkit add ${m[1].split('/')[0].startsWith('@') ? m[1].split('/').slice(0, 2).join('/') : m[1].split('/')[0]}`;
      return `${loc}${e.text}${hint}`;
    });
    const e = new Error(msgs.length ? msgs.join('\n') : err.message);
    e.bundleError = true;
    throw e;
  }
}

/**
 * Prepares everything needed to serve a sketch.
 * Returns { html, bundle, libFiles, urlPath, watchFiles, sources, info }.
 * sources lists what the sketch is made of, for artkit capture: local files,
 * built-in library versions, installed npm packages and remote URLs.
 */
export async function buildPage({ sketchPath, source, cfg, root, preview = false }) {
  const sketchDir = path.dirname(sketchPath);
  const relDir = path.relative(root, sketchDir).split(path.sep).join('/');
  const baseUrl = '/' + (relDir ? relDir + '/' : '');
  const isHtml = /\.html?$/i.test(sketchPath);
  const isModule = !isHtml && isModuleSketch(sketchPath, source, cfg.module);

  const libs = [...cfg.libs];
  const auto = [];
  if (!isHtml && !isModule && cfg.autoLibs) {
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
  let bundle = null;
  if (isModule) {
    bundle = await bundleSketch(sketchPath, ctx, { globalP5: libs.some(isP5Lib) });
    if (bundle.usedGlobalP5 && !libs.some(isP5Lib)) libs.unshift('p5');
  }
  // The same file can be named two ways (./a.js, a.js, ../x/a.js): load it once.
  const seen = new Set();
  const resolved = libs
    .map((spec) => resolveLib(spec, ctx))
    .filter((lib) => {
      const key = lib.url || lib.file;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const libFiles = new Map(); // url path -> file
  const libTags = resolved.map((lib, i) => {
    if (lib.url) return `<script src="${escapeHtml(lib.url)}"></script>`;
    const urlPath = `/__artkit/lib/${i}/${path.basename(lib.file)}`;
    libFiles.set(urlPath, lib.file);
    return `<script src="${urlPath}"></script>`;
  });

  const config = pageConfig(cfg, { preview });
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
    const sketchTag = isModule
      ? `<script type="module" src="/__artkit/bundle.js"></script>`
      : `<script src="${baseUrl}${encodeURIComponent(path.basename(sketchPath))}"></script>`;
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

  const watchFiles = [sketchPath, ...resolved.filter((l) => l.file && !l.file.startsWith(OWN_MODULES)).map((l) => l.file)];
  if (bundle) watchFiles.push(...bundle.inputs.filter((f) => !f.includes('node_modules') && !f.includes(':')).map((f) => path.resolve(root, f)));

  const sources = { files: new Set([sketchPath]), builtins: {}, packages: {}, urls: [] };
  for (const lib of resolved) {
    if (lib.url) sources.urls.push(lib.url);
    else if (lib.builtin) sources.builtins[lib.builtin] = lib.version;
    else if (lib.package) sources.packages[lib.package] = lib.version;
    else sources.files.add(lib.file);
  }
  for (const input of bundle?.inputs || []) {
    if (input.includes(':')) continue; // esbuild plugin namespaces, not files
    const file = path.resolve(root, input);
    const pkg = packageOf(file);
    if (pkg) (pkg.builtin ? sources.builtins : sources.packages)[pkg.name] = pkg.version;
    else sources.files.add(file);
  }

  return {
    html,
    bundle: bundle?.code ?? null,
    libFiles,
    urlPath: baseUrl + PAGE_NAME,
    watchFiles: [...new Set(watchFiles)],
    sources: { ...sources, files: [...sources.files] },
    info: {
      kind: isHtml ? 'html' : isModule ? 'module' : 'script',
      libs: resolved.map((l) => l.spec),
      resolvedLibs: resolved,
      autoLibs: auto,
    },
  };
}
