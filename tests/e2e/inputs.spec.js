import { test, expect } from './fixtures.js';

// The home form's inputs: VRAM chips, the system RAM select, the GPU count
// behind "+ I have more than one", and the "What will you use it for?" chips
// (use=), with old sort= / feat= links still resolving as before.

/** On phones the filters (context, speed, features, RAM) fold behind a button. */
async function openFilters(page) {
  const toggle = page.locator('.filters-toggle');
  if (await toggle.isVisible()) await toggle.click();
}

/** A shared link folds the form on phones: open it. */
async function unfold(page, isMobile) {
  if (isMobile) await page.getByRole('button', { name: 'Change hardware' }).click();
}

const chip = (page, name) => page.getByRole('button', { name, exact: true });

test.describe('VRAM chips', () => {
  test('a chip sets the VRAM like typing it did, and a GPU from the list wins', async ({ page }) => {
    await page.goto('/');
    const c16 = chip(page, '16 GB VRAM');
    await expect(c16).toHaveAttribute('aria-pressed', 'false');
    await c16.click();
    await expect(c16).toHaveAttribute('aria-pressed', 'true');
    await expect(page).toHaveURL(/[?&]vram=16\b/);
    await expect(page.locator('.results .summary')).toContainText('16 GB');
    await expect(page.locator('.top-pick')).toBeVisible();

    // Picking a GPU clears the chip and the vram= param
    const input = page.locator('#gpu-select');
    await input.click();
    await input.fill('4060');
    await page.locator('#gpu-select-listbox [role="option"]', { hasText: /^\s*GeForce RTX 4060 \(8 GB\)\s*$/ }).click();
    await expect(page).toHaveURL(/[?&]gpu=rtx-4060\b/);
    await expect(page).not.toHaveURL(/vram=/);
    await expect(c16).toHaveAttribute('aria-pressed', 'false');
  });

  test('"Other" opens a box for any value', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#vram-manual')).toHaveCount(0);
    await chip(page, 'Other VRAM amount').click();
    const box = page.locator('#vram-manual');
    await expect(box).toBeFocused();
    await box.fill('20');
    await expect(page).toHaveURL(/[?&]vram=20\b/);
    await expect(page.locator('.results .summary')).toContainText('20 GB');
  });

  test('a vram= link presses its chip, or opens Other with the value', async ({ page, isMobile }) => {
    await page.goto('/?vram=24');
    await unfold(page, isMobile);
    await expect(chip(page, '24 GB VRAM')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#vram-manual')).toHaveCount(0);

    await page.goto('/?vram=20');
    await unfold(page, isMobile);
    await expect(chip(page, 'Other VRAM amount')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#vram-manual')).toHaveValue('20');
  });
});

test.describe('system RAM', () => {
  test('a size from the select, or Other for any value', async ({ page }) => {
    await page.goto('/');
    await chip(page, '8 GB VRAM').click();
    await openFilters(page);
    const select = page.locator('#system-ram-select');
    await expect(select).toHaveValue('');
    await select.selectOption('64');
    await expect(page).toHaveURL(/[?&]ram=64\b/);
    await expect(page.locator('.results .summary')).toContainText('64 GB system RAM');

    await select.selectOption('other');
    const box = page.locator('#system-ram');
    await expect(box).toBeFocused();
    await box.fill('48');
    await expect(page).toHaveURL(/[?&]ram=48\b/);

    await select.selectOption('');
    await expect(page).not.toHaveURL(/[?&]ram=/);
    await expect(page.locator('.results .summary')).not.toContainText('system RAM');
  });

  test('a ram= link selects its size, or Other with the value', async ({ page, isMobile }) => {
    await page.goto('/?vram=8&ram=32');
    await unfold(page, isMobile);
    await openFilters(page);
    await expect(page.locator('#system-ram-select')).toHaveValue('32');
    await page.goto('/?vram=8&ram=24');
    await unfold(page, isMobile);
    await openFilters(page);
    await expect(page.locator('#system-ram-select')).toHaveValue('other');
    await expect(page.locator('#system-ram')).toHaveValue('24');
  });
});

test.describe('GPU count', () => {
  test('stays behind "+ I have more than one" until asked for', async ({ page }) => {
    await page.goto('/');
    await chip(page, '24 GB VRAM').click();
    await expect(page.locator('#gpu-quantity')).toHaveCount(0);
    await page.getByRole('button', { name: '+ I have more than one' }).click();
    const qty = page.locator('#gpu-quantity');
    await expect(page.getByLabel('Number of GPUs')).toBeVisible();
    await expect(qty).toHaveValue('1');
    await qty.selectOption('2');
    await expect(page).toHaveURL(/[?&]qty=2\b/);
    await expect(page.locator('.results .summary')).toContainText('48 GB');
  });

  test('opens expanded when the link has more than one', async ({ page, isMobile }) => {
    await page.goto('/?gpu=rtx-3090&qty=2');
    await unfold(page, isMobile);
    await expect(page.locator('#gpu-quantity')).toHaveValue('2');
    await expect(page.getByRole('button', { name: '+ I have more than one' })).toHaveCount(0);
  });

  test('only ×1 to ×8 are offered', async ({ page }) => {
    await page.goto('/?gpu=rtx-3090&qty=2');
    const options = await page.locator('#gpu-quantity option').allTextContents();
    expect(options).toEqual(['×1', '×2', '×3', '×4', '×5', '×6', '×7', '×8']);
  });
});

test.describe('what will you use it for?', () => {
  test('General is pressed by default and leaves the URL alone', async ({ page }) => {
    await page.goto('/?gpu=rtx-4090');
    await expect(chip(page, 'General')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.results .summary')).not.toContainText('context');
    await expect(page.locator('#sort-select')).toHaveValue('mmlu');
  });

  test('Coding ranks by SWE-bench, asks for 128K and says so', async ({ page, isMobile }) => {
    await page.goto('/?gpu=rtx-4090');
    const generalPick = await page.locator('.top-pick .name').textContent();
    await chip(page, 'Coding').click();
    await expect(chip(page, 'Coding')).toHaveAttribute('aria-pressed', 'true');
    await expect(chip(page, 'General')).toHaveAttribute('aria-pressed', 'false');
    await expect(page).toHaveURL(/[?&]use=coding\b/);
    await expect(page.locator('.results .summary')).toContainText('with at least 128K context');
    // No space before the ";" that leads into "N hidden by your filters"
    await expect(page.locator('.results > p.summary')).not.toContainText(/\s;/);
    await expect(page.locator('.results > p.summary')).toContainText('context; ');
    await expect(page.locator('#sort-select')).toHaveValue('swe-bench');
    await expect(page.locator('.top-pick')).toContainText('SWE-bench Verified');
    expect(await page.locator('.top-pick .name').textContent()).not.toBe(generalPick);

    // The context filter says why it reads "Any"
    await unfold(page, isMobile);
    await openFilters(page);
    await expect(page.locator('#context-hint')).toHaveText('Coding asks for at least 128K');

    // Back to General: nothing implied any more
    await chip(page, 'General').click();
    await expect(page).not.toHaveURL(/use=/);
    await expect(page.locator('.results .summary')).not.toContainText('context');
    await expect(page.locator('.top-pick .name')).toHaveText(generalPick);
  });

  test('a use=coding link opens on Coding', async ({ page }) => {
    await page.goto('/?gpu=rtx-4090&use=coding');
    await expect(chip(page, 'Coding')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.results .summary')).toContainText('with at least 128K context');
    await expect(page.locator('.top-pick')).toContainText('SWE-bench Verified');
  });

  test('Images asks for vision, Agents for tool use and 128K', async ({ page }) => {
    await page.goto('/?gpu=rtx-4090');
    await chip(page, 'Images').click();
    await expect(page).toHaveURL(/[?&]use=images\b/);
    await expect(page.locator('.results .summary')).toContainText('with Vision');
    await expect(page.locator('.top-pick')).toContainText('MMLU');

    await chip(page, 'Agents').click();
    await expect(page).toHaveURL(/[?&]use=agents\b/);
    await expect(page.locator('.results .summary')).toContainText('with at least 128K context');
    await expect(page.locator('.results .summary')).toContainText('with Tool use');
    await expect(page.locator('#sort-select')).toHaveValue('swe-bench');
  });

  test('an explicit filter adds to the chip: higher context wins, features add up', async ({ page }) => {
    await page.goto('/?gpu=rtx-4090&use=coding&ctx=200');
    await expect(page.locator('.results .summary')).toContainText('with at least 200K context');
    await page.goto('/?gpu=rtx-4090&use=coding&ctx=64');
    await expect(page.locator('.results .summary')).toContainText('with at least 128K context');
    await page.goto('/?gpu=rtx-4090&use=images&feat=tool_use');
    await expect(page.locator('.results .summary')).toContainText('with Vision + Tool use');
  });

  test('"Ranked by" overrides the chip until another chip is picked', async ({ page }) => {
    await page.goto('/?gpu=rtx-4090&use=coding');
    await page.locator('#sort-select').selectOption('mmlu');
    await expect(page).toHaveURL(/[?&]sort=mmlu\b/);
    await expect(page.locator('.top-pick')).toContainText('MMLU');
    await chip(page, 'Agents').click();
    await expect(page).not.toHaveURL(/sort=/);
    await expect(page.locator('#sort-select')).toHaveValue('swe-bench');
  });

  test('chips are buttons reachable from the keyboard', async ({ page }) => {
    await page.goto('/?gpu=rtx-4090');
    await chip(page, 'General').focus();
    await page.keyboard.press('Tab');
    await expect(chip(page, 'Coding')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(chip(page, 'Coding')).toHaveAttribute('aria-pressed', 'true');
  });
});

test.describe('old links', () => {
  test('sort=swe-bench without use= still ranks by SWE-bench, with no context minimum', async ({ page }) => {
    await page.goto('/?gpu=rtx-4090&sort=swe-bench');
    await expect(chip(page, 'General')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#sort-select')).toHaveValue('swe-bench');
    await expect(page.locator('.top-pick')).toContainText('SWE-bench Verified');
    await expect(page.locator('.results .summary')).not.toContainText('context');
  });

  test('the legacy agentic=1 still ranks by SWE-bench', async ({ page }) => {
    await page.goto('/?gpu=rtx-4090&agentic=1');
    await expect(page.locator('#sort-select')).toHaveValue('swe-bench');
  });

  test('feat= still filters by its features', async ({ page, isMobile }) => {
    await page.goto('/?gpu=rtx-4090&feat=vision');
    await expect(chip(page, 'General')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.results .summary')).toContainText('with Vision');
    await unfold(page, isMobile);
    if (isMobile) await expect(page.locator('.filters-toggle')).toHaveText(/^Filters \(1\)/);
  });
});
