import { test, expect } from './fixtures.js';
import { AD_SLOTS } from '../../src/lib/ads.js';

// AdSense loads on the first interaction or 3 s after the load event (the
// loader in src/app.html), so it doesn't compete with the page while it
// renders. The fixtures answer every third-party request with an empty 200.
const isAds = (url) => new URL(url).hostname === 'pagead2.googlesyndication.com';

function adRequests(page) {
  const times = [];
  page.on('request', (r) => {
    if (isAds(r.url())) times.push(Date.now());
  });
  return times;
}

test('AdSense is not requested while the page loads', async ({ page }) => {
  const ads = adRequests(page);
  await page.goto('/', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  expect(ads).toEqual([]);
  expect(await page.evaluate(() => window.__adsRequestedAt ?? null)).toBeNull();
});

test('the first interaction requests AdSense once', async ({ page }) => {
  const ads = adRequests(page);
  await page.goto('/', { waitUntil: 'load' });
  await page.keyboard.press('Tab');
  await expect.poll(() => ads.length).toBe(1);
  await page.mouse.wheel(0, 200);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  expect(ads).toHaveLength(1);
  expect(await page.evaluate(() => typeof window.__adsRequestedAt)).toBe('number');
});

test('without an interaction, AdSense is requested about 3 s after load', async ({ page }) => {
  const ads = adRequests(page);
  await page.goto('/', { waitUntil: 'load' });
  const loadedAt = Date.now();
  await expect.poll(() => ads.length, { timeout: 8000 }).toBe(1);
  // 3 s after load, with slack for a busy test machine
  expect(ads[0] - loadedAt).toBeGreaterThan(2500);
});

// Hand-placed units (src/lib/ads.js). A placement without a slot number must
// leave no trace; the rest of these run by themselves once one is set.
const PLACEMENTS = [
  { placement: 'home_start', path: '/', ready: 'section.empty' },
  { placement: 'home_results', path: '/?gpu=rtx-4090', ready: '.top-pick' },
  { placement: 'model', path: '/model/qwen3-5-27b', ready: 'h1' },
];

for (const { placement, path, ready } of PLACEMENTS) {
  const slot = AD_SLOTS[placement];
  const selector = `.ad-slot[data-placement="${placement}"]`;

  test(`${placement}: nothing on the page while it has no slot number`, async ({ page }) => {
    test.skip(slot != null, 'slot number set');
    await page.goto(path);
    await expect(page.locator(ready).first()).toBeVisible();
    await expect(page.locator('.ad-slot, ins.adsbygoogle')).toHaveCount(0);
  });

  test(`${placement}: requested once near the screen, and filling it moves nothing`, async ({ page }) => {
    test.skip(slot == null, 'no slot number yet');
    await page.goto(path);
    await expect(page.locator(ready).first()).toBeVisible();
    const box = page.locator(selector);
    await box.scrollIntoViewIfNeeded();
    await expect.poll(() => page.evaluate(() => window.adsbygoogle?.length ?? 0)).toBe(1);
    await expect(box.locator('ins')).toHaveAttribute('data-ad-slot', slot);

    // Fits the screen, and keeps its height when the ad (or nothing) arrives
    const measure = () => page.evaluate((s) => {
      const r = document.querySelector(s).getBoundingClientRect();
      return { height: r.height, page: document.documentElement.scrollHeight, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    }, selector);
    const before = await measure();
    expect(before.height).toBeGreaterThan(90);
    expect(before.overflow).toBeLessThanOrEqual(0);
    await expect(box.locator('.ad-label')).toBeHidden();
    await box.locator('ins').evaluate((ins) => {
      ins.dataset.adStatus = 'filled';
      ins.innerHTML = '<div style="height:600px;width:970px">ad</div>';
    });
    await expect(box.locator('.ad-label')).toBeVisible();
    expect(await measure()).toEqual(before);
  });
}

test('home_start: picking hardware before AdSense loads takes the request back', async ({ page }) => {
  test.skip(AD_SLOTS.home_start == null, 'no slot number yet');
  await page.goto('/');
  const box = page.locator('.ad-slot[data-placement="home_start"]');
  await box.scrollIntoViewIfNeeded();
  await expect.poll(() => page.evaluate(() => window.adsbygoogle?.length ?? 0)).toBe(1);
  await page.getByRole('button', { name: '8 GB VRAM', exact: true }).click();
  await expect(box).toHaveCount(0);
  // Every waiting request has a unit on the page
  await expect.poll(() => page.evaluate(() => window.adsbygoogle.length - document.querySelectorAll('ins.adsbygoogle').length)).toBeLessThanOrEqual(0);
});
