// Loads the home tool's results module (HomeResults.svelte) once, on demand.
//
// The home page's first download is only the hardware form. The answer (model
// rows, fit maths, top pick, run commands) is a separate chunk, fetched:
//   - straight away when the page opens with hardware set (a shared ?gpu= or
//     ?vram= link), in parallel with hydration;
//   - when the browser is idle otherwise, so it's usually there before the
//     visitor has picked a GPU;
//   - at the latest, when hardware is first set.
// scripts/perf/budgets.js measures only what the page preloads, so keeping
// this split is what holds the home JS budget.

let pending = null;

/** @returns {Promise<typeof import('$lib/components/HomeResults.svelte').default>} */
export function loadHomeResults() {
  pending ??= import('$lib/components/HomeResults.svelte').then((m) => m.default);
  return pending;
}

/** Start loading once the browser has nothing better to do (or after 2 s). */
export function prefetchHomeResultsWhenIdle() {
  if (typeof window === 'undefined') return;
  const start = () => loadHomeResults().catch(() => { pending = null; });
  if ('requestIdleCallback' in window) window.requestIdleCallback(start, { timeout: 2000 });
  else setTimeout(start, 200);
}
