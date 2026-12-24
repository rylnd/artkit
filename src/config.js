import fs from 'node:fs';
import path from 'node:path';
import JSON5 from 'json5';

export const MODES = ['still', 'animated', 'custom'];
export const CANVASES = ['2d', 'webgl', 'svg'];
export const VIDEO_FORMATS = ['mp4', 'webm', 'gif', 'mov'];
export const IMAGE_FORMATS = ['png', 'jpg', 'webp'];
export const FORMATS = {
  still: [...IMAGE_FORMATS, 'svg', 'pdf'],
  animated: [...VIDEO_FORMATS, 'png', 'jpg', 'webp'],
  custom: [...IMAGE_FORMATS, 'svg', ...VIDEO_FORMATS],
};

export const DEFAULTS = {
  mode: null, // inferred: still unless duration/frames/video format (animated) or trigger/every (custom)
  width: 1080,
  height: 1080,
  scale: 1,
  fps: 30,
  duration: null, // animated: seconds to record (default 5)
  frames: null, // animated: alternative to duration
  start: 0, // seconds of sketch time to run before recording starts
  at: null, // still: capture at this sketch time instead of waiting for a signal
  trigger: 'manual', // custom: manual (artkit.capture()) | timer
  every: 1, // custom timer: seconds of sketch time between captures
  timeout: 60, // still/custom: max seconds of sketch time to run
  canvas: '2d', // 2d | webgl | svg
  format: null,
  background: 'white', // CSS color or 'transparent'
  seed: null,
  params: {},
  libs: [],
  autoLibs: true,
  module: 'auto', // auto | true | false: bundle the sketch as an ES module
  clock: 'virtual', // virtual | real
  selector: null, // capture only this element's box
  out: null,
  quality: 92, // jpg/webp quality
  crf: null, // mp4/webm quality (lower = better)
  outFps: null, // custom → video: playback fps of the captured frames
  loop: true, // gif: loop forever
  holdTimeout: 30, // real seconds to wait on held clock / network before failing
  keepGoing: false, // don't abort on uncaught page errors
  fast: false, // animated video: JPEG frames into the encoder instead of PNG
};

const NUMBER_KEYS = ['width', 'height', 'scale', 'fps', 'duration', 'frames', 'start', 'at', 'every', 'timeout', 'quality', 'crf', 'outFps', 'holdTimeout'];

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
  delete out.sketch; // recipes from artkit capture name their sketch
  delete out.capture; // and record versions, checked by the CLI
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
  if (out.module === 'true') out.module = true;
  if (out.module === 'false') out.module = false;
  return out;
}

export function resolveConfig({ sketchPath, source, configFile, flags }) {
  const layers = [readHeader(source)];
  const sibling = sketchPath.replace(/\.[^.\/]+$/, '') + '.artkit.json';
  const file = configFile || (fs.existsSync(sibling) ? sibling : null);
  if (file) layers.push(JSON5.parse(fs.readFileSync(path.resolve(file), 'utf8')));
  layers.push(flags);

  const cfg = { ...DEFAULTS, params: {}, libs: [] };
  let mode = null;
  for (const raw of layers) {
    const layer = normalize(raw);
    const { params, libs, ...rest } = layer;
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) cfg[k] = v;
    if (params) cfg.params = { ...cfg.params, ...params };
    if (libs) cfg.libs = [...cfg.libs, ...libs.filter((l) => !cfg.libs.includes(l))];

    // Later layers (header → config file → flags) can switch the mode just by
    // using options that belong to another one: --every means custom, --at
    // means still, -f gif or --duration means animated.
    if (layer.every != null && layer.trigger == null) cfg.trigger = 'timer';
    if (layer.mode) mode = layer.mode;
    else if (layer.every != null || layer.trigger != null) mode = 'custom';
    else if (layer.at != null || layer.format === 'pdf') mode = 'still';
    else if (layer.format === 'svg' && mode === 'animated') mode = 'still';
    else if ((layer.duration != null || layer.frames != null || VIDEO_FORMATS.includes(layer.format)) && mode !== 'custom') mode = 'animated';
  }
  cfg.mode = mode || 'still';
  // A format left over from an earlier layer that doesn't fit the final mode
  // falls back to that mode's default.
  if (cfg.format && !FORMATS[cfg.mode].includes(cfg.format) && !layers.at(-1)?.format) cfg.format = null;
  if (!cfg.format) {
    cfg.format = cfg.mode === 'animated' ? 'mp4' : cfg.canvas === 'svg' ? 'svg' : 'png';
  }
  if (cfg.mode === 'animated' && cfg.duration == null && cfg.frames == null) cfg.duration = 5;
  cfg.seed = cfg.seed == null ? String(Math.floor(Math.random() * 1e9)) : String(cfg.seed);

  validate(cfg);
  const captured = layers.map((l) => l?.capture).filter(Boolean).at(-1) ?? null;
  return { cfg, configFile: file, captured };
}

function validate(cfg) {
  const fail = (msg) => {
    throw new Error(msg);
  };
  if (!MODES.includes(cfg.mode)) fail(`mode must be one of ${MODES.join(', ')}`);
  if (!CANVASES.includes(cfg.canvas)) fail(`canvas must be one of ${CANVASES.join(', ')}`);
  if (!['manual', 'timer'].includes(cfg.trigger)) fail('trigger must be manual or timer');
  if (!['virtual', 'real'].includes(cfg.clock)) fail('clock must be virtual or real');
  if (!FORMATS[cfg.mode].includes(cfg.format)) {
    fail(`format "${cfg.format}" doesn't work with mode ${cfg.mode}; use one of ${FORMATS[cfg.mode].join(', ')}`);
  }
  if (cfg.mode === 'animated' && cfg.clock === 'real') fail('animated mode needs the virtual clock');
  for (const k of ['width', 'height', 'fps', 'scale']) {
    if (!(cfg[k] > 0)) fail(`${k} must be a positive number`);
  }
  if (cfg.width * cfg.scale > 16384 || cfg.height * cfg.scale > 16384) fail('output is larger than 16384px on a side');
  if (cfg.frames != null && !(Number.isInteger(cfg.frames) && cfg.frames > 0)) fail('frames must be a positive integer');
  if (cfg.trigger === 'timer' && !(cfg.every > 0)) fail('every must be a positive number of seconds');
}

/** The part of the config the page sees as window.__ARTKIT_CONFIG__. */
export function pageConfig(cfg, extra = {}) {
  const { width, height, scale, fps, mode, canvas, seed, params } = cfg;
  return { width, height, scale, fps, mode, canvas, seed, params, ...extra };
}
