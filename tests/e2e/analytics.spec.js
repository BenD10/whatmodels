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

/** VRAM by hand: "Other" opens the box for any value. */
async function openVramOther(page) {
  await page.getByRole('button', { name: 'Other VRAM amount' }).click();
  await expect(page.locator('#vram-manual')).toBeFocused();
}

test('a VRAM chip sends one manual_vram_entered, like typing it', async ({ page }) => {
  await page.getByRole('button', { name: '24 GB VRAM' }).click();
  await expect(page.locator('.overview')).toBeVisible();
  expect(await captures(page, 'manual_vram_entered')).toEqual([{ vram_gb: 24 }]);
  await page.waitForTimeout(1000);
  expect(await captures(page, 'manual_vram_entered')).toEqual([{ vram_gb: 24 }]);
});

test('typing a multi-digit VRAM sends one manual_vram_entered with the final value', async ({ page }) => {
  await openVramOther(page);
  await page.locator('#vram-manual').pressSequentially('24.5', { delay: 50 });
  // Results update live, before the event is sent
  await expect(page.locator('.overview')).toBeVisible();
  await expect.poll(() => captures(page, 'manual_vram_entered')).toEqual([{ vram_gb: 24.5 }]);
  // Nothing more arrives once the burst has settled
  await page.waitForTimeout(1000);
  expect(await captures(page, 'manual_vram_entered')).toEqual([{ vram_gb: 24.5 }]);
});

test('blurring the VRAM field sends the pending event at once, without a duplicate later', async ({ page }) => {
  await openVramOther(page);
  const input = page.locator('#vram-manual');
  await input.pressSequentially('16');
  await input.blur();
  expect(await captures(page, 'manual_vram_entered')).toEqual([{ vram_gb: 16 }]);
  await page.waitForTimeout(1000);
  expect(await captures(page, 'manual_vram_entered')).toEqual([{ vram_gb: 16 }]);
});

test('picking a system RAM size sends one filter_changed', async ({ page }) => {
  await openFilters(page);
  await page.locator('#system-ram-select').selectOption('32');
  expect(await filterEvents(page, 'system_ram')).toEqual([{ filter_name: 'system_ram', value: 32 }]);
  await expect(page).toHaveURL(/[?&]ram=32\b/);
});

test('spinner steps on an Other system RAM coalesce into one filter_changed', async ({ page }) => {
  await openFilters(page);
  await page.locator('#system-ram-select').selectOption('other');
  const input = page.locator('#system-ram');
  await input.focus();
  for (let i = 0; i < 4; i++) await input.press('ArrowUp');
  await expect(input).toHaveValue('4');
  await expect.poll(() => filterEvents(page, 'system_ram')).toEqual([{ filter_name: 'system_ram', value: 4 }]);
});

test('the GPU count sends one filter_changed per pick, and repeating a value sends nothing', async ({ page }) => {
  await page.getByRole('button', { name: '24 GB VRAM' }).click();
  await page.getByRole('button', { name: '+ I have more than one' }).click();
  const qty = page.locator('#gpu-quantity');
  await expect(qty).toBeFocused();
  await qty.selectOption('3');
  await expect(page.locator('.quantity-hint')).toHaveText('= 72 GB');
  expect(await filterEvents(page, 'gpu_quantity')).toEqual([{ filter_name: 'gpu_quantity', value: 3 }]);
  await qty.selectOption('2');
  await qty.selectOption('2');
  expect(await filterEvents(page, 'gpu_quantity')).toEqual([
    { filter_name: 'gpu_quantity', value: 3 },
    { filter_name: 'gpu_quantity', value: 2 },
  ]);
});

test('a use-case chip sends use_case_selected', async ({ page }) => {
  await page.getByRole('button', { name: 'Coding', exact: true }).click();
  await page.getByRole('button', { name: 'Images', exact: true }).click();
  expect(await captures(page, 'use_case_selected')).toEqual([{ use_case: 'coding' }, { use_case: 'images' }]);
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
  await page.getByRole('button', { name: '12 GB VRAM' }).click();
  await page.locator('.top-pick').scrollIntoViewIfNeeded();
  await expect.poll(() => captures(page, 'results_seen')).toHaveLength(1);
  expect((await captures(page, 'results_seen'))[0]).toMatchObject({ vram_gb: 12, gpu_id: null, hardware: 'manual', from_url: false });
});
