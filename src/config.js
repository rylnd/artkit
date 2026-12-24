import fs from 'node:fs';
import path from 'node:path';
import JSON5 from 'json5';

export const MODES = ['still'];
export const CANVASES = ['2d', 'webgl', 'svg'];
export const IMAGE_FORMATS = ['png', 'jpg', 'webp'];
export const FORMATS = {
  still: [...IMAGE_FORMATS, 'svg', 'pdf'],
};

export const DEFAULTS = {
  mode: 'still',
  width: 1080,
  height: 1080,
  scale: 1,
  fps: 30, // how often the page is stepped while waiting to capture
  at: null, // capture at this many seconds instead of waiting for a signal
  timeout: 60, // max seconds to wait before capturing anyway
  canvas: '2d', // 2d | webgl | svg
  format: null,
  background: 'white', // CSS color or 'transparent'
  seed: null,
  params: {},
  libs: [],
  autoLibs: true,
  selector: null, // capture only this element's box
  out: null,
  quality: 92, // jpg/webp quality
  holdTimeout: 30, // seconds to wait on holds / network requests before failing
  keepGoing: false, // don't abort on uncaught page errors
};

const NUMBER_KEYS = ['width', 'height', 'scale', 'fps', 'at', 'timeout', 'quality', 'holdTimeout'];

/** Reads a leading `/* @artkit { ... } *\/` block (JSON5) from a sketch file. */
export function readHeader(source) {
  const m = source.match(/\/\*\s*@artkit\b([\s\S]*?)\*\//);
  if (!m) return {};
  try {
    return JSON5.parse(m[1].trim());
  } catch (err) {
    throw new Error(`Could not parse the @artkit header: ${err.message}`);
  }
}

export function parseSize(size) {
  const m = String(size).trim().match(/^(\d+)\s*[x×,]\s*(\d+)$/i);
  if (!m) throw new Error(`Bad size "${size}", expected WIDTHxHEIGHT like 1920x1080`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

export function parseParamValue(v) {
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}

/** Normalizes one layer of options (header, config file or CLI flags). */
function normalize(layer) {
  const out = { ...layer };
  if (out.size != null) {
    Object.assign(out, parseSize(out.size));
    delete out.size;
  }
  if (typeof out.libs === 'string') out.libs = out.libs.split(',').map((s) => s.trim()).filter(Boolean);
  if (out.lib) {
    out.libs = [...(out.libs || []), ...[].concat(out.lib)];
    delete out.lib;
  }
  for (const k of NUMBER_KEYS) {
    if (out[k] != null && out[k] !== '') out[k] = Number(out[k]);
  }
  if (out.format) out.format = String(out.format).toLowerCase().replace(/^jpeg$/, 'jpg');
  return out;
}

export function resolveConfig({ sketchPath, source, configFile, flags }) {
  const layers = [readHeader(source)];
  const sibling = sketchPath.replace(/\.[^.\/]+$/, '') + '.artkit.json';
  const file = configFile || (fs.existsSync(sibling) ? sibling : null);
  if (file) layers.push(JSON5.parse(fs.readFileSync(path.resolve(file), 'utf8')));
  layers.push(flags);

  const cfg = { ...DEFAULTS, params: {}, libs: [] };
  for (const raw of layers) {
    const layer = normalize(raw);
    const { params, libs, ...rest } = layer;
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) cfg[k] = v;
    if (params) cfg.params = { ...cfg.params, ...params };
    if (libs) cfg.libs = [...cfg.libs, ...libs.filter((l) => !cfg.libs.includes(l))];
  }
  if (!cfg.format) cfg.format = cfg.canvas === 'svg' ? 'svg' : 'png';
  cfg.seed = cfg.seed == null ? String(Math.floor(Math.random() * 1e9)) : String(cfg.seed);

  validate(cfg);
  return { cfg, configFile: file };
}

function validate(cfg) {
  const fail = (msg) => {
    throw new Error(msg);
  };
  if (!MODES.includes(cfg.mode)) fail(`mode must be one of ${MODES.join(', ')}`);
  if (!CANVASES.includes(cfg.canvas)) fail(`canvas must be one of ${CANVASES.join(', ')}`);
  if (!FORMATS[cfg.mode].includes(cfg.format)) {
    fail(`format "${cfg.format}" doesn't work with mode ${cfg.mode}; use one of ${FORMATS[cfg.mode].join(', ')}`);
  }
  for (const k of ['width', 'height', 'fps', 'scale']) {
    if (!(cfg[k] > 0)) fail(`${k} must be a positive number`);
  }
  if (cfg.width * cfg.scale > 16384 || cfg.height * cfg.scale > 16384) fail('output is larger than 16384px on a side');
}

/** The part of the config the page sees as window.__ARTKIT_CONFIG__. */
export function pageConfig(cfg, extra = {}) {
  const { width, height, scale, fps, mode, canvas, seed, params } = cfg;
  return { width, height, scale, fps, mode, canvas, seed, params, ...extra };
}
