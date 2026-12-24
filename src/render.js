// Drives a sketch in headless Chromium and captures stills, videos or frame series.
import fs from 'node:fs';
import path from 'node:path';
import { buildPage, ARTKIT_ROOT } from './page.js';
import { startServer } from './server.js';
import { launchBrowser } from './browser.js';
import { sequenceSink, videoSink, writeFile } from './encode.js';
import { VIDEO_FORMATS } from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const CLOCK_SOURCE = () => fs.readFileSync(path.join(ARTKIT_ROOT, 'runtime/clock.js'), 'utf8');

export function outputPath(cfg, sketchPath, cwd, kind) {
  const name = path.basename(sketchPath).replace(/\.[^.]+$/, '');
  const base = `${name}-${cfg.seed}`;
  const leaf = kind === 'dir' ? base : `${base}.${cfg.format}`;
  if (!cfg.out) return path.join(cwd, 'out', leaf);
  const out = path.resolve(cwd, cfg.out);
  const isDir = cfg.out.endsWith('/') || (fs.existsSync(out) && fs.statSync(out).isDirectory());
  if (isDir) return path.join(out, leaf);
  if (kind === 'file' && !path.extname(out)) return `${out}.${cfg.format}`;
  return out;
}

class Progress {
  constructor(enabled) {
    this.tty = process.stderr.isTTY && enabled;
    this.enabled = enabled;
    this.last = 0;
  }
  update(text) {
    if (!this.enabled) return;
    const now = Date.now();
    if (this.tty) {
      if (now - this.last < 100) return;
      process.stderr.write(`\r\x1b[K${text}`);
    } else {
      if (now - this.last < 5000) return;
      process.stderr.write(`${text}\n`);
    }
    this.last = now;
  }
  clear() {
    if (this.tty) process.stderr.write('\r\x1b[K');
  }
}

/**
 * keep: for artkit capture, { poster: seconds | null }. The result then also
 * carries a PNG preview (the still itself, the frame at `poster`, or the last
 * frame) and the project files the page loaded.
 */
