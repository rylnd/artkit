// artkit capture: after a render, copy what the piece is made of into a dated
// sketchbook entry with a recipe to render it again, a preview and a README, and
// leave a commit message for the host wrapper (which runs git) to use.
import fs from 'node:fs';
import path from 'node:path';
import { ARTKIT_ROOT } from './page.js';

export const VERSION = JSON.parse(fs.readFileSync(path.join(ARTKIT_ROOT, 'package.json'), 'utf8')).version;
export const PENDING_DIR = '.artkit-capture'; // in the sketchbook; the wrapper commits from it, then removes it
const INDEX_START = '<!-- artkit:entries -->';
const INDEX_END = '<!-- /artkit:entries -->';

const posix = (p) => p.split(path.sep).join('/');
const slug = (s) =>
  String(s)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'piece';

/** "flow.js" → flow; "20231229/index.html" → 20231229 (generic names use the folder). */
export function pieceName(sketchPath) {
  const base = path.basename(sketchPath).replace(/\.[^.]+$/, '');
  return ['index', 'main', 'sketch'].includes(base.toLowerCase()) ? path.basename(path.dirname(sketchPath)) : base;
}

export function localDate(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Settings that matter for each mode; the rest would only add noise to the recipe. */
const KEYS = {
  common: ['mode', 'width', 'height', 'scale', 'fps', 'canvas', 'format', 'background', 'seed', 'params', 'libs', 'module', 'clock', 'selector'],
  still: ['at', 'timeout', 'quality'],
  animated: ['duration', 'frames', 'start', 'crf', 'loop', 'quality'],
  custom: ['trigger', 'every', 'duration', 'start', 'timeout', 'outFps', 'crf', 'loop', 'quality'],
};

function commonDir(files) {
  let dir = path.dirname(files[0]);
  for (const f of files) {
    while (dir !== path.dirname(dir) && !f.startsWith(dir + path.sep)) dir = path.dirname(dir);
  }
  return dir;
}

function describe(cfg) {
  const size = `${cfg.width}×${cfg.height}${cfg.scale !== 1 ? ` at ${cfg.scale}x` : ''}`;
  if (cfg.mode === 'still') return { short: `${cfg.width}x${cfg.height} still`, long: `${size} still` };
  const secs = cfg.frames != null ? +(cfg.frames / cfg.fps).toFixed(2) : cfg.duration;
  if (cfg.mode === 'animated') {
    return { short: `${cfg.width}x${cfg.height} animated ${secs}s`, long: `${size}, animated: ${secs}s at ${cfg.fps} fps` };
  }
  const how = cfg.trigger === 'timer' ? `a frame every ${cfg.every}s` : 'frames captured by the sketch';
  return { short: `${cfg.width}x${cfg.height} custom`, long: `${size}, custom: ${how}` };
}

function updateIndex(sketchbook, entry, title, date) {
  const file = path.join(sketchbook, 'README.md');
  let text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '# Sketchbook\n';
  if (!text.includes(INDEX_START)) text = `${text.trimEnd()}\n\n${INDEX_START}\n${INDEX_END}\n`;
  const start = text.indexOf(INDEX_START) + INDEX_START.length;
  const end = text.indexOf(INDEX_END, start);
  const lines = text
    .slice(start, end)
    .split('\n')
    .filter((l) => l.trim() && !l.includes(`](${entry}/)`));
  lines.unshift(`- [${date} · ${title}](${entry}/)`);
  // Newest first. Entry folders start with their date; the sort is stable, so
  // the new entry stays ahead of earlier ones from the same day.
  const key = (l) => ((l.match(/\]\(([^)]+)\)/) || [])[1] || '').slice(0, 10);
  lines.sort((a, b) => key(b).localeCompare(key(a)));
  fs.writeFileSync(file, `${text.slice(0, start)}\n${lines.join('\n')}\n${text.slice(end)}`);
}

/** Keeps capture leftovers and re-render byproducts (out/, node_modules/) out of the sketchbook. */
function ensureGitignore(sketchbook) {
  const file = path.join(sketchbook, '.gitignore');
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const have = new Set(text.split('\n').map((l) => l.trim()));
  const missing = [`${PENDING_DIR}/`, 'node_modules/', 'out/'].filter((l) => !have.has(l));
  if (!missing.length) return false;
  fs.writeFileSync(file, `${text}${text && !text.endsWith('\n') ? '\n' : ''}${missing.join('\n')}\n`);
  return true;
}

/**
 * Writes the sketchbook entry. result is render()'s result (with keep set), built
 * from the same run. Returns { entry, files, message }.
 */
