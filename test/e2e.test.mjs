// End-to-end tests: run the real CLI on small sketches and check what comes out.
//
// In the image (what CI does):  scripts/test
// Against a local Chrome:       npm test   (needs ffmpeg/ffprobe and CHROME_PATH)
// Set ARTKIT_BIN to test a specific command, e.g. ARTKIT_BIN="node /path/to/bin/artkit.js".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = import.meta.dirname;
const FIXTURES = path.join(here, 'fixtures');
const localBin = path.join(here, '..', 'bin', 'artkit.js');
const [bin, ...binArgs] = process.env.ARTKIT_BIN
  ? process.env.ARTKIT_BIN.split(' ')
  : fs.existsSync(localBin)
    ? [process.execPath, localBin]
    : ['artkit'];
const hasFfprobe = spawnSync('ffprobe', ['-version']).status === 0;

/** A fresh copy of the fixtures to work in. */
function workdir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'artkit-e2e-'));
  fs.cpSync(FIXTURES, dir, { recursive: true });
  return dir;
}

function artkit(cwd, ...args) {
  return spawnSync(bin, [...binArgs, ...args], { cwd, encoding: 'utf8', timeout: 180_000 });
}

function ok(result) {
  assert.equal(result.status, 0, `artkit exited ${result.status}:\n${result.stderr}`);
  return result;
}

function png(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.toString('latin1', 1, 4), 'PNG', `${file} isn't a PNG`);
  // IHDR: width, height, then bit depth and color type (2 = RGB, 6 = RGBA).
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), colorType: b[25] };
}

function probe(file) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height,nb_read_frames', '-of', 'json', file], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(r.stdout).streams[0];
  return { codec: s.codec_name, width: s.width, height: s.height, frames: Number(s.nb_read_frames) };
}

const sketchLines = (stderr, prefix) =>
  stderr.split('\n').filter((l) => l.startsWith(`[sketch] ${prefix}`)).map((l) => l.slice(`[sketch] ${prefix}`.length).trim());

test('still: renders at the requested size, and --scale multiplies it', () => {
  const dir = workdir();
  ok(artkit(dir, 'render', 'still.js', '--seed', '1', '-o', 'a.png', '-q'));
  assert.deepEqual(png(path.join(dir, 'a.png')), { width: 120, height: 80, colorType: 2 });
  ok(artkit(dir, 'render', 'still.js', '--seed', '1', '--scale', '2', '-o', 'b.png', '-q'));
  assert.equal(png(path.join(dir, 'b.png')).width, 240);
  assert.equal(png(path.join(dir, 'b.png')).height, 160);
});

test('seeds: the same seed gives the same bytes, a different seed a different piece', () => {
  const dir = workdir();
  for (const [out, seed] of [['a.png', '7'], ['b.png', '7'], ['c.png', '8']]) {
    ok(artkit(dir, 'render', 'still.js', '--seed', seed, '-o', out, '-q'));
  }
  const read = (f) => fs.readFileSync(path.join(dir, f));
  assert.ok(read('a.png').equals(read('b.png')), 'seed 7 rendered twice should match');
  assert.ok(!read('a.png').equals(read('c.png')), 'seed 8 should differ from seed 7');
});

test('virtual clock: every frame sees exactly 1000/fps more time', () => {
  const dir = workdir();
  const r = ok(artkit(dir, 'render', 'clock.js', '--frames', '4', '--fps', '10', '--size', '20x20', '-f', 'png', '-o', 'frames', '-q'));
  const times = sketchLines(r.stderr, 'frame-time').map((l) => l.split(' ').map(Number));
  // requestAnimationFrame's timestamp, performance.now() and Date all agree.
  assert.deepEqual(times, [[100, 100, 100], [200, 200, 200], [300, 300, 300], [400, 400, 400]]);
});

test('animated: mp4 and gif have the requested frames and size', { skip: !hasFfprobe && 'no ffprobe' }, () => {
  const dir = workdir();
  ok(artkit(dir, 'render', 'anim.js', '--frames', '12', '--size', '64x48', '-o', 'a.mp4', '-q'));
  assert.deepEqual(probe(path.join(dir, 'a.mp4')), { codec: 'h264', width: 64, height: 48, frames: 12 });
  ok(artkit(dir, 'render', 'anim.js', '--frames', '6', '--size', '32x32', '-f', 'gif', '-o', 'a.gif', '-q'));
  assert.deepEqual(probe(path.join(dir, 'a.gif')), { codec: 'gif', width: 32, height: 32, frames: 6 });
});

test('transparent background keeps an alpha channel', () => {
  const dir = workdir();
  ok(artkit(dir, 'render', 'alpha.js', '--background', 'transparent', '-o', 'a.png', '-q'));
  assert.equal(png(path.join(dir, 'a.png')).colorType, 6);
});

test('d3 + --canvas svg exports a vector file', () => {
  const dir = workdir();
  ok(artkit(dir, 'render', 'vector.js', '-o', 'v.svg', '-q'));
  const svg = fs.readFileSync(path.join(dir, 'v.svg'), 'utf8');
  assert.match(svg, /^<\?xml/);
  assert.equal((svg.match(/<circle/g) || []).length, 10);
});

