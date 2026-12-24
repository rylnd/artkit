import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { resolveConfig, parseParamValue } from './config.js';
import { render } from './render.js';
import { preview } from './preview.js';
import { ARTKIT_ROOT, BUILTIN_LIBS } from './page.js';
import { writeCapture, localDate, PENDING_DIR } from './capture.js';

const VERSION = JSON.parse(fs.readFileSync(path.join(ARTKIT_ROOT, 'package.json'), 'utf8')).version;

const HELP = `artkit ${VERSION}: render JavaScript art (p5, d3, anything) in headless Chromium

Usage
  artkit render <sketch> [options]    render a still, an animation or a frame series
  artkit capture <sketch> [options]   render, then save its sources, settings and a
                                      preview as a new entry in your sketchbook repo
  artkit preview <sketch> [--port N]  live preview in your browser, reloads on save
  artkit init <file> [--template T]   start a sketch from a template (no file: list templates)
  artkit add [package...]             npm install libraries into this folder
                                      (no names: install what package.json lists)
  artkit libs                         list available libraries

A sketch is a .js/.ts file (plain script or ES module) or an .html page, or an
artkit.json recipe from a sketchbook entry (renders that entry again).
Options can also go in a /* @artkit { ... } */ header in the sketch, or in
<sketch>.artkit.json next to it. Flags win over both.

Modes (--mode, usually inferred)
  still       one image. Captured when the sketch calls artkit.done(), when a p5
              sketch is noLoop()'d, at --at <seconds>, or after the first frame.
  animated    a video or frame sequence: --duration <s> or --frames <n> at --fps.
  custom      frames on demand: the sketch calls artkit.capture() (manual), or
              every --every <s> of sketch time (timer). Runs until artkit.done(),
              --duration, or --timeout.

Frame
  -s, --size WxH         frame size in CSS pixels (default 1080x1080)
      --scale N          pixel density; output is size × scale (default 1)
      --canvas TYPE      2d | webgl | svg: sets artkit.renderer for p5's
                         createCanvas(), and svg makes .svg the default still
      --background C     page background, any CSS color or transparent (default white)
      --selector CSS     capture only this element's box

Time
      --fps N            frames per second (default 30)
  -d, --duration S       animated/custom: seconds to record
      --frames N         animated: number of frames (instead of duration)
      --start S          run this many seconds before recording (warm-up)
      --at S             still: capture at this sketch time
      --trigger T        custom: manual (default) | timer
      --every S          custom: capture every S seconds (implies timer)
      --timeout S        still/custom: give up after S seconds of sketch time (60)
      --clock C          virtual (default, frame-exact) | real (still/custom only)

Output
  -f, --format F         still: png jpg webp svg pdf
                         animated: mp4 webm gif mov, or png jpg webp frame folders
                         custom: png jpg webp svg folders, or mp4 webm gif mov
  -o, --out PATH         output file or folder (default ./out/<name>-<seed>.<ext>)
      --quality N        jpg/webp quality 1-100 (92)
      --crf N            mp4/webm quality, lower is better (18 / 30)
      --out-fps N        custom → video: playback rate of the captured frames (10)
      --no-loop          gif: play once
      --fast             animated video: capture JPEG frames (about 1.5-2x faster,
                         near-lossless) instead of PNG

Capture (artkit capture)
      --sketchbook DIR   the sketchbook repo (default: $ARTKIT_SKETCHBOOK)
      --title T          entry title (default: the sketch's name)
      --message M        commit message (default: title, seed and size)
      --poster S         animations: preview frame at S seconds (default: last frame)
      --date YYYY-MM-DD  file the entry (and its commit) under this date

Sketch
      --seed X           seed for Math.random / artkit.random (default: random)
  -p, --param k=v        value for artkit.params.k (repeatable; JSON values ok)
  -l, --lib NAME         add a library: p5, p5@1, d3, an installed npm package
                         (artkit add), a .js path, or an https:// URL (repeatable)
      --no-auto-libs     don't add p5/d3 automatically when a script uses them
      --module / --no-module   force ES-module bundling on or off
      --keep-going       don't stop on uncaught errors in the sketch
  -c, --config FILE      JSON/JSON5 config file
  -q, --quiet            less output

Examples
  artkit render flow.js --duration 10 --fps 60 --size 1920x1080
  artkit render flow.js -d 6 -f gif --size 600x600 --seed 42
  artkit render plot.js --canvas svg            # d3 → .svg
  artkit render growth.js --every 0.5 -d 20     # a frame every half second
  artkit render poster.js --size 2400x3600 --scale 2 -f png
`;

