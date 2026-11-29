import { test, expect } from './fixtures.js';

test.describe('model page titles use searchers\' wording', () => {
  test('short names get the full wording', async ({ page }) => {
    await page.goto('/model/qwen3-8-27b');
    await expect(page).toHaveTitle('Qwen3.8 27B GPU and VRAM requirements: size and which GPUs run it | What Models?');
    await expect(page.locator('h1')).toHaveText('Qwen3.8 27B GPU and VRAM requirements: size and which GPUs run it');
  });

  test('long names fall back to a shorter pattern', async ({ page }) => {
    await page.goto('/model/nemotron-3-5-super-vl-120b-a12b');
    await expect(page).toHaveTitle('Nemotron 3.5 Super VL 120B A12B GPU and VRAM requirements | What Models?');
    await expect(page.locator('h1')).toHaveText('Nemotron 3.5 Super VL 120B A12B GPU and VRAM requirements');
  });
});

test.describe('home, index and primer snippets use searchers\' wording', () => {
  const desc = (page) => page.locator('meta[name="description"]');

  test('home leads with the question and carries counts from the data', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('What AI models can I run on my GPU? VRAM, context and speed | What Models?');
    await expect(desc(page)).toHaveAttribute('content', /^Pick from \d+ GPUs and Macs to see which of \d+ local LLMs run well or are a tight fit/);
  });

  test('index pages and the primer have their own headings', async ({ page }) => {
    for (const [path, h1] of [
      ['/models', /^Local LLM VRAM requirements: \d+ models compared$/],
      ['/gpus', /^Best local LLMs for your GPU: \d+ graphics cards and chips$/],
      ['/primer', /^How it works: running LLMs locally$/],
    ]) {
      await page.goto(path);
      await expect(page.locator('h1'), path).toHaveText(h1);
      await expect(page, path).toHaveTitle(/ \| What Models\?$/);
    }
  });

  test('a model page snippet gives sizes, the smallest GPU and max context', async ({ page }) => {
    await page.goto('/model/qwen3-5-27b');
    await expect(desc(page)).toHaveAttribute('content', /^Qwen3\.5 27B size: [\d.]+ GB at Q4_K_M, [\d.]+ GB at Q8_0\. Runs well from \d+ GB of VRAM \(\d+ of \d+ GPUs\)\. Up to \d+K context\./);
  });

  test('a GPU page snippet leads with the GPU and its count', async ({ page }) => {
    await page.goto('/gpu/rtx-4060');
    await expect(desc(page)).toHaveAttribute('content', /^RTX 4060 \(8 GB\): \d+ local LLMs run well/);
  });
});
