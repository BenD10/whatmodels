import { test, expect } from './fixtures.js';

test('memory switcher updates results and the tool link', async ({ page }) => {
  await page.goto('/gpu/m3-ultra');
  const intro = page.locator('.intro');
  await expect(intro).toContainText('512 GB'); // prerenders the largest option
  await expect(page.locator('.configs button.active')).toHaveText('512 GB');

  await page.locator('.configs button', { hasText: '96 GB' }).click();
  await expect(intro).toContainText('96 GB');
  await expect(page.locator('.configs button.active')).toHaveText('96 GB');
  await expect(page.getByTestId('open-in-tool')).toHaveAttribute('href', /\?gpu=m3-ultra&mem=96$/);
  await expect(page.getByTestId('open-in-tool')).toContainText('Open in the tool with the M3 Ultra (96 GB)');
});

test('GPU page JSON-LD lists the models that run well, linking to model pages', async ({ page }) => {
  await page.goto('/gpu/rtx-4090');
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  const graph = blocks.flatMap((b) => JSON.parse(b)['@graph'] ?? []);
  const list = graph.find((n) => n['@type'] === 'ItemList');
  expect(list.name).toBe('Best local AI models for the RTX 4090');
  expect(list.itemListElement.length).toBeGreaterThan(0);
  expect(list.itemListElement.length).toBeLessThanOrEqual(10);
  expect(list.itemListElement.map((it) => it.position)).toEqual(list.itemListElement.map((_, i) => i + 1));

  // The first item is a real model page (the site serves at the root in e2e)
  const first = list.itemListElement[0];
  const url = new URL(first.url);
  expect(url.origin).toBe('https://whatmodelscanirun.com');
  expect(url.pathname).toMatch(/^\/model\/[a-z0-9-]+$/);
  await page.goto(url.pathname);
  await expect(page.locator('h1')).toContainText(first.name);
});

test('model page lists quantizations and GPUs that run it', async ({ page }) => {
  await page.goto('/model/qwen3-5-27b');
  await expect(page.locator('h1')).toHaveText('Qwen3.5 27B GPU and VRAM requirements: size and which GPUs run it');
  await expect(page).toHaveTitle('Qwen3.5 27B GPU and VRAM requirements: size and which GPUs run it | What Models?');
  await expect(page.locator('table tbody tr')).not.toHaveCount(0);
  const gpuLink = page.locator('.gpu-list a.gpu-name').first();
  await expect(gpuLink).toHaveAttribute('href', /\/gpu\//);
});

test('a GPU page opens the tool with that GPU, and its tier link with that much VRAM', async ({ page }) => {
  await page.goto('/gpu/rtx-4060');
  await expect(page.locator('.tier-link')).toHaveAttribute('href', /\/\?vram=8$/);
  await page.getByTestId('open-in-tool').click();
  await expect(page).toHaveURL(/\/\?gpu=rtx-4060$/);
  await expect(page.locator('.overview')).toBeVisible();
});

test('a model page says how it runs on the GPU in the link', async ({ page, consoleErrors }) => {
  // Qwen3.5 27B: 16.5 GB at Q4_K_M, so it runs well on a 24 GB card
  await page.goto('/model/qwen3-5-27b?gpu=rtx-4090');
  const yours = page.getByTestId('on-your-gpu');
  await expect(yours).toContainText(/^On your RTX 4090: runs well at Q\w+, with \d+K context at ~\d+ tok\/s\./);
  await expect(yours.getByRole('link', { name: 'Back to the tool' })).toHaveAttribute('href', /\/\?gpu=rtx-4090$/);

  // A unified chip at a given memory size, a card too small, and manual VRAM (no speed)
  await page.goto('/model/qwen3-5-27b?gpu=m4-max&mem=128');
  await expect(yours).toContainText('On your M4 Max (128 GB): runs well');
  await page.goto('/model/qwen3-5-27b?gpu=rtx-4060');
  await expect(yours).toContainText(/^On your RTX 4060: doesn't fit in 8 GB; it needs [\d.]+ GB for 16K context\./);
  await page.goto('/model/qwen3-5-27b?vram=24');
  await expect(yours).toContainText(/^With 24 GB of VRAM: runs well at Q\w+, with \d+K context\./);
  await expect(yours).not.toContainText('tok/s');

  // No hardware, or an unknown GPU: no line
  await page.goto('/model/qwen3-5-27b');
  await expect(yours).toHaveCount(0);
  await page.goto('/model/qwen3-5-27b?gpu=not-a-gpu');
  await page.waitForLoadState('networkidle');
  await expect(yours).toHaveCount(0);
  expect(consoleErrors).toEqual([]);
});
