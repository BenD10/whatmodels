import { test, expect } from './fixtures.js';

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
