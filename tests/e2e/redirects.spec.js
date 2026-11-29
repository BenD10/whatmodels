import { test, expect } from './fixtures.js';
import releases from '../../src/lib/data/releases.json' with { type: 'json' };

// Pages folded into others (biz ADR 0006). GitHub Pages can't redirect, so
// each old URL is a stub: canonical to the target, instant meta refresh, and
// a visible link. Targets are spelled out here rather than imported, so the
// test pins the plan, not whatever the code says.
const SITE = 'https://whatmodelscanirun.com';
export const STUBS = [
  ...[8, 12, 16, 24, 32, 48, 64, 96, 128].map((size) => [`/vram/${size}gb`, `/?vram=${size}`]),
  ['/new/', '/models#release-notes'],
  ['/data/', '/primer#data'],
  ['/about', '/primer#about'],
  ...releases.map((r) => [`/new/${r.date}`, `/models#${r.date}`]),
];

/** The stub's head and body, parsed in the page (no navigation, so no refresh). */
async function readStub(page, request, path) {
  const res = await request.get(path);
  expect(res.status(), path).toBe(200);
  const html = await res.text();
  return page.evaluate((text) => {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    return {
      canonical: doc.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? null,
      canonicals: doc.querySelectorAll('link[rel="canonical"]').length,
      refresh: doc.querySelector('meta[http-equiv="refresh"]')?.getAttribute('content') ?? null,
      robots: doc.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null,
      links: [...doc.querySelectorAll('main a')].map((a) => a.getAttribute('href')),
      h1: doc.querySelectorAll('h1').length,
      // The site's own JS (app.html's third-party AdSense tag is on every page)
      scripts: [...doc.querySelectorAll('script[src], link[rel="modulepreload"]')].filter(
        (el) => !/^https?:/.test(el.getAttribute('src') ?? el.getAttribute('href'))
      ).length,
    };
  }, html);
}

for (const [path, target] of STUBS) {
  test(`${path} is a stub to ${target}`, async ({ page, request }) => {
    await page.goto('/privacy');
    const stub = await readStub(page, request, path);
    const resolve = (href) => {
      const u = new URL(href, `http://x${path}`);
      return u.pathname + u.search + u.hash;
    };

    expect(stub.canonicals).toBe(1);
    expect(stub.canonical).toBe(`${SITE}${target.split('#')[0]}`);
    expect(stub.robots).toBeNull();
    const [delay, url] = stub.refresh.split(/;\s*url=/);
    expect(delay).toBe('0');
    expect(resolve(url)).toBe(target);
    expect(stub.links.map(resolve)).toContain(target);
    expect(stub.h1).toBe(1);
    // A stub only redirects: none of the site's JS
    expect(stub.scripts).toBe(0);
  });
}

test('a stub sends the browser on to its target', async ({ page }) => {
  await page.goto('/vram/16gb');
  await page.waitForURL((url) => url.pathname === '/' && url.searchParams.get('vram') === '16');
  // The tool reads ?vram= and shows results for 16 GB
  await expect(page.locator('.overview')).toBeVisible();
});

test('the sitemap lists no stubs', async ({ request }) => {
  const xml = await (await request.get('/sitemap.xml')).text();
  for (const [path] of STUBS) expect(xml, path).not.toContain(`<loc>${SITE}${path}</loc>`);
});
