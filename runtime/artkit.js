// The `artkit` API available to every sketch, in both render and preview.
// Loaded as the first script on the page, before any library.
(() => {
  if (window.artkit) return;

  const cfg = Object.assign({ params: {} }, window.__ARTKIT_CONFIG__ || {});
  const query = new URLSearchParams(location.search);
  const parseValue = (v) => {
    try {
      return JSON.parse(v);
    } catch {
      return v;
    }
  };
  const params = { ...(cfg.params || {}) };
  if (query.has('seed')) cfg.seed = query.get('seed');
  for (const [k, v] of query) if (k.startsWith('p.')) params[k.slice(2)] = parseValue(v);

  // --- seeded randomness ----------------------------------------------------
  // Math.random is replaced with a seeded generator so a seed reproduces a piece
  // exactly (p5's random() and noise() both build on Math.random).
  const hashSeed = (str) => {
    let h = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return () => {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  };
  const makeRandom = (seed) => {
    const next = hashSeed(String(seed));
    let a = next(), b = next(), c = next(), d = next();
    return () => {
      a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
      let t = (a + b) | 0;
      a = b ^ (b >>> 9);
      b = (c + (c << 3)) | 0;
      c = (c << 21) | (c >>> 11);
      d = (d + 1) | 0;
      t = (t + d) | 0;
      c = (c + t) | 0;
      return (t >>> 0) / 4294967296;
    };
  };
  const seed = cfg.seed ?? String(Math.floor(Math.random() * 1e9));
  Math.random = makeRandom(seed);
  const ownRandom = makeRandom(`${seed}:artkit`);

  // --- state the renderer reads ---------------------------------------------
  const holds = new Map();
  let holdId = 0;
  let captures = [];
  let doneFlag = false;
  let frame = 0;
  const p5s = new Set();
  const t0 = performance.now();
  const clockNow = () => (window.__artkitClock ? window.__artkitClock.now() : performance.now() - t0);

  const preview = !!cfg.preview;
  const log = (...a) => console.info('[artkit]', ...a);

  const artkit = {
    width: cfg.width,
    height: cfg.height,
    scale: cfg.scale,
    fps: cfg.fps,
    mode: cfg.mode,
    canvas: cfg.canvas,
    // Pass straight to p5's createCanvas: 'webgl' or 'p2d' (p5's WEBGL / P2D).
    renderer: cfg.canvas === 'webgl' ? 'webgl' : 'p2d',
    seed,
    params,
    preview,
    rendering: !preview,
    /** Seconds of sketch time since the page started. */
    get time() {
      return clockNow() / 1000;
    },
    /** Frames the renderer has stepped so far (0 in preview). */
    get frame() {
      return frame;
    },
    /** Seeded random in [0, 1), independent of Math.random (libraries can't shift it). */
    random(min, max) {
      const r = ownRandom();
      if (min === undefined) return r;
      if (max === undefined) return r * min;
      return min + r * (max - min);
    },
    /** custom mode: save the frame as it stands at the end of this tick. */
    capture(label) {
      if (preview) return log('capture', label ?? '');
      captures.push(label == null ? null : String(label));
    },
    /** Finish: still mode captures now, animated/custom stop recording. */
    done() {
      if (preview) return log('done');
      doneFlag = true;
    },
    /** Pause the clock until the returned function is called (async work). */
    hold(label = 'hold') {
      const id = ++holdId;
      holds.set(id, String(label));
      let released = false;
      return () => {
        if (released) return;
        released = true;
        holds.delete(id);
      };
    },
    /** Hold the clock while a promise settles; returns its value. */
    async wait(promise, label = 'wait') {
      const release = artkit.hold(label);
      try {
        return await promise;
      } finally {
        release();
      }
    },
  };
  Object.defineProperty(window, 'artkit', { value: artkit, enumerable: true });

  // --- p5 integration -------------------------------------------------------
  // Holds the clock while p5 runs preload/setup (both can be async), and tracks
  // instances so still mode can notice noLoop().
  const trackP5 = (inst) => {
    if (!inst || p5s.has(inst)) return;
    p5s.add(inst);
    inst.__artkitDraws = 0;
    inst.__artkitRelease = artkit.hold('p5 setup');
  };
  const p5SetupDone = (inst) => {
    if (!inst) return;
    inst.__artkitRelease?.();
    inst.__artkitRelease = null;
  };
  const p5Drew = (inst) => {
    if (!inst) return;
    inst.__artkitDraws = (inst.__artkitDraws || 0) + 1;
  };
  const hookP5 = (P) => {
    if (!P || P.__artkitHooked) return;
    try {
      Object.defineProperty(P, '__artkitHooked', { value: true });
      if (typeof P.registerAddon === 'function') {
        // p5 2.x
        P.registerAddon((_p5, _fn, lifecycles) => {
          lifecycles.presetup = function () {
            trackP5(this);
          };
          lifecycles.postsetup = function () {
            p5SetupDone(this);
          };
          lifecycles.postdraw = function () {
            p5Drew(this);
          };
        });
      } else if (P.prototype && typeof P.prototype.registerMethod === 'function') {
        // p5 1.x calls hooks with `this` = window in global mode.
        const inst = (ctx) => (ctx === window ? P.instance : ctx);
        P.prototype.registerMethod('init', function () {
          trackP5(inst(this));
        });
        P.prototype.registerMethod('afterSetup', function () {
          p5SetupDone(inst(this));
        });
        P.prototype.registerMethod('post', function () {
          p5Drew(inst(this));
        });
      }
    } catch (err) {
      console.warn('[artkit] could not hook p5:', err);
    }
  };
  window.__artkitHookP5 = hookP5;
  // Library scripts assign the global (`var p5 = ...` or `window.p5 = ...`);
  // intercept that so hooks are in place before any instance exists.
  let P5;
  Object.defineProperty(window, 'p5', {
    configurable: true,
    enumerable: true,
    get: () => P5,
    set: (v) => {
      P5 = v;
      hookP5(v);
    },
  });

  // --- hooks for the renderer -----------------------------------------------
  const p5State = () => {
    const list = [...p5s];
    return {
      count: list.length,
      setupDone: list.every((p) => p._setupDone),
      looping: list.some((p) => p._loop !== false),
      draws: list.reduce((n, p) => n + (p.__artkitDraws || 0), 0),
    };
  };
  const status = () => {
    const s = {
      time: clockNow() / 1000,
      frame,
      holds: [...holds.values()],
      captures,
      done: doneFlag,
      p5: p5State(),
    };
    captures = [];
    return s;
  };
  window.__artkitStatus = status;
  window.__artkitHoldList = () => [...holds.values()];
  window.__artkitTick = async (ms) => {
    if (window.__artkitClock) await window.__artkitClock.advance(ms);
    frame++;
    return status();
  };

  // Preview: forward errors to the preview shell so they show over the sketch.
  if (preview && window.parent !== window) {
    const send = (message) => window.parent.postMessage({ artkit: 'error', message }, '*');
    window.addEventListener('error', (e) => send(e.message || String(e.error)));
    window.addEventListener('unhandledrejection', (e) => send(String(e.reason?.stack || e.reason)));
    log(`seed ${seed}`, params);
  }
})();
