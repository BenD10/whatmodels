// Measures Interaction to Next Paint for the site's common interactions, the
// way a mid-range phone sees them: mobile emulation, 4x CPU throttling, and
// Chrome's own Event Timing entries (the data INP is built from).
//
//   npm run build && npm run preview -- --port 4180 &
//   node scripts/perf/inp.js http://127.0.0.1:4180 [--runs 5] [--third-parties] [--only <text in the name>]
//
// Each scenario opens a fresh page, waits for it to settle, does one thing and
// reports the slowest interaction that thing produced (duration = input delay
// + processing + until the next frame is presented, rounded to 8 ms by Chrome).
// The median over --runs is printed, with the processing part alongside.
// By default every request off the local server is answered empty (as in the
// e2e tests), so the numbers are our own code; --third-parties lets AdSense,
// the consent message and PostHog load for real.

import { chromium, devices } from '@playwright/test';

const args = process.argv.slice(2);
const baseUrl = (args.find((a) => /^https?:/.test(a)) ?? 'http://127.0.0.1:4180').replace(/\/$/, '');
const runs = args.includes('--runs') ? Number(args[args.indexOf('--runs') + 1]) : 5;
const thirdParties = args.includes('--third-parties');
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const CPU_SLOWDOWN = 4;

/** Installed before any page script: collects every event entry with an interactionId. */
function observeEvents() {
  window.__events = [];
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      if (!e.interactionId) continue;
      window.__events.push({
        name: e.name,
        id: e.interactionId,
        duration: e.duration,
        delay: e.processingStart - e.startTime,
        processing: e.processingEnd - e.processingStart,
        presentation: e.startTime + e.duration - e.processingEnd,
      });
    }
  }).observe({ type: 'event', durationThreshold: 16, buffered: true });
}

// [name, path, steps, wait?]; steps get the page and run the interaction(s)
// measured, `wait` ms after the load event (default: once the page has settled)
const SCENARIOS = [
  ['home: VRAM chip (first pick)', '/', async (p) => p.getByRole('button', { name: '24 GB VRAM' }).tap()],
  ['home: VRAM chip (change)', '/?vram=24', async (p) => {
    await p.locator('.change-btn').tap().catch(() => {});
    await settle(p);
    await reset(p);
    await p.getByRole('button', { name: '16 GB VRAM' }).tap();
  }],
  // Someone tapping through sizes: the second tap lands while the first one's
  // results are still rendering, so its input delay is what shows
  ['home: two VRAM chips, 150 ms apart', '/?vram=24', async (p) => {
    await p.locator('.change-btn').tap().catch(() => {});
    await settle(p);
    await reset(p);
    await p.getByRole('button', { name: '16 GB VRAM' }).tap();
    await p.waitForTimeout(150);
    await p.getByRole('button', { name: '32 GB VRAM' }).tap();
  }],
  ['home: GPU search, type "4090"', '/', async (p) => {
    await p.locator('#gpu-select').tap();
    await settle(p);
    await reset(p);
    await p.locator('#gpu-select').pressSequentially('4090', { delay: 120 });
  }],
  ['home: GPU search, pick result', '/', async (p) => {
    await p.locator('#gpu-select').tap();
    await p.locator('#gpu-select').pressSequentially('4090', { delay: 50 });
    await settle(p);
    await reset(p);
    await p.locator('[role="option"]', { hasText: 'RTX 4090' }).first().tap();
  }],
  ['home: use-case chip', '/?gpu=rtx-4090', async (p) => {
    await p.locator('.use-cases .chip', { hasText: 'Coding' }).tap();
  }],
  ['home: context filter', '/?vram=24', async (p) => {
    await p.locator('.change-btn').tap().catch(() => {});
    await p.locator('.filters-toggle').tap();
    await settle(p);
    await reset(p);
    await keySelect(p, '#context-select');
  }],
  ['home: ranked-by select', '/?gpu=rtx-4090', async (p) => keySelect(p, '#sort-select')],
  ['home: view all (dialog)', '/?gpu=rtx-4090', async (p) => {
    await p.locator('#group-fits .view-all').tap();
  }],
  ['home: GPUs that can run this', '/?gpu=rtx-4090', async (p) => {
    await p.locator('.results > .group details.upgrade summary').first().scrollIntoViewIfNeeded();
    await settle(p);
    await reset(p);
    await p.locator('.results > .group details.upgrade summary').first().tap();
  }],
  ['gpu page: memory option', '/gpu/m4-max', async (p) => {
    await p.locator('.configs button').first().tap();
  }],
  ['gpu page: ranked-by select', '/gpu/rtx-4090', async (p) => keySelect(p, '#sort-select')],
  ['gpu page: view all (dialog)', '/gpu/rtx-4090', async (p) => {
    await p.locator('#group-fits .view-all').tap();
  }],
  ['model page: first tap', '/model/qwen3-5-27b', async (p) => {
    await p.locator('h1').tap();
  }],
  // A visitor who starts typing at once: the first tap is what starts AdSense
  // (src/app.html), so with --third-parties its work lands among the keystrokes
  ['home: early tap, then type', '/', async (p) => {
    await p.locator('#gpu-select').tap();
    await p.locator('#gpu-select').pressSequentially('rtx 4090', { delay: 150 });
  }, 1200],
];

