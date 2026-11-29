import { test, expect } from './fixtures.js';

// /primer is "How it works": the primer, how the numbers are made, the
// dataset docs (once /data/) and the About page (once /about)

test('How it works has every section, in heading order', async ({ page, consoleErrors }) => {
  await page.goto('/primer');
  await expect(page.locator('h1')).toHaveText('How it works: running LLMs locally');
  expect(await page.title()).toMatch(/^How it works/);

  for (const [id, name] of [
    ['basics', 'Running LLMs locally: the basics'],
    ['numbers', 'How the numbers are made'],
    ['limits', "What the estimates don't cover"],
    ['data', 'The data'],
    ['about', 'About'],
  ]) {
    await expect(page.locator(`section#${id} > h2`), id).toHaveText(name);
  }

  // Headings never skip a level
  const levels = await page.locator('main :is(h1, h2, h3, h4)').evaluateAll((els) => els.map((el) => Number(el.tagName[1])));
  expect(levels[0]).toBe(1);
  levels.forEach((level, i) => {
    if (i > 0) expect(level - levels[i - 1], `heading ${i}`).toBeLessThanOrEqual(1);
  });

  // Body links are underlined, not told apart by colour alone
  const decoration = await page.locator('main article p a').first().evaluate((a) => getComputedStyle(a).textDecorationLine);
  expect(decoration).toContain('underline');
  expect(consoleErrors).toEqual([]);
});

test('#about says who runs it, how to reach them and how it is funded', async ({ page }) => {
  await page.goto('/primer#about');
  const about = page.locator('#about');
  await expect(about).toBeInViewport();
  await expect(about.getByRole('link', { name: 'BenD10' })).toHaveAttribute('href', 'https://github.com/BenD10');
  await expect(about.getByRole('link', { name: 'hello@whatmodelscanirun.com' })).toHaveAttribute('href', 'mailto:hello@whatmodelscanirun.com');
  await expect(about).toContainText('As an Amazon Associate');

  // Organization structured data: only what the repo states
  const graph = await page.locator('script[type="application/ld+json"]').evaluateAll((els) =>
    els.flatMap((el) => JSON.parse(el.textContent)['@graph'] ?? [])
  );
  const org = graph.find((n) => n['@type'] === 'Organization');
  expect(org.sameAs).toEqual(['https://github.com/BenD10/whatmodels']);
  expect(org.email).toBe('hello@whatmodelscanirun.com');
  for (const field of ['address', 'foundingDate', 'founder']) expect(org).not.toHaveProperty(field);
});

test('every internal link on How it works resolves', async ({ page }) => {
  await page.goto('/primer');
  const body = page.locator('main article');
  const internal = await body.locator('a[href]').evaluateAll((els) =>
    [...new Set(els.map((a) => new URL(a.href)).filter((u) => u.origin === location.origin).map((u) => u.pathname))]
  );
  expect(internal).toEqual(expect.arrayContaining(['/', '/models', '/new.xml', '/privacy', '/data/models.json', '/data/gpus.json']));
  for (const path of internal) {
    const res = await page.request.get(path);
    expect(res.status(), path).toBe(200);
  }
  // In-page anchors all exist
  const anchors = await body.locator('a[href^="#"]').evaluateAll((els) => els.map((a) => a.getAttribute('href').slice(1)));
  for (const id of anchors) await expect(page.locator(`[id="${id}"]`), id).toHaveCount(1);

  const external = await body.locator('a[href^="https://"]').evaluateAll((els) => els.map((a) => a.href));
  expect(external).toEqual(
    expect.arrayContaining([
      'https://github.com/BenD10/whatmodels',
      'https://github.com/BenD10/whatmodels/issues',
      'https://github.com/BenD10/whatmodels/blob/main/docs/speed-calibration.md',
    ])
  );
});
