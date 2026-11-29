import { test, expect } from './fixtures.js';

// The home tool's answer: the top pick (with its run command), the folded
// hardware summary and filters on phones, hidden-by-filters, and model links
// that carry the hardware.

/** Properties of `event` captures queued on the PostHog stub (the real library is blocked in tests). */
const captures = (page, event) =>
  page.evaluate(
    (name) => [...(window.posthog ?? [])].filter((c) => c[0] === 'capture' && c[1] === name).map((c) => c[2]),
    event
  );

const SHARED = '/?gpu=rtx-5060-ti-16gb&ram=24';

test('a shared link shows the top pick in the first screen', async ({ page }, testInfo) => {
  await page.goto(SHARED);
  const pick = page.locator('.top-pick');
  await expect(pick).toBeVisible();
  const box = await pick.boundingBox();
  // The whole card, run command included, before any scrolling
  expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize().height);
  await expect(pick.locator('.name')).toHaveText('Qwen3.6 27B');
  await expect(pick).toContainText('MMLU-Pro 86.2');
  await expect(pick.locator('code')).toHaveText(/^ollama run hf\.co\/[^:]+:Q4_K_M$/);

  if (testInfo.project.name === 'mobile') {
    // Phones get one line instead of the form, until Change
    const summary = page.locator('.hw-summary');
    await expect(summary).toBeVisible();
    await expect(summary).toContainText('RTX 5060 Ti 16GB + 24 GB RAM');
    await expect(page.locator('#gpu-select')).toBeHidden();
    await summary.getByRole('button', { name: 'Change hardware' }).click();
    await expect(page.locator('#gpu-select')).toBeVisible();
    await expect(summary).toBeHidden();
  } else {
    // Wide screens keep the form: there is room for it and the answer
    await expect(page.locator('.hw-summary')).toBeHidden();
    await expect(page.locator('#gpu-select')).toBeVisible();
  }
});

test('picking a GPU brings the top pick into view', async ({ page }) => {
  await page.goto('/');
  const input = page.locator('#gpu-select');
  await input.click();
  await input.fill('4060');
  await page.locator('#gpu-select-listbox [role="option"]', { hasText: /^\s*GeForce RTX 4060 \(8 GB\)\s*$/ }).click();
  await expect(page.locator('.top-pick .name')).toHaveText('Qwen3.5 9B');
  await expect(page.locator('.top-pick')).toBeInViewport();
});

test('copying the top pick command from the tool', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/?gpu=rtx-4060');
  const pick = page.locator('.top-pick');
  await expect(pick).toContainText('Runs well with');
  await expect(pick).toContainText('tok/s');
  const copy = pick.getByRole('button', { name: /^Copy Ollama command for Qwen3\.5 9B Q4_K_M$/ });
  await copy.click();
  await expect(copy).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('ollama run hf.co/unsloth/Qwen3.5-9B-GGUF:Q4_K_M');
  await expect.poll(() => captures(page, 'run_command_copied')).toEqual([
    { model_id: 'qwen3.5-9b-q4', tool: 'ollama', page_type: 'home', placement: 'top_pick' },
  ]);
});

test('each result card has a Run disclosure with its commands', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/?gpu=rtx-4060');
  const card = page.locator('#group-fits > ul > li').first();
  const run = card.locator('details.row-run');
  await expect(run.locator('code').first()).toBeHidden();
  await run.locator('summary').click();
  const commands = run.locator('code');
  await expect(commands.first()).toBeVisible();
  for (const c of await commands.allTextContents()) expect(c).toMatch(/^(ollama run hf\.co\/|llama-server -hf )\S+:\S+$/);
  await run.getByRole('button', { name: /^Copy llama\.cpp command/ }).first().click();
  const [event] = await captures(page, 'run_command_copied');
  expect(event).toMatchObject({ tool: 'llama.cpp', page_type: 'home', placement: 'result_row' });
  expect(event.model_id).toMatch(/^[a-z0-9.-]+$/);
});

