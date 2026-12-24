// Virtual clock. Injected before any page script when rendering with clock=virtual.
//
// Replaces requestAnimationFrame, performance.now, Date, setTimeout and setInterval
// with versions driven by the renderer, so every frame is rendered at an exact
// time regardless of how long capture takes. The renderer calls
// window.__artkitClock.advance(ms) once per frame.
(() => {
  if (window.__artkitClock) return;

  const realSetTimeout = window.setTimeout.bind(window);
  const RealDate = window.Date;
  const startEpoch = RealDate.now();
  const channel = new MessageChannel();
  const pending = [];
  channel.port1.onmessage = () => pending.shift()?.();
  // Real macrotask yield: lets every queued microtask (async draw loops, promise
  // chains) settle without waiting on the clamped real setTimeout.
  const yieldTask = () => new Promise((resolve) => {
    pending.push(resolve);
    channel.port2.postMessage(0);
  });

  let now = 0;
  let rafId = 0;
  let rafQueue = new Map();
  let timerId = 0;
  const timers = new Map(); // id -> { at, fn, args, interval }

  // --- time sources ---------------------------------------------------------
  performance.now = () => now;

  function VirtualDate(...args) {
    if (!new.target) return new RealDate(startEpoch + now).toString();
    return args.length
      ? Reflect.construct(RealDate, args, new.target)
      : Reflect.construct(RealDate, [startEpoch + now], new.target);
  }
  VirtualDate.prototype = RealDate.prototype;
  VirtualDate.now = () => startEpoch + now;
  VirtualDate.parse = RealDate.parse;
  VirtualDate.UTC = RealDate.UTC;
  Object.defineProperty(VirtualDate.prototype, 'constructor', { value: VirtualDate });
  window.Date = VirtualDate;

  // --- animation frames -----------------------------------------------------
  window.requestAnimationFrame = (cb) => {
    rafQueue.set(++rafId, cb);
    return rafId;
  };
  window.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  // --- timers ---------------------------------------------------------------
  const addTimer = (fn, delay, args, interval) => {
    if (typeof fn !== 'function') return 0; // string timers are not supported
    const d = Math.max(interval ? 1 : 0, Number(delay) || 0);
    timers.set(++timerId, { at: now + d, fn, args, interval: interval ? d : 0 });
    return timerId;
  };
  window.setTimeout = (fn, delay, ...args) => addTimer(fn, delay, args, false);
  window.setInterval = (fn, delay, ...args) => addTimer(fn, delay, args, true);
  window.clearTimeout = window.clearInterval = (id) => {
    timers.delete(id);
  };

  const nextTimer = (limit) => {
    let bestId = null;
    let best = null;
    for (const [id, t] of timers) {
      if (t.at <= limit && (!best || t.at < best.at || (t.at === best.at && id < bestId))) {
        best = t;
        bestId = id;
      }
    }
    return best ? [bestId, best] : null;
  };

  const report = (err) => {
    // Surface errors the same way an uncaught exception would.
    realSetTimeout(() => {
      throw err;
    });
  };

  async function advance(ms) {
    const target = now + ms;
    let guard = 0;
    for (let hit = nextTimer(target); hit; hit = nextTimer(target)) {
      if (++guard > 100000) break; // runaway zero-delay timer chain
      const [id, t] = hit;
      now = Math.max(now, t.at);
      if (t.interval) t.at += t.interval;
      else timers.delete(id);
      try {
        t.fn(...t.args);
      } catch (err) {
        report(err);
      }
      await Promise.resolve();
    }
    now = target;
    const callbacks = [...rafQueue.values()];
    rafQueue = new Map();
    for (const cb of callbacks) {
      try {
        cb(now);
      } catch (err) {
        report(err);
      }
    }
    // Let async draw functions (p5 2.x awaits redraw) finish and re-queue.
    await yieldTask();
    await yieldTask();
  }

  window.__artkitClock = {
    advance,
    now: () => now,
    yieldTask,
    realSetTimeout,
  };
})();