const OPTIONS = {
  mode: { type: 'string', short: 'm' },
  size: { type: 'string', short: 's' },
  width: { type: 'string' },
  height: { type: 'string' },
  scale: { type: 'string' },
  fps: { type: 'string' },
  duration: { type: 'string', short: 'd' },
  frames: { type: 'string' },
  start: { type: 'string' },
  at: { type: 'string' },
  trigger: { type: 'string' },
  every: { type: 'string' },
  timeout: { type: 'string' },
  canvas: { type: 'string' },
  format: { type: 'string', short: 'f' },
  background: { type: 'string' },
  bg: { type: 'string' },
  seed: { type: 'string' },
  param: { type: 'string', short: 'p', multiple: true },
  lib: { type: 'string', short: 'l', multiple: true },
  'no-auto-libs': { type: 'boolean' },
  module: { type: 'boolean' },
  'no-module': { type: 'boolean' },
  clock: { type: 'string' },
  selector: { type: 'string' },
  out: { type: 'string', short: 'o' },
  quality: { type: 'string' },
  crf: { type: 'string' },
  'out-fps': { type: 'string' },
  'no-loop': { type: 'boolean' },
  'hold-timeout': { type: 'string' },
  'keep-going': { type: 'boolean' },
  fast: { type: 'boolean' },
  config: { type: 'string', short: 'c' },
  quiet: { type: 'boolean', short: 'q' },
  port: { type: 'string' },
  host: { type: 'string' },
  template: { type: 'string', short: 't' },
  sketchbook: { type: 'string' },
  title: { type: 'string' },
  message: { type: 'string' },
  poster: { type: 'string' },
  date: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

function flagsToConfig(v) {
  const f = {};
  const copy = { mode: 'mode', size: 'size', width: 'width', height: 'height', scale: 'scale', fps: 'fps', duration: 'duration', frames: 'frames', start: 'start', at: 'at', trigger: 'trigger', every: 'every', timeout: 'timeout', canvas: 'canvas', format: 'format', background: 'background', seed: 'seed', clock: 'clock', selector: 'selector', out: 'out', quality: 'quality', crf: 'crf', 'out-fps': 'outFps', 'hold-timeout': 'holdTimeout' };
  for (const [flag, key] of Object.entries(copy)) if (v[flag] !== undefined) f[key] = v[flag];
  if (v.bg !== undefined) f.background = v.bg;
  if (v.lib) f.libs = v.lib;
  if (v.param) {
    f.params = {};
    for (const p of v.param) {
      const i = p.indexOf('=');
      if (i < 1) throw new Error(`--param expects key=value, got "${p}"`);
      f.params[p.slice(0, i)] = parseParamValue(p.slice(i + 1));
    }
  }
  if (v['no-auto-libs']) f.autoLibs = false;
  if (v.module) f.module = true;
  if (v['no-module']) f.module = false;
  if (v['no-loop']) f.loop = false;
  if (v['keep-going']) f.keepGoing = true;
  if (v.fast) f.fast = true;
  return f;
}

const log = (msg) => process.stderr.write(`${msg}\n`);

function locate(sketch, cwd) {
  if (!sketch) throw new Error('Which sketch? e.g. artkit render sketch.js');
  let sketchPath = path.resolve(cwd, sketch);
  if (!fs.existsSync(sketchPath)) throw new Error(`No such file: ${sketch}`);
  let configFile = null;
  // A recipe (artkit.json from artkit capture) names its sketch.
  if (sketchPath.endsWith('.json')) {
    let recipe;
    try {
      recipe = JSON.parse(fs.readFileSync(sketchPath, 'utf8'));
    } catch (err) {
      throw new Error(`${sketch} isn't valid JSON: ${err.message}`);
    }
    if (!recipe.sketch) throw new Error(`${sketch} has no "sketch" field; pass the sketch and use --config for settings`);
    configFile = sketchPath;
    sketchPath = path.resolve(path.dirname(sketchPath), recipe.sketch);
    if (!fs.existsSync(sketchPath)) throw new Error(`The recipe's sketch is missing: ${recipe.sketch}`);
  }
  const root = sketchPath.startsWith(cwd + path.sep) ? cwd : path.dirname(configFile || sketchPath);
  return { sketchPath, root, configFile };
}

/** Warns when a recipe was captured with library versions this artkit doesn't have. */
function checkVersions(captured) {
  if (!captured?.builtins) return;
  const now = Object.fromEntries(Object.entries(BUILTIN_LIBS).map(([k, l]) => [k, l.version]));
  for (const [name, version] of Object.entries(captured.builtins)) {
    if (now[name] && now[name] !== version) log(`warning: captured with ${name} ${version}; this artkit has ${now[name]}, so the result may differ`);
  }
}

const fmtBytes = (n) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`);

async function cmdRender(args, v, cwd, keep = null) {
  const located = locate(args[0], cwd);
  const { sketchPath, root } = located;
  const source = fs.readFileSync(sketchPath, 'utf8');
  const { cfg, captured } = resolveConfig({ sketchPath, source, configFile: v.config || located.configFile, flags: flagsToConfig(v) });
  checkVersions(captured);

  const controller = new AbortController();
  let interrupts = 0;
  process.on('SIGINT', () => {
    if (++interrupts > 1) process.exit(130);
    log('\nstopping… (Ctrl-C again to quit now)');
    controller.abort();
  });
  process.on('SIGTERM', () => process.exit(143));

  const result = await render({ sketchPath, source, cfg, root, cwd, log, quiet: v.quiet, signal: controller.signal, keep });
  const rel = path.relative(cwd, result.output) || result.output;
  const st = fs.statSync(result.output);
  const what =
    cfg.mode === 'still'
      ? `${cfg.width * cfg.scale}×${cfg.height * cfg.scale}`
      : `${result.count} frame${result.count === 1 ? '' : 's'}, ${cfg.width * cfg.scale}×${cfg.height * cfg.scale}` +
        (cfg.mode === 'animated' ? ` @ ${cfg.fps} fps` : '');
  const size = st.isFile() ? `, ${fmtBytes(st.size)}` : '';
  console.log(`✓ ${rel}${st.isDirectory() ? '/' : ''}  (${what}${size}) in ${result.seconds.toFixed(1)}s`);
  if (!keep && !v.quiet && !v.seed && !/@artkit[\s\S]*seed/.test(source) && !located.configFile) {
    log(`  same piece again: --seed ${cfg.seed}`);
  }
  return { result, cfg, sketchPath, root };
}

async function cmdCapture(args, v, cwd) {
  const bookArg = v.sketchbook || process.env.ARTKIT_SKETCHBOOK;
  if (!bookArg) throw new Error('Which sketchbook? Pass --sketchbook <folder> or set ARTKIT_SKETCHBOOK to your sketchbook repo.');
  const sketchbook = path.resolve(cwd, bookArg);
  if (!fs.existsSync(path.join(sketchbook, '.git'))) throw new Error(`${bookArg} isn't a git repo. Create it with: git init ${bookArg}`);
  if (fs.existsSync(path.join(sketchbook, PENDING_DIR))) {
    throw new Error(`${path.join(bookArg, PENDING_DIR)} is left over from a capture that wasn't committed. Commit or remove it first.`);
  }
  if (v.date && !/^\d{4}-\d{2}-\d{2}$/.test(v.date)) throw new Error('--date expects YYYY-MM-DD');
  const poster = v.poster != null ? Number(v.poster) : null;
  if (poster != null && !(poster >= 0)) throw new Error('--poster expects seconds, e.g. --poster 3.5');

  const { result, cfg, sketchPath, root } = await cmdRender(args, v, cwd, { poster });
  const date = v.date || process.env.ARTKIT_TODAY || localDate();
  const c = writeCapture({ sketchbook, date, title: v.title, message: v.message, backdate: !!v.date, sketchPath, root, cwd, cfg, result, log });
  console.log(`✓ sketchbook entry ${c.entry}/  (${c.files.length} source file${c.files.length === 1 ? '' : 's'}, recipe, preview)`);
  if (!process.env.ARTKIT_WRAPPER) {
    log(`  commit it from the sketchbook folder with:\n    git add --pathspec-from-file=${PENDING_DIR}/paths && git commit -F ${PENDING_DIR}/message && rm -r ${PENDING_DIR}`);
  }
}

