import { test, expect } from './fixtures.js';

/** Properties of `event` captures queued on the PostHog stub (the real library is blocked in tests). */
const captures = (page, event) =>
  page.evaluate(
    (name) => [...(window.posthog ?? [])].filter((c) => c[0] === 'capture' && c[1] === name).map((c) => c[2]),
    event
  );

const filterEvents = async (page, filterName) =>
  (await captures(page, 'filter_changed')).filter((p) => p.filter_name === filterName);

/** On phones the filters (system RAM, GPU count…) fold behind a button. */
async function openFilters(page) {
  const toggle = page.locator('.filters-toggle');
  if (await toggle.isVisible()) await toggle.click();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('typing a multi-digit VRAM sends one manual_vram_entered with the final value', async ({ page }) => {
  await page.locator('#vram-manual').pressSequentially('24.5', { delay: 50 });
  // Results update live, before the event is sent
  await expect(page.locator('.overview')).toBeVisible();
  await expect.poll(() => captures(page, 'manual_vram_entered')).toEqual([{ vram_gb: 24.5 }]);
  // Nothing more arrives once the burst has settled
  await page.waitForTimeout(1000);
  expect(await captures(page, 'manual_vram_entered')).toEqual([{ vram_gb: 24.5 }]);
});

test('blurring the VRAM field sends the pending event at once, without a duplicate later', async ({ page }) => {
  const input = page.locator('#vram-manual');
  await input.pressSequentially('16');
  await input.blur();
  expect(await captures(page, 'manual_vram_entered')).toEqual([{ vram_gb: 16 }]);
  await page.waitForTimeout(1000);
  expect(await captures(page, 'manual_vram_entered')).toEqual([{ vram_gb: 16 }]);
});

test('spinner steps on system RAM coalesce into one filter_changed', async ({ page }) => {
  await openFilters(page);
  const input = page.locator('#system-ram');
  await input.focus();
  for (let i = 0; i < 4; i++) await input.press('ArrowUp');
  await expect(input).toHaveValue('4');
  await expect.poll(() => filterEvents(page, 'system_ram')).toEqual([{ filter_name: 'system_ram', value: 4 }]);
});

test('GPU quantity changes coalesce, and returning to the start value sends nothing', async ({ page }) => {
  await page.locator('#vram-manual').fill('24');
  await openFilters(page);
  const qty = page.locator('#gpu-quantity');
  await qty.focus();
  await qty.press('ArrowUp');
  await qty.press('ArrowUp');
  await expect(qty).toHaveValue('3');
  await expect(page.locator('.quantity-hint')).toBeVisible();
  await expect.poll(() => filterEvents(page, 'gpu_quantity')).toEqual([{ filter_name: 'gpu_quantity', value: 3 }]);

  // 3 → 2 → 3 within one burst: final value equals the last one sent
  await qty.press('ArrowDown');
  await qty.press('ArrowUp');
  await page.waitForTimeout(1200);
  expect(await filterEvents(page, 'gpu_quantity')).toEqual([{ filter_name: 'gpu_quantity', value: 3 }]);
});

test('results_seen fires once, when the answer comes into view, with the hardware and device', async ({ page }, testInfo) => {
  await page.goto('/?gpu=rtx-4060');
  await expect.poll(() => captures(page, 'results_seen')).toHaveLength(1);
  const [seen] = await captures(page, 'results_seen');
  expect(seen).toMatchObject({ vram_gb: 8, gpu_id: 'rtx-4060', hardware: 'gpu', from_url: true });
  expect(seen.fits_count).toBeGreaterThan(0);
  expect(seen.device).toBe(testInfo.project.name === 'mobile' ? 'mobile' : 'desktop');

  // Changing the hardware doesn't send another one in the same page view
  await page.goto('/');
  await page.locator('#vram-manual').fill('12');
  await page.locator('.top-pick').scrollIntoViewIfNeeded();
  await expect.poll(() => captures(page, 'results_seen')).toHaveLength(1);
  expect((await captures(page, 'results_seen'))[0]).toMatchObject({ vram_gb: 12, gpu_id: null, hardware: 'manual', from_url: false });
});