export function writeCapture({ sketchbook, date, title, message, backdate, sketchPath, root, cwd, cfg, result, log }) {
  const { sources, served, preview, info } = result;
  const outDir = path.join(cwd, 'out');
  const inside = (f, dir) => f === dir || f.startsWith(dir + path.sep);

  // Everything local the piece is made of: the sketch, its imports and local
  // libraries, and whatever the page loaded from the project while rendering.
  const skipped = [];
  const files = [...new Set([...sources.files, ...served])].filter((f) => {
    const ok =
      inside(f, root) &&
      !inside(f, outDir) &&
      !inside(f, sketchbook) &&
      !f.split(path.sep).includes('node_modules') &&
      fs.existsSync(f) &&
      fs.statSync(f).isFile();
    if (!ok && !inside(f, outDir) && !f.split(path.sep).includes('node_modules')) skipped.push(f);
    return ok;
  });
  if (!files.includes(sketchPath)) files.unshift(sketchPath);
  for (const f of skipped) log(`note: not copying ${f} (outside the project folder)`);

  const base = commonDir(files);
  const name = title || pieceName(sketchPath);
  let entry = `${date}-${slug(name)}`;
  if (fs.existsSync(path.join(sketchbook, entry))) entry = `${entry}-${slug(cfg.seed)}`;
  for (let n = 2; fs.existsSync(path.join(sketchbook, entry)); n++) entry = entry.replace(/(-\d+)?$/, `-${n}`);
  const entryDir = path.join(sketchbook, entry);

  const copied = [];
  for (const f of files) {
    const rel = path.relative(base, f);
    fs.mkdirSync(path.dirname(path.join(entryDir, rel)), { recursive: true });
    fs.copyFileSync(f, path.join(entryDir, rel));
    copied.push(posix(rel));
  }
  const sketchRel = posix(path.relative(base, sketchPath));

  // Recipe: the settings this render actually used, loadable with
  // `artkit render artkit.json`. Libraries are pinned (no auto-detection) and
  // local ones point at their copies relative to the sketch.
  // Entries keep paths relative to the sketch, so a spec written relative to the
  // sketch stays as written (matching its @artkit header); others are rewritten.
  const libs = info.resolvedLibs.map((lib) => {
    if (!lib.local || path.resolve(path.dirname(sketchPath), lib.spec) === lib.file) return lib.spec;
    const rel = posix(path.relative(path.dirname(sketchPath), lib.file));
    return rel.startsWith('.') ? rel : `./${rel}`;
  });
  const recipe = { sketch: sketchRel };
  for (const k of [...KEYS.common, ...KEYS[cfg.mode]]) {
    const v = cfg[k];
    if (v == null || (k === 'module' && v === 'auto') || (k === 'params' && !Object.keys(v).length) || k === 'libs') continue;
    recipe[k] = v;
  }
  recipe.libs = libs;
  recipe.autoLibs = false;
  recipe.capture = {
    date,
    artkit: VERSION,
    builtins: sources.builtins,
    ...(Object.keys(sources.packages).length ? { packages: sources.packages } : {}),
    ...(sources.urls.length ? { urls: sources.urls } : {}),
  };
  fs.writeFileSync(path.join(entryDir, 'artkit.json'), JSON.stringify(recipe, null, 2) + '\n');

  if (Object.keys(sources.packages).length) {
    const pkg = { private: true, type: 'module', dependencies: sources.packages };
    fs.writeFileSync(path.join(entryDir, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  }
  if (preview) fs.writeFileSync(path.join(entryDir, 'preview.png'), preview);

  const d = describe(cfg);
  const made = [
    ...Object.entries(sources.builtins).filter(([n]) => !/^d3-/.test(n) || !sources.builtins.d3).map(([n, v]) => `${n.replace(/@\d+$/, '')} ${v}`),
    ...Object.entries(sources.packages).map(([n, v]) => `${n} ${v}`),
  ];
  const posterNote = cfg.mode === 'still' ? '' : ' (the preview is a single frame)';
  const readme = [
    `# ${name}`,
    '',
    preview ? `![${name}](preview.png)\n` : null,
    `${date} · seed \`${cfg.seed}\` · ${d.long}${posterNote}`,
    message ? `\n${message}` : null,
    '',
    `Made with artkit ${VERSION}${made.length ? ` and ${made.join(', ')}` : ''}.`,
    sources.urls.length ? `Loads from the web: ${sources.urls.join(', ')}.` : null,
    '',
    'Render it again from this folder:',
    '',
    '```sh',
    ...(Object.keys(sources.packages).length ? ['artkit add        # installs the packages in package.json'] : []),
    'artkit render artkit.json',
    '```',
    '',
  ]
    .filter((l) => l != null)
    .join('\n');
  fs.writeFileSync(path.join(entryDir, 'README.md'), readme);

  updateIndex(sketchbook, entry, name, date);
  const paths = [entry, 'README.md'];
  if (ensureGitignore(sketchbook)) paths.push('.gitignore');

  const subject = message ? message.split('\n')[0] : `${name}: seed ${cfg.seed}, ${d.short}`;
  const body = [
    message && message.includes('\n') ? message.split('\n').slice(1).join('\n').trim() : null,
    `Seed ${cfg.seed}, ${d.long.replace(/×/g, 'x')}. Render again with: artkit render ${entry}/artkit.json`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const pending = path.join(sketchbook, PENDING_DIR);
  fs.mkdirSync(pending, { recursive: true });
  fs.writeFileSync(path.join(pending, 'message'), `${subject}\n\n${body}\n`);
  fs.writeFileSync(path.join(pending, 'paths'), paths.join('\n') + '\n');
  fs.writeFileSync(path.join(pending, 'date'), backdate ? `${date}T12:00:00\n` : '');

  return { entry, files: copied, subject, paths };
}
