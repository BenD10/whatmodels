import { test, expect } from './fixtures.js';

for (const [path, key, firstField] of [
  ['/data/models.json', 'models', 'kv_per_1k_gb'],
  ['/data/gpus.json', 'gpus', 'manufacturer'],
]) {
  test(`${path} serves the dataset envelope`, async ({ request }) => {
    const res = await request.get(path);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('application/json');

    const body = await res.json();
    expect(body).toMatchObject({
      schema_version: 1,
      license: 'MIT',
      source: 'https://whatmodelscanirun.com',
      docs: 'https://whatmodelscanirun.com/data/',
    });
    expect(body.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Array.isArray(body[key])).toBe(true);
    expect(body[key].length).toBeGreaterThan(0);
    expect(body.count).toBe(body[key].length);
    expect(body[key][0]).toHaveProperty(firstField);
    expect(body[key][0].url).toMatch(/^https:\/\/whatmodelscanirun\.com\/(model|gpu)\//);
  });
}

test('the primer documents the dataset in #data and links both files', async ({ page }) => {
  await page.goto('/primer#data');
  const section = page.locator('#data');
  await expect(section.getByRole('heading', { level: 2, name: 'The data' })).toBeInViewport();
  await expect(section.locator('a.download')).toHaveCount(2);

  // The Dataset structured data moved here with the docs
  const graph = await page.locator('script[type="application/ld+json"]').evaluateAll((els) =>
    els.flatMap((el) => JSON.parse(el.textContent)['@graph'] ?? [])
  );
  const dataset = graph.find((n) => n['@type'] === 'Dataset');
  expect(dataset.url).toBe('https://whatmodelscanirun.com/primer#data');
  expect(dataset.distribution.map((d) => d.contentUrl)).toEqual([
    'https://whatmodelscanirun.com/data/models.json',
    'https://whatmodelscanirun.com/data/gpus.json',
  ]);

  // The field tables document exactly the published fields, in order
  const documented = (i) => section.locator('table').nth(i).locator('tbody td:first-child').allTextContents();
  const { models } = await (await page.request.get('/data/models.json')).json();
  const { gpus } = await (await page.request.get('/data/gpus.json')).json();
  expect(await documented(0)).toEqual(Object.keys(models[0]));
  expect(await documented(1)).toEqual(Object.keys(gpus[0]));
});

test('the footer links the dataset docs', async ({ page }) => {
  await page.goto('/');
  await page.locator('footer').getByRole('link', { name: 'Dataset' }).click();
  await expect(page).toHaveURL(/\/primer#data$/);
  await expect(page.locator('#data')).toBeInViewport();
});
