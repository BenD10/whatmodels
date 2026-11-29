import { test, expect } from './fixtures.js';

// The home page renders results client-side; GPU pages prerender them.
const RESULT_PAGES = ['/?gpu=rtx-4060', '/gpu/rtx-5060-ti-16gb'];
const GROUPS = ['fits', 'tight', 'noFit'];
const PREVIEW_COUNT = 3;

/** Model names listed in a group: the full list (its dialog when collapsed, else the preview). */
const groupNames = (page, key) =>
  page.evaluate((k) => {
    const list = document.querySelector(`dialog[aria-labelledby="dialog-title-${k}"] .dialog-list`)
      ?? document.querySelector(`#group-${k} > ul`);
    return list ? [...list.querySelectorAll(':scope > li .model-name')].map((a) => a.textContent.trim()) : [];
  }, key);

/** The count a legend entry shows, by its label ("run well", "don't fit"…); 0 when absent. */
async function legendCount(page, label) {
  const item = page.locator('.legend li', { hasText: label });
  return (await item.count()) ? Number(await item.locator('.legend-count').textContent()) : 0;
}
const LEGEND = { fits: 'run well', tight: 'tight fit', noFit: "don't fit" };

for (const path of RESULT_PAGES) {
  test.describe(path, () => {
    test.beforeEach(async ({ page }) => {
      await page.goto(path);
      await expect(page.locator('.overview')).toBeVisible();
    });

    test('summary legend matches the models each group lists', async ({ page }) => {
      for (const key of GROUPS) {
        // Doesn't fit's heading counts only the "almost fits" ones; its dialog lists them all
        expect(await legendCount(page, LEGEND[key]), `${key} legend vs group list`).toBe((await groupNames(page, key)).length);
      }
      for (const key of ['fits', 'tight']) {
        const group = page.locator(`#group-${key}`);
        const heading = (await group.count()) ? Number(await group.locator('.group-count').first().textContent()) : 0;
        expect(await legendCount(page, LEGEND[key]), `${key} legend vs heading`).toBe(heading);
      }
    });

    test('each model is listed once, and the counts are models throughout', async ({ page }) => {
      const names = [];
      for (const key of GROUPS) names.push(...(await groupNames(page, key)));
      expect(new Set(names).size, 'a model appears in more than one group').toBe(names.length);

      const legendTotal = (await page.locator('.legend .legend-count').allTextContents()).reduce((sum, n) => sum + Number(n), 0);
      const caption = await page.locator('.overview .caption').textContent();
      expect(caption).toContain(`${legendTotal} models`);
      expect(names.length).toBe(legendTotal);
    });

    test('groups preview the top models and offer the rest', async ({ page }) => {
      for (const key of ['fits', 'tight']) {
        const group = page.locator(`#group-${key}`);
        if (!(await group.count())) continue;
        const total = Number(await group.locator('.group-count').first().textContent());
        await expect(group.locator(':scope > ul > li')).toHaveCount(Math.min(total, PREVIEW_COUNT));
        const viewAll = group.locator('.view-all');
        if (total > PREVIEW_COUNT) await expect(viewAll).toHaveText(`View all ${total} →`);
        else await expect(viewAll).toHaveCount(0);
      }
    });

    test("doesn't fit shows the closest few as almost fitting, closest first, and the rest behind view all", async ({ page }) => {
      const group = page.locator('#group-noFit');
      await expect(group.locator('h3')).toContainText('Almost fits');
      const near = Number(await group.locator('.group-count').first().textContent());
      await expect(group.locator(':scope > ul > li')).toHaveCount(Math.min(near, PREVIEW_COUNT));
      const all = await legendCount(page, LEGEND.noFit);
      await expect(group.locator('.view-all')).toHaveText(`View all ${all} that don't fit →`);

      // Closest first: each model's smallest shortfall never decreases down the list
      const shortfalls = await page.evaluate(() =>
        [...document.querySelectorAll('dialog[aria-labelledby="dialog-title-noFit"] .dialog-list > li')]
          .filter((li) => li.querySelector('.model-name'))
          .map((li) => Math.min(...[...li.querySelectorAll('.variants .variant-need')].map((n) => Number(n.textContent.match(/([\d.]+) GB over/)?.[1] ?? 0))))
      );
      expect(shortfalls.length).toBe(all);
      for (let i = 1; i < shortfalls.length; i++) expect(shortfalls[i], `row ${i}`).toBeGreaterThanOrEqual(shortfalls[i - 1]);
    });

    test('legend links jump to their group', async ({ page }) => {
      await page.locator('.legend a', { hasText: 'run well' }).click();
      await expect(page).toHaveURL(/#group-fits$/);
      await expect(page.locator('#group-fits')).toBeInViewport();
    });

    test('"View all" dialog is centred, scrolls once, and closes three ways', async ({ page }) => {
      const open = async () => {
        await page.locator('#group-fits .view-all').click();
        const dialog = page.locator('.group-dialog[open]');
        await expect(dialog).toBeVisible();
        return dialog;
      };

      const dialog = await open();
      const total = Number(await page.locator('#group-fits .group-count').first().textContent());
      await expect(dialog.locator('.dialog-list > li')).toHaveCount(total);

      // Centred on the page and fully inside the viewport. The scrollbar gutter
      // stays reserved (scrollbar-gutter: stable), so compare with the body,
      // which spans the same width as the dialog's containing block
      const box = await dialog.boundingBox();
      const viewport = page.viewportSize();
      const body = await page.evaluate(() => { const r = document.body.getBoundingClientRect(); return { x: r.x, width: r.width }; });
      expect(Math.abs(box.x + box.width / 2 - (body.x + body.width / 2))).toBeLessThanOrEqual(1);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);

      // Only the list scrolls: not the dialog, and not the page behind it
      const scroll = await page.evaluate(() => {
        const d = document.querySelector('.group-dialog[open]');
        return {
          dialogScrolls: d.scrollHeight > d.clientHeight + 1,
          pageOverflow: getComputedStyle(document.documentElement).overflowY,
        };
      });
      expect(scroll.dialogScrolls).toBe(false);
      expect(scroll.pageOverflow).toBe('hidden');

      await dialog.getByRole('button', { name: 'Close' }).click();
      await expect(dialog).toBeHidden();
      expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY)).not.toBe('hidden');

      await open();
      await page.keyboard.press('Escape');
      await expect(page.locator('.group-dialog[open]')).toHaveCount(0);

      await open();
      await page.mouse.click(5, 5); // backdrop
      await expect(page.locator('.group-dialog[open]')).toHaveCount(0);
    });

    if (path.startsWith('/?')) {
      test('the email alert is one line after all the results', async ({ page }) => {
        const signup = page.locator('.notify');
        await expect(signup).toHaveCount(1);
        await expect(signup.locator('form')).toHaveCount(0);
        const after = await page.evaluate(() => {
          const last = document.querySelector('#group-noFit');
          return !!(last.compareDocumentPosition(document.querySelector('.notify')) & Node.DOCUMENT_POSITION_FOLLOWING);
        });
        expect(after).toBe(true);
      });
    } else {
      test('email signup sits between tight fit and doesn\'t fit', async ({ page }) => {
        const order = await page.evaluate(() => {
          const signup = document.querySelector('.results .notify');
          const before = document.querySelector('#group-tight') ?? document.querySelector('#group-fits');
          const after = document.querySelector('#group-noFit');
          const follows = (a, b) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
          return { afterTight: follows(before, signup), beforeNoFit: !after || follows(signup, after) };
        });
        expect(order).toEqual({ afterTight: true, beforeNoFit: true });
      });
    }
  });
}