// selectOption() fires synthetic events, which have no interactionId; a real
// keypress on the focused select changes it the way a person would
async function keySelect(page, selector) {
  await page.locator(selector).focus();
  await settle(page);
  await reset(page);
  await page.keyboard.press('ArrowDown');
}

async function settle(page) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 300))));
}
async function reset(page) {
  await page.evaluate(() => (window.__events = []));
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN;
}

const browser = await chromium.launch();
const results = [];
for (const [name, path, act, wait] of SCENARIOS) {
  if (only && !name.includes(only)) continue;
  const worst = [];
  for (let i = 0; i < runs; i++) {
    const context = await browser.newContext({ ...devices['Pixel 7'] });
    if (!thirdParties) {
      await context.route((u) => !['127.0.0.1', 'localhost'].includes(u.hostname),
        (r) => r.fulfill({ status: 200, contentType: 'text/plain', body: '' }));
    }
    // Never send analytics from a lab run: PostHog's scripts load, its event uploads don't
    await context.route((u) => u.hostname === 'us.i.posthog.com' && !/^\/(flags|decide)/.test(u.pathname), (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{}' }));
    const page = await context.newPage();
    await page.addInitScript(observeEvents);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN });
    await page.goto(baseUrl + path, { waitUntil: 'load' });
    // Past hydration, the idle prefetch and (with --third-parties) the 3 s ad timer
    await page.waitForTimeout(wait ?? (thirdParties ? 6000 : 2500));
    await reset(page);
    try {
      await act(page);
    } catch (e) {
      console.error(`${name}: ${e.message.split('\n')[0]}`);
    }
    await page.waitForTimeout(600);
    // One row per interaction: its duration, first input delay and the
    // processing time of all its events added up
    const events = await page.evaluate(() => window.__events);
    const byId = new Map();
    for (const e of events) {
      const it = byId.get(e.id) ?? { duration: 0, delay: Infinity, processing: 0 };
      it.duration = Math.max(it.duration, e.duration);
      it.delay = Math.min(it.delay, e.delay);
      it.processing += e.processing;
      byId.set(e.id, it);
    }
    const top = [...byId.values()].reduce((a, b) => (b.duration > (a?.duration ?? -1) ? b : a), null);
    if (top) top.presentation = Math.max(0, top.duration - top.delay - top.processing);
    worst.push(top ?? { duration: 0, processing: 0, delay: 0, presentation: 0 });
    await context.close();
  }
  const pick = (k) => Math.round(median(worst.map((w) => w[k])));
  results.push({ name, inp: pick('duration'), delay: pick('delay'), processing: pick('processing'), presentation: pick('presentation'), max: Math.round(Math.max(...worst.map((w) => w.duration))) });
}
await browser.close();

console.log(`\n${baseUrl}, Pixel 7 emulation, ${CPU_SLOWDOWN}x CPU, ${runs} runs, third parties ${thirdParties ? 'on' : 'stubbed'}`);
console.log('| Interaction | median ms | (input delay / processing / rest) | worst ms |');
console.log('|---|---|---|---|');
// No entry at all means every event of the interaction took under 16 ms
const ms = (v) => (v > 0 ? String(v) : '<16');
for (const r of results) console.log(`| ${r.name} | ${ms(r.inp)} | ${r.inp > 0 ? `${r.delay} / ${r.processing} / ${r.presentation}` : '-'} | ${ms(r.max)} |`);