async function cmdPreview(args, v, cwd) {
  const { sketchPath, root } = locate(args[0], cwd);
  await preview({
    sketchPath,
    root,
    cwd,
    configFile: v.config,
    flags: flagsToConfig(v),
    port: Number(v.port || process.env.ARTKIT_PORT || 5173),
    host: v.host || process.env.ARTKIT_HOST || '127.0.0.1',
    log,
  });
  await new Promise(() => {});
}

function cmdAdd(args, cwd) {
  const pkgJson = path.join(cwd, 'package.json');
  if (!args.length && !fs.existsSync(pkgJson)) throw new Error('Which packages? e.g. artkit add three simplex-noise');
  if (!fs.existsSync(pkgJson)) fs.writeFileSync(pkgJson, JSON.stringify({ private: true, type: 'module', dependencies: {} }, null, 2) + '\n');
  // No packages named: install what package.json lists (e.g. in a sketchbook entry,
  // whose package.json pins exact versions), without writing a lock file.
  const npmArgs = args.length ? args : ['--no-package-lock'];
  const r = spawnSync('npm', ['install', '--no-audit', '--no-fund', ...npmArgs], { cwd, stdio: 'inherit' });
  if (r.status !== 0) throw new Error('npm install failed');
  log(`\nimport them in an ES-module sketch (import * as THREE from "three"),\nor load a browser build in a plain script with --lib <package>.`);
}

