// Main-thread scheduling for interactions (Interaction to Next Paint).
//
// A tap's INP runs until the next frame is painted, and everything the tap
// sets off synchronously (Svelte flushes its effects in a microtask, still
// inside the event) lands before that frame. Re-rendering the results takes
// a few hundred ms on a mid-range phone, so the controls hand that work to
// the task after the next paint: the pressed chip shows at once and the
// answer follows a frame later.
//
// Imports nothing, so any page can use it without pulling in other code.

/**
 * Run `fn` in a new task once the next frame has been painted. Calling it
 * again before then is fine; each call runs its own `fn` (use the returned
 * cancel to drop a superseded one).
 * @param {() => void} fn
 * @returns {() => void} cancel
 */
export function afterNextPaint(fn) {
  if (typeof requestAnimationFrame !== 'function') {
    const t = setTimeout(fn, 0);
    return () => clearTimeout(t);
  }
  let timer = null;
  let cancelled = false;
  // rAF fires just before the frame is painted; a task queued from it runs after
  const raf = requestAnimationFrame(() => {
    if (!cancelled) timer = setTimeout(fn, 0);
  });
  return () => {
    cancelled = true;
    cancelAnimationFrame(raf);
    if (timer != null) clearTimeout(timer);
  };
}

/**
 * Run `fn` when the browser is idle (at the latest after `timeout` ms), for
 * work nobody is waiting on yet.
 * @param {() => void} fn
 * @param {number} [timeout]
 * @returns {() => void} cancel
 */
export function whenIdle(fn, timeout = 1000) {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(fn, { timeout });
    return () => cancelIdleCallback(id);
  }
  const t = setTimeout(fn, 50);
  return () => clearTimeout(t);
}