test('model links from the tool carry the hardware', async ({ page }) => {
  await page.goto('/?gpu=m4-max&mem=64');
  await expect(page.locator('.top-pick .name')).toHaveAttribute('href', /\/model\/[a-z0-9-]+\?gpu=m4-max&mem=64$/);
  await expect(page.locator('#group-fits .model-name').first()).toHaveAttribute('href', /\?gpu=m4-max&mem=64$/);

  await page.goto('/?vram=12');
  await expect(page.locator('.top-pick .name')).toHaveAttribute('href', /\?vram=12$/);
});

test('models a filter hides are listed, collapsed, under "Hidden by your filters"', async ({ page }) => {
  await page.goto('/?gpu=rtx-4090&feat=tool_use');
  const hidden = page.locator('#group-filteredOut');
  await expect(hidden).toBeVisible();
  await expect(hidden).not.toHaveAttribute('open', '');
  const count = Number(await hidden.locator('.group-count').textContent());
  expect(count).toBeGreaterThan(0);

  // The same count in the overview and the summary line, and none of them shown as a tight fit
  await expect(page.locator('.legend li', { hasText: 'hidden by filters' }).locator('.legend-count')).toHaveText(String(count));
  await page.locator('.summary a', { hasText: `${count} hidden by your filters` }).click();
  await expect(hidden).toHaveAttribute('open', '');
  const names = await hidden.locator('li .model-name').allTextContents();
  expect(names).toHaveLength(count);
  await expect(hidden.locator('li').first()).toContainText('no tool use');
  const tight = await page.locator('#group-tight .model-name').allTextContents();
  for (const n of names) expect(tight).not.toContain(n);
});

test('with VRAM entered by hand, speed is not offered or applied', async ({ page }, testInfo) => {
  await page.goto('/?vram=12&speed=100');
  if (testInfo.project.name === 'mobile') {
    await page.getByRole('button', { name: 'Change hardware' }).click();
    // The speed minimum can't apply, so it doesn't count as a filter
    await expect(page.locator('.filters-toggle')).toHaveText(/^Filters\s*▾$/);
    await page.locator('.filters-toggle').click();
  }
  await expect(page.locator('#speed-select')).toBeDisabled();
  await expect(page.locator('#speed-hint')).toHaveText('Pick your GPU to see speeds');
  await expect(page.locator('.results .summary')).not.toContainText('tok/s');
  await expect(page.locator('.top-pick')).toContainText('Pick your GPU to see speeds');
  await expect(page.locator('#group-filteredOut')).toHaveCount(0);
});

test.describe('on a phone', () => {
  test.skip(({ isMobile }) => !isMobile, 'phone layout');

  test('filters fold behind a "Filters (n)" button', async ({ page }) => {
    await page.goto('/');
    const toggle = page.locator('.filters-toggle');
    await expect(toggle).toHaveText(/^Filters\s*▾$/);
    await expect(page.locator('#context-select')).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await page.locator('#context-select').selectOption('32');
    await page.locator('#system-ram-select').selectOption('32');
    await expect(toggle).toHaveText(/^Filters \(2\)/);
    await toggle.click();
    await expect(page.locator('#context-select')).toBeHidden();
  });
});

test('the email line opens into the signup form with the same metadata', async ({ page }) => {
  await page.goto('/?gpu=rtx-4060');
  const notify = page.locator('.notify');
  await notify.getByRole('button', { name: /Get one email when a new model fits your GeForce RTX 4060/ }).click();
  const form = notify.locator('form');
  await expect(form).toHaveAttribute('action', 'https://buttondown.com/api/emails/embed-subscribe/whatmodels');
  await expect(form.getByPlaceholder('you@example.com')).toBeFocused();
  await form.getByPlaceholder('you@example.com').fill('test@example.com');
  const [request] = await Promise.all([
    page.context().waitForEvent('request', (r) => r.url().includes('/embed-subscribe/')),
    form.getByRole('button', { name: /Notify me/ }).click(),
  ]);
  const body = new URLSearchParams(request.postData());
  expect(body.get('metadata__vram_tier')).toBe('vram-8');
  expect(body.get('metadata__gpu')).toBe('rtx-4060');
  expect(await captures(page, 'notify_form_submitted')).toEqual([{ vram_tier: 'vram-8', page_type: 'home' }]);
});
