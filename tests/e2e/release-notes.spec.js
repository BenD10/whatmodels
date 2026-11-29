import { test, expect } from './fixtures.js';
import releases from '../../src/lib/data/releases.json' with { type: 'json' };

const latest = releases[0];
// A release that adds models and GPUs, so both lists can be checked
const withBoth = releases.find((r) => r.models_added.length > 0 && r.gpus_added.length > 0);

test('/models has the release notes: the latest release in full and every earlier one', async ({ page, consoleErrors }) => {
  await page.goto('/models');
  await expect(page.locator('h1')).toHaveCount(1);
  const notes = page.locator('#release-notes');
  await expect(notes.getByRole('heading', { level: 2, name: 'Release notes' })).toBeVisible();

  // The latest release: its anchor, title and every model it added
  const latestNotes = page.locator(`[id="${latest.date}"]`);
  await expect(latestNotes.getByRole('heading', { level: 3 })).toHaveText(latest.title);
  await expect(latestNotes.locator('a[href*="/model/"]')).toHaveCount(latest.models_added.length);
  await expect(latestNotes).toContainText(/Needs \d+ GB to run well/);

  // Earlier releases are collapsed, one entry each
  const past = notes.locator('details.past');
  await expect(past).not.toHaveAttribute('open', '');
  await expect(past.locator('summary')).toHaveText(`Earlier releases (${releases.length - 1})`);
  await expect(past.locator('ol > li')).toHaveCount(releases.length - 1);

  // Headings never skip a level
  const levels = await page.locator('main h1, main h2, main h3, main h4').evaluateAll((els) => els.map((el) => Number(el.tagName[1])));
  levels.forEach((level, i) => {
    if (i > 0) expect(level - levels[i - 1], `heading ${i}`).toBeLessThanOrEqual(1);
  });

  // The line at the top jumps to the latest notes
  await page.locator('.whats-new a').click();
  await expect(page).toHaveURL(new RegExp(`/models#${latest.date}$`));
  await expect(latestNotes).toBeInViewport();
  expect(consoleErrors).toEqual([]);
});

test('a link to an earlier release opens the list at it, with working links', async ({ page }) => {
  await page.goto(`/models#${withBoth.date}`);
  const entry = page.locator(`[id="${withBoth.date}"]`);
  await expect(entry).toBeVisible();
  await expect(entry).toBeInViewport();
  await expect(entry.getByRole('heading', { level: 3 })).toHaveText(withBoth.title);
  await expect(entry.locator('a[href*="/gpu/"]')).toHaveCount(withBoth.gpus_added.length);

  const name = withBoth.models_added[0];
  await entry.getByRole('link', { name, exact: true }).click();
  await expect(page).toHaveURL(/\/model\/[a-z0-9-]+$/);
  await expect(page.locator('h1')).toContainText(name);
});

test('every page advertises the feed', async ({ page }) => {
  await page.goto('/models');
  await expect(page.locator('link[rel="alternate"][type="application/rss+xml"]')).toHaveAttribute('href', 'https://whatmodelscanirun.com/new.xml');
});

test('/new.xml is valid RSS 2.0 with an item per release', async ({ page, request }) => {
  const res = await request.get('/new.xml');
  expect(res.status()).toBe(200);
  // Static hosts type the file by its extension (vite preview: text/xml,
  // GitHub Pages: application/xml), not by the endpoint's rss+xml header
  expect(res.headers()['content-type']).toMatch(/xml/);
  const xml = await res.text();

  await page.goto('/privacy');
  const feed = await page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const error = doc.querySelector('parsererror')?.textContent ?? null;
    const channel = doc.querySelector('rss > channel');
    const items = [...doc.querySelectorAll('channel > item')].map((item) => ({
      title: item.querySelector('title')?.textContent,
      link: item.querySelector('link')?.textContent,
      guid: item.querySelector('guid')?.textContent,
      pubDate: item.querySelector('pubDate')?.textContent,
      description: item.querySelector('description')?.textContent,
    }));
    return {
      error,
      version: doc.documentElement.getAttribute('version'),
      title: channel?.querySelector(':scope > title')?.textContent,
      link: channel?.querySelector(':scope > link')?.textContent,
      description: channel?.querySelector(':scope > description')?.textContent,
      items,
    };
  }, xml);

  expect(feed.error).toBeNull();
  expect(feed.version).toBe('2.0');
  expect(feed.title).toBe("What Models? What's new");
  expect(feed.link).toBe('https://whatmodelscanirun.com/models#release-notes');
  expect(feed.description).toBeTruthy();
  expect(feed.items.length).toBeGreaterThanOrEqual(3);
  expect(feed.items.length).toBe(releases.length);
  for (const item of feed.items) {
    expect(item.title).toBeTruthy();
    // Links go to the release's anchor on /models; the guid stays the old URL (a stub), so readers see no duplicates
    const date = item.link.match(/^https:\/\/whatmodelscanirun\.com\/models#(\d{4}-\d{2}-\d{2})$/)?.[1];
    expect(date, item.link).toBeTruthy();
    expect(item.guid).toBe(`https://whatmodelscanirun.com/new/${date}`);
    expect(item.pubDate).toMatch(/^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} 00:00:00 GMT$/);
    expect(item.description).toMatch(/^<p>/);
  }
});

test('every feed item link lands on its release notes', async ({ page, request }) => {
  const xml = await (await request.get('/new.xml')).text();
  const links = [...xml.matchAll(/<link>https:\/\/whatmodelscanirun\.com([^<]+)<\/link>/g)].map((m) => m[1]);
  expect(links.length).toBe(releases.length + 1);
  for (const path of links) {
    await page.goto(path);
    const id = decodeURIComponent(new URL(path, 'http://x').hash.slice(1));
    await expect(page.locator(`[id="${id}"]`), path).toBeVisible();
  }
});

test('the footer links to the release notes', async ({ page }) => {
  await page.goto('/');
  await page.locator('footer').getByRole('link', { name: 'release notes' }).click();
  await expect(page).toHaveURL(/\/models#release-notes$/);
  await expect(page.locator('#release-notes')).toBeInViewport();
});