function templates() {
  const dir = path.join(ARTKIT_ROOT, 'examples');
  return fs
    .readdirSync(dir)
    .filter((f) => /\.(js|ts|html)$/.test(f))
    .map((f) => {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      const desc = (src.match(/^\/\/\s*(.+)$/m) || [])[1] || '';
      return { name: f.replace(/\.[^.]+$/, ''), file: path.join(dir, f), ext: path.extname(f), desc };
    });
}

function cmdInit(args, v, cwd) {
  const list = templates();
  if (!args[0]) {
    console.log('Templates (artkit init <file> --template <name>):\n');
    for (const t of list) console.log(`  ${t.name.padEnd(18)} ${t.desc}`);
    return;
  }
  const t = list.find((x) => x.name === (v.template || 'p5-flowfield'));
  if (!t) throw new Error(`No template "${v.template}". Run artkit init to list them.`);
  let dest = path.resolve(cwd, args[0]);
  if (!path.extname(dest)) dest += t.ext;
  if (fs.existsSync(dest)) throw new Error(`${path.relative(cwd, dest)} already exists`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(t.file, dest);
  console.log(`created ${path.relative(cwd, dest)} from ${t.name}\n  preview: artkit preview ${path.relative(cwd, dest)}\n  render:  artkit render ${path.relative(cwd, dest)}`);
}

function cmdLibs(cwd) {
  console.log('Built in (offline):');
  for (const [name, lib] of Object.entries(BUILTIN_LIBS)) console.log(`  ${name.padEnd(8)} ${lib.version}`);
  const nm = path.join(cwd, 'node_modules');
  if (fs.existsSync(nm)) {
    const pkgs = [];
    for (const d of fs.readdirSync(nm)) {
      if (d.startsWith('.')) continue;
      const dirs = d.startsWith('@') ? fs.readdirSync(path.join(nm, d)).map((s) => `${d}/${s}`) : [d];
      for (const p of dirs) {
        try {
          pkgs.push(`${p} ${JSON.parse(fs.readFileSync(path.join(nm, p, 'package.json'), 'utf8')).version}`);
        } catch {}
      }
    }
    if (pkgs.length) console.log(`\nInstalled here (artkit add):\n  ${pkgs.join('\n  ')}`);
  }
  console.log('\nAnything else: artkit add <package>, or --lib https://… (needs network at render time).');
}

export async function main(argv) {
  const cwd = process.cwd();
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (err) {
    log(`${err.message}\nRun artkit --help for options.`);
    return 2;
  }
  const { values: v, positionals } = parsed;
  if (v.version) {
    console.log(VERSION);
    return 0;
  }
  let [cmd, ...args] = positionals;
  if (v.help || !cmd || cmd === 'help') {
    console.log(HELP);
    return 0;
  }
  if (!['render', 'capture', 'preview', 'add', 'init', 'libs'].includes(cmd)) {
    // `artkit sketch.js ...` is shorthand for render
    args = [cmd, ...args];
    cmd = 'render';
  }
  try {
    if (cmd === 'render') await cmdRender(args, v, cwd);
    else if (cmd === 'capture') await cmdCapture(args, v, cwd);
    else if (cmd === 'preview') await cmdPreview(args, v, cwd);
    else if (cmd === 'add') cmdAdd(args, cwd);
    else if (cmd === 'init') cmdInit(args, v, cwd);
    else if (cmd === 'libs') cmdLibs(cwd);
    return 0;
  } catch (err) {
    if (err.interrupted) return 130;
    log(`✗ ${err.message}`);
    if (process.env.ARTKIT_DEBUG) log(err.stack);
    return 1;
  }
}