test('custom: a timer keeps one frame per interval', () => {
  const dir = workdir();
  ok(artkit(dir, 'render', 'anim.js', '--every', '0.5', '-d', '2', '--size', '20x20', '-o', 'timer', '-q'));
  // t = 1/30s (the first frame), then 0.5, 1.0, 1.5 and 2.0.
  assert.equal(fs.readdirSync(path.join(dir, 'timer')).length, 5);
});

test('custom: artkit.capture() keeps the frames the sketch asks for, artkit.done() stops', () => {
  const dir = workdir();
  ok(artkit(dir, 'render', 'steps.js', '-o', 'steps', '-q'));
  assert.deepEqual(fs.readdirSync(path.join(dir, 'steps')).sort(), ['00001-step-1.png', '00002-step-2.png', '00003-step-3.png']);
});

test('ES modules: bare imports are bundled from the built-in packages', () => {
  const dir = workdir();
  const r = ok(artkit(dir, 'render', 'module.mjs', '--size', '40x20', '-o', 'm.png', '-q'));
  assert.deepEqual(sketchLines(r.stderr, 'module-ok'), ['20']);
});

test('loading holds the clock: p5 2 async setup and p5 1 preload draw the loaded image', () => {
  const dir = workdir();
  for (const sketch of ['hold.js', 'hold-v1.js']) {
    const r = ok(artkit(dir, 'render', sketch, '-o', `${sketch}.png`, '-q'));
    assert.deepEqual(sketchLines(r.stderr, 'center'), ['255,0,0,255'], `${sketch} drew before its image loaded`);
  }
});

test('p5 async setup may wait on a timer; recording starts with the first real frame', () => {
  const dir = workdir();
  const r = ok(artkit(dir, 'render', 'slow-setup.js', '--frames', '2', '-f', 'png', '-o', 'slow', '-q'));
  // One draw per recorded frame, each already red: nothing was captured before setup finished.
  assert.deepEqual(sketchLines(r.stderr, 'draw'), ['1 255,0,0,255', '2 255,0,0,255']);
});

test('errors in the sketch fail the render with the message', () => {
  const dir = workdir();
  const r = artkit(dir, 'render', 'throws.js', '-d', '1', '-q');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /notDefined is not defined/);
});

test('capture: files an entry with its sources, and its recipe renders the same image', () => {
  const dir = workdir();
  const book = fs.mkdtempSync(path.join(os.tmpdir(), 'artkit-book-'));
  fs.mkdirSync(path.join(book, '.git')); // capture only checks that it's a repo; the wrapper runs git
  ok(artkit(dir, 'capture', 'shared/main.js', '--sketchbook', book, '--seed', '5', '--title', 'Shared dots', '--date', '2024-01-02', '-q'));

  const name = '2024-01-02-shared-dots';
  const entry = path.join(book, name);
  for (const f of ['shared/main.js', 'common/helpers.js', 'artkit.json', 'preview.png', 'README.md']) {
    assert.ok(fs.existsSync(path.join(entry, f)), `entry is missing ${f}`);
  }
  const recipe = JSON.parse(fs.readFileSync(path.join(entry, 'artkit.json'), 'utf8'));
  assert.equal(recipe.sketch, 'shared/main.js');
  assert.equal(recipe.seed, '5');
  assert.deepEqual(recipe.libs, ['p5', '../common/helpers.js']);

  const pending = (f) => fs.readFileSync(path.join(book, '.artkit-capture', f), 'utf8');
  assert.deepEqual(pending('paths').trim().split('\n'), [name, 'README.md', '.gitignore']);
  assert.match(pending('message'), /^Shared dots: seed 5, 100x100 still\n/);
  assert.equal(pending('date').trim(), '2024-01-02T12:00:00');
  assert.match(fs.readFileSync(path.join(book, 'README.md'), 'utf8'), /\[2024-01-02 · Shared dots\]\(2024-01-02-shared-dots\/\)/);

  ok(artkit(book, 'render', `${name}/artkit.json`, '-o', 'again.png', '-q'));
  assert.ok(fs.readFileSync(path.join(book, 'again.png')).equals(fs.readFileSync(path.join(entry, 'preview.png'))));
});

test('preview: serves the sketch and its settings', async (t) => {
  const dir = workdir();
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(bin, [...binArgs, 'preview', 'still.js', '--port', String(port)], { cwd: dir });
  t.after(() => child.kill());
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('preview never started')), 30_000);
    child.stderr.on('data', (d) => {
      if (String(d).includes('preview on')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('exit', (code) => reject(new Error(`preview exited ${code}`)));
  });
  const info = await (await fetch(`http://127.0.0.1:${port}/__artkit/info.json`)).json();
  assert.equal(info.width, 120);
  assert.equal(info.height, 80);
  const page = await (await fetch(`http://127.0.0.1:${port}${info.url}`)).text();
  assert.match(page, /still\.js/);
});
