import { test, expect } from './fixtures.js';

const PAGES = [
  '/',
  '/?gpu=rtx-4060',
  '/gpu/rtx-4060',
  '/gpu/m3-ultra',
  '/model/qwen3-5-27b',
  '/model/qwen3-5-27b?gpu=rtx-4090',
  '/gpus',
  '/models',
  '/primer',
  '/privacy',
];

for (const path of PAGES) {
  test(`${path} renders cleanly`, async ({ page, consoleErrors }) => {
    await page.goto(path);
    await page.waitForLoadState('networkidle');

    await expect(page.locator('main')).toBeVisible();
    await expect(page.locator('title')).toHaveCount(1);
    expect(await page.title()).not.toBe('');

    const overflowsX = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflowsX, 'page scrolls horizontally').toBe(false);
    expect(consoleErrors).toEqual([]);

    // One <h1> per page, and a canonical URL without the query string
    await expect(page.locator('h1')).toHaveCount(1);
    const canonical = page.locator('link[rel="canonical"]');
    await expect(canonical).toHaveCount(1);
    expect(await canonical.getAttribute('href')).toBe(`https://whatmodelscanirun.com${path.split('?')[0]}`);
  });
}

test('nav highlights the current section', async ({ page }) => {
  const active = page.locator('.content-card > nav a.active');
  for (const [path, label] of [
    ['/', 'Tool'],
    ['/gpus', 'GPUs'],
    ['/gpu/rtx-4060', 'GPUs'],
    ['/models', 'Models'],
    ['/model/qwen3-5-27b', 'Models'],
    ['/primer', 'How it works'],
  ]) {
    await page.goto(path);
    await expect(active, path).toHaveText(label);
  }
});

test('the nav and footer are the trimmed set, and every link resolves', async ({ page }) => {
  await page.goto('/');
  const nav = page.locator('.content-card > nav a');
  await expect(nav).toHaveText(['Tool', 'GPUs', 'Models', 'How it works']);
  const footer = page.locator('footer a');
  await expect(footer).toHaveText(['release notes', 'Dataset', 'GitHub', 'Report an issue', 'Privacy']);
  await expect(page.locator('footer')).toContainText(/Data updated [A-Z][a-z]+ \d{4}/);

  const hrefs = await page.locator('.content-card > nav a, footer a').evaluateAll((els) => els.map((a) => a.href));
  for (const href of hrefs) {
    const url = new URL(href);
    if (url.origin !== new URL(page.url()).origin) {
      expect(href).toMatch(/^https:\/\/github\.com\/BenD10\/whatmodels(\/issues)?$/);
      continue;
    }
    const res = await page.request.get(url.pathname);
    expect(res.status(), href).toBe(200);
    if (url.hash) {
      await page.goto(href);
      await expect(page.locator(`[id="${url.hash.slice(1)}"]`), href).toBeVisible();
      await page.goto('/');
    }
  }
});

test('landing pages use their own title as the <h1>', async ({ page }) => {
  await page.goto('/gpu/rtx-4060');
  await expect(page.locator('h1')).toHaveText('What AI models can an RTX 4060 (8 GB) run?');
  await page.goto('/');
  await expect(page.locator('h1')).toContainText('What');
});

test('sitemap dates data pages and lists every landing page', async ({ request }) => {
  const xml = await (await request.get('/sitemap.xml')).text();
  const urls = [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
  const lastmod = (u) => u.match(/<lastmod>([^<]+)<\/lastmod>/)?.[1] ?? null;
  const gpuUrl = urls.find((u) => u.includes('/gpu/rtx-4060<'));
  expect(lastmod(gpuUrl)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(lastmod(urls.find((u) => u.includes('/privacy<')))).toBeNull();
  expect(urls.some((u) => u.includes('/model/arete-27b<'))).toBe(true);
});

test('short-context models explain why every GPU is a tight fit', async ({ page }) => {
  await page.goto('/model/gemma-2-9b');
  await expect(page.locator('.intro')).toContainText('trained context is only 8K');
  await expect(page.locator('table thead')).not.toContainText('32K context');
});

test('models too big for any GPU say how big the largest one is', async ({ page }) => {
  await page.goto('/model/mistral-large-4-1t-a52b');
  await expect(page.locator('.intro')).toContainText('more than any single GPU in our database');
});