export async function render({ sketchPath, source, cfg, root, cwd, log, quiet = false, signal, keep = null }) {
  const started = Date.now();
  const note = quiet ? () => {} : log; // informational lines; warnings always use log
  const built = await buildPage({ sketchPath, source, cfg, root });
  const { info } = built;
  note(
    `${path.relative(cwd, sketchPath) || sketchPath} · ${info.kind}` +
      (info.libs.length ? ` · libs: ${info.libs.join(', ')}${info.autoLibs.length ? ` (auto: ${info.autoLibs.join(', ')})` : ''}` : '') +
      ` · seed ${cfg.seed}`,
  );

  const served = new Set();
  const { server, origin } = await startServer({ root, state: built, onServe: (f) => served.add(f) });
  let preview = null;
  const browser = await launchBrowser();
  const progress = new Progress(!quiet);
  let sink = null;
  let fatal = null;

  try {
    const page = await browser.newPage();
    // Emulate the frame size on the same session that takes the screenshots, so
    // a clip at scale 1 comes back in device pixels in both headless modes.
    const cdp = await page.createCDPSession();
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: cfg.width,
      height: cfg.height,
      deviceScaleFactor: cfg.scale,
      mobile: false,
    });
    const transparent = cfg.background === 'transparent';
    if (transparent) {
      await cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    }
    if (cfg.clock === 'virtual') await page.evaluateOnNewDocument(CLOCK_SOURCE());

    // Network requests hold the clock, so data and images load "instantly".
    // Tracked from raw CDP events: a body the page never reads (p5 1.x peeks at
    // images with fetch) never "finishes", so a response that has gone quiet
    // for 500ms stops counting.
    const inflight = new Map(); // requestId -> { url, lastActivity (0 until the response arrives) }
    await cdp.send('Network.enable');
    const quietUrl = (url) => url.endsWith('/favicon.ico') || url.startsWith('data:') || url.startsWith('blob:');
    cdp.on('Network.requestWillBeSent', (e) => {
      if (!quietUrl(e.request.url)) inflight.set(e.requestId, { url: e.request.url, lastActivity: 0 });
    });
    cdp.on('Network.responseReceived', (e) => {
      const r = inflight.get(e.requestId);
      if (!r) return;
      if (e.response.status >= 300) inflight.delete(e.requestId);
      else r.lastActivity = Date.now();
      if (e.response.status >= 400) log(`warning: ${e.response.status} for ${e.response.url}`);
    });
    cdp.on('Network.dataReceived', (e) => {
      const r = inflight.get(e.requestId);
      if (r) r.lastActivity = Date.now();
    });
    cdp.on('Network.loadingFinished', (e) => inflight.delete(e.requestId));
    cdp.on('Network.loadingFailed', (e) => {
      const r = inflight.get(e.requestId);
      inflight.delete(e.requestId);
      if (r && !e.canceled) log(`warning: request failed: ${r.url} (${e.errorText})`);
    });
    const pruneInflight = () => {
      const now = Date.now();
      for (const [id, r] of inflight) if (r.lastActivity && now - r.lastActivity > 500) inflight.delete(id);
    };
    page.on('console', (msg) => {
      const text = msg.text();
      if (text.startsWith('[artkit]') || text.startsWith('Failed to load resource') || text.includes('GL Driver Message')) return;
      progress.clear();
      const type = msg.type();
      log(`[sketch${type === 'log' || type === 'info' ? '' : ' ' + type}] ${text}`);
    });
    page.on('pageerror', (err) => {
      progress.clear();
      log(`[sketch exception] ${err.stack || err.message || err}`);
      if (!cfg.keepGoing && !fatal) fatal = new Error(`The sketch threw an error (use --keep-going to ignore): ${err.message || err}`);
    });

    const check = () => {
      if (fatal) throw fatal;
      if (signal?.aborted) throw Object.assign(new Error('interrupted'), { interrupted: true });
    };

    await page.goto(origin + built.urlPath, { waitUntil: 'load', timeout: 120_000 });
    await page.evaluate(() => document.fonts?.ready);

    const settle = async (holds) => {
      if (!holds.length && !inflight.size) return;
      const t0 = Date.now();
      for (;;) {
        check();
        pruneInflight();
        holds = await page.evaluate(() => window.__artkitHoldList());
        if (!holds.length && !inflight.size) {
          // Let load handlers and promise chains run before time moves on.
          await page.evaluate(() => new Promise((r) => (window.__artkitClock?.realSetTimeout || setTimeout)(r, 0)));
          return;
        }
        if (process.env.ARTKIT_DEBUG && Date.now() - t0 > 500 && !settle.warned) {
          settle.warned = true;
          log(`debug: waiting on ${[...holds, ...[...inflight.values()].map((r) => r.url)].join(', ')}`);
        }
        if (Date.now() - t0 > cfg.holdTimeout * 1000) {
          const waiting = [...holds, ...[...inflight.values()].map((r) => `request ${r.url}`)];
          throw new Error(`Timed out after ${cfg.holdTimeout}s waiting on: ${waiting.join(', ')}`);
        }
        await sleep(5);
      }
    };

    const dt = 1000 / cfg.fps;
    let status = await page.evaluate(() => window.__artkitStatus());
    await settle(status.holds);
    const tick = async () => {
      check();
      if (cfg.clock === 'real') await sleep(dt);
      status = await page.evaluate((ms) => window.__artkitTick(ms), dt);
      await settle(status.holds);
      return status;
    };

    // --- capture helpers ---------------------------------------------------
    let clip = null;
    const region = async () => {
      if (clip) return clip;
      const probe = await page.evaluate((sel) => {
        const box = (el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        };
        if (sel) {
          const el = document.querySelector(sel);
          return el ? { target: box(el) } : { missing: true };
        }
        const art = [...document.querySelectorAll('canvas, svg')]
          .filter((el) => !el.closest('svg') || el.tagName.toLowerCase() === 'svg')
          .map(box)
          .sort((a, b) => b.width * b.height - a.width * a.height)[0];
        return { art };
      }, cfg.selector);
      if (probe.missing) throw new Error(`--selector "${cfg.selector}" matched nothing`);
      if (probe.target) {
        const t = probe.target;
        clip = { x: Math.round(t.x), y: Math.round(t.y), width: Math.round(t.width), height: Math.round(t.height) };
        if (!clip.width || !clip.height) throw new Error(`--selector "${cfg.selector}" has no size`);
      } else {
        clip = { x: 0, y: 0, width: cfg.width, height: cfg.height };
        const a = probe.art;
        if (a && (Math.abs(a.width - cfg.width) > 1 || Math.abs(a.height - cfg.height) > 1)) {
          progress.clear();
          log(
            `note: the sketch draws a ${Math.round(a.width)}x${Math.round(a.height)} element but the frame is ${cfg.width}x${cfg.height}. ` +
              `Size it with artkit.width/artkit.height (or windowWidth/windowHeight in p5), or pass --size ${Math.round(a.width)}x${Math.round(a.height)} or --selector canvas.`,
          );
        }
      }
      return clip;
    };
    const grab = async (format = 'png', quality = cfg.quality) => {
      const c = await region();
      const { data } = await cdp.send('Page.captureScreenshot', {
        format: format === 'jpg' ? 'jpeg' : format,
        ...(format === 'png' ? {} : { quality }),
        clip: { ...c, scale: 1 },
        captureBeyondViewport: false,
        optimizeForSpeed: true,
      });
      return Buffer.from(data, 'base64');
    };
    const grabSvg = async () => {
      const svg = await page.evaluate((sel) => {
        let el = sel ? document.querySelector(sel) : null;
        if (el && el.tagName.toLowerCase() !== 'svg') el = el.querySelector('svg');
        if (!el) {
          el = [...document.querySelectorAll('svg')]
            .filter((s) => !s.parentElement.closest('svg'))
            .sort((a, b) => {
              const ra = a.getBoundingClientRect();
              const rb = b.getBoundingClientRect();
              return rb.width * rb.height - ra.width * ra.height;
            })[0];
        }
        if (!el) return null;
        const copy = el.cloneNode(true);
        copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        if (copy.innerHTML.includes('xlink:')) copy.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
        const r = el.getBoundingClientRect();
        if (!copy.getAttribute('width')) copy.setAttribute('width', Math.round(r.width));
        if (!copy.getAttribute('height')) copy.setAttribute('height', Math.round(r.height));
        return new XMLSerializer().serializeToString(copy);
      }, cfg.selector);
      if (!svg) throw new Error('format svg needs an <svg> element on the page (d3, raw SVG); this sketch has none');
      return Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n${svg}\n`);
    };
    const capture = (format, quality) => (format === 'svg' ? grabSvg() : grab(format, quality));

    const sketchTime = () => status.time;
    const usesDone = /artkit\s*\.\s*done\s*\(/.test(source);
    const usesCapture = /artkit\s*\.\s*capture\s*\(/.test(source);

    // p5 setup can take a while (preload, async setup, even awaiting a timer).
    // Run the clock without recording until it's done, so animations start on
    // their first real frame; p5 counts millis() and frames from setup's end.
    const waitForP5Setup = async () => {
      while (status.p5.count > 0 && !status.p5.setupDone) {
        await tick();
        if (sketchTime() >= cfg.timeout) throw new Error(`p5 setup hadn't finished after ${cfg.timeout}s of sketch time (see --timeout)`);
        progress.update(`waiting for setup · t=${sketchTime().toFixed(1)}s`);
      }
    };

    // --- modes ---------------------------------------------------------------
    let output;
    let count = 0;

    if (cfg.mode === 'animated') {
      const total = cfg.frames ?? Math.max(1, Math.round(cfg.duration * cfg.fps));
      await waitForP5Setup();
      const warmup = Math.round(cfg.start * cfg.fps);
      for (let i = 0; i < warmup; i++) {
        await tick();
        progress.update(`warming up ${i + 1}/${warmup}`);
      }
      const isVideo = VIDEO_FORMATS.includes(cfg.format);
      // --fast: JPEG frames into the encoder (about 2x quicker to capture, near-lossless at q95).
      const frameFormat = isVideo ? (cfg.fast && !transparent && cfg.format !== 'gif' ? 'jpg' : 'png') : cfg.format;
      output = outputPath(cfg, sketchPath, cwd, isVideo ? 'file' : 'dir');
      sink = isVideo
        ? videoSink(output, { format: cfg.format, fps: cfg.fps, crf: cfg.crf, transparent, loop: cfg.loop, input: frameFormat })
        : sequenceSink(output, cfg.format);
      const t0 = Date.now();
      for (let i = 0; i < total; i++) {
        await tick();
        await sink.write(await capture(frameFormat, frameFormat === 'jpg' && isVideo ? 95 : undefined));
        count++;
        if (keep?.poster != null && !preview && status.time >= keep.poster - 1e-9) preview = await grab('png');
        const rate = count / ((Date.now() - t0) / 1000);
        progress.update(`frame ${count}/${total} · ${rate.toFixed(1)} fps · eta ${Math.ceil((total - count) / rate)}s`);
        if (status.done) {
          progress.clear();
          note(`artkit.done() called at frame ${count}; stopping`);
          break;
        }
      }
      await sink.close();
    } else if (cfg.mode === 'still') {
      const limit = cfg.at ?? cfg.timeout;
      let reason = null;
      for (;;) {
        await tick();
        const p5 = status.p5;
        const t = sketchTime();
        if (cfg.at != null) {
          if (t >= cfg.at - 1e-9) reason = `t=${t.toFixed(2)}s`;
        } else if (status.done) reason = 'artkit.done()';
        else if (status.captures.length) reason = 'artkit.capture()';
        else if (!usesDone && p5.count > 0 && p5.setupDone && p5.draws > 0 && !p5.looping) reason = 'noLoop()';
        else if (!usesDone && p5.count > 0 && p5.setupDone && p5.draws > 0) reason = 'first frame';
        else if (!usesDone && p5.count === 0) reason = 'first frame';
        if (reason) break;
        if (t >= limit) {
          reason = `timeout (${limit}s)`;
          progress.clear();
          log(`warning: no done signal after ${limit}s of sketch time; capturing anyway (raise --timeout or call artkit.done())`);
          break;
        }
        progress.update(`running · t=${t.toFixed(1)}s`);
      }
      progress.clear();
      output = outputPath(cfg, sketchPath, cwd, 'file');
      if (cfg.format === 'pdf') {
        const pdf = await page.pdf({ width: `${cfg.width}px`, height: `${cfg.height}px`, printBackground: !transparent, pageRanges: '1' });
        writeFile(output, pdf);
      } else {
        const data = await capture(cfg.format);
        writeFile(output, data);
        if (keep && cfg.format === 'png') preview = data;
      }
      count = 1;
      note(`captured at ${reason}`);
    } else {
      // custom: frames on demand (artkit.capture()) or on a timer
      const isVideo = VIDEO_FORMATS.includes(cfg.format);
      output = outputPath(cfg, sketchPath, cwd, isVideo ? 'file' : 'dir');
      sink = isVideo
        ? videoSink(output, { format: cfg.format, fps: cfg.outFps ?? 10, crf: cfg.crf, transparent, loop: cfg.loop })
        : sequenceSink(output, cfg.format);
      if (cfg.trigger === 'manual' && !usesCapture) {
        log('note: trigger is manual but the sketch never calls artkit.capture(); nothing will be saved. Use --every N for a timer.');
      }
      await waitForP5Setup();
      const t0 = sketchTime();
      const end = t0 + (cfg.duration ?? cfg.timeout);
      let next = t0 + cfg.start;
      for (;;) {
        await tick();
        const t = sketchTime();
        if (cfg.trigger === 'timer') {
          if (t >= next - 1e-9) {
            await sink.write(await capture(isVideo ? 'png' : cfg.format), isVideo ? undefined : `t${t.toFixed(2)}s`);
            count++;
            while (next <= t + 1e-9) next += cfg.every;
          }
        } else if (status.captures.length) {
          const label = status.captures.find((l) => l != null);
          await sink.write(await capture(isVideo ? 'png' : cfg.format), label);
          count++;
        }
        progress.update(`t=${t.toFixed(1)}s/${end.toFixed(1)}s · ${count} captured`);
        if (status.done || t >= end - 1e-9) break;
      }
      progress.clear();
      await sink.close();
      if (!count) {
        if (sink.kind === 'sequence') fs.rmSync(output, { recursive: true, force: true });
        throw new Error('No frames were captured.');
      }
    }
    progress.clear();
    // The page still shows the final frame: use it unless a poster was taken.
    if (keep && !preview) preview = await grab('png');
    return { output, count, seconds: (Date.now() - started) / 1000, info, preview, served: [...served], sources: built.sources };
  } catch (err) {
    progress.clear();
    if (err.interrupted && sink && sink.count > 0) {
      await sink.close().catch(() => {});
      log(`interrupted; kept ${sink.count} frame(s) in ${sink.path}`);
      err.partial = sink.path;
    } else if (sink) {
      await sink.abort().catch(() => {});
    }
    throw err;
  } finally {
    await browser.close().catch(() => {});
    server.close();
  }
}
