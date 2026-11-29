/**
 * Page titles and meta descriptions in searchers' words. Search Console shows
 * the site found for "what model can i run on my gpu", "what ai model can i
 * run", "<model> gpu requirements", "<model> vram" and "<model> size", so the
 * wording leads with those and keeps the brand at the end. Kept out of
 * pages.js so title wording can change on its own.
 */

import { SITE_NAME, firstThatFits } from './pages.js';

export { MAX_DESCRIPTION_CHARS } from './pages.js';

/** Longest heading before the site suffix, so search results don't truncate it. */
export const MAX_TITLE_CHARS = 65;

/**
 * Document <title>: the heading, then the site name. Search results may cut
 * the suffix off, but they show the site name on its own line anyway.
 * @param {string} heading
 * @returns {string}
 */
export function withSiteName(heading) {
  return `${heading} | ${SITE_NAME}`;
}

/** Heading of the home page's title: the question searchers type. */
export const HOME_HEADING = 'What AI models can I run on my GPU? VRAM, context and speed';

/** Home page <title>. */
export function homeTitle() {
  return withSiteName(HOME_HEADING);
}

/**
 * Home page meta description, with counts from the data.
 * @param {{ modelCount: number, gpuCount: number }} counts
 *   modelCount: model pages (one per model, not per quantization); gpuCount: gpus.json entries
 * @returns {string}
 */
export function homeDescription({ modelCount, gpuCount }) {
  const lead = `Pick from ${gpuCount} GPUs and Macs to see which of ${modelCount} local LLMs run well or are a tight fit, with context and tokens/sec.`;
  return firstThatFits([`${lead} Free, updated every two weeks.`, `${lead} Free.`, lead]);
}

/**
 * Heading (h1, og:title) of /models.
 * @param {number} modelCount
 * @returns {string}
 */
export function modelsIndexHeading(modelCount) {
  return `Local LLM VRAM requirements: ${modelCount} models compared`;
}

/**
 * Meta description of /models.
 * @param {number} modelCount
 * @returns {string}
 */
export function modelsIndexDescription(modelCount) {
  return `How much VRAM each of ${modelCount} local LLMs needs: file size at Q4_K_M and Q8_0, max context, and which GPUs run it well. Free, updated every two weeks.`;
}

/**
 * Heading (h1, og:title) of /gpus.
 * @param {number} gpuCount
 * @returns {string}
 */
export function gpusIndexHeading(gpuCount) {
  return `Best local LLMs for your GPU: ${gpuCount} graphics cards and chips`;
}

/**
 * Meta description of /gpus.
 * @param {number} gpuCount
 * @returns {string}
 */
export function gpusIndexDescription(gpuCount) {
  return `Find your NVIDIA, AMD or Intel card or Apple chip among ${gpuCount} and see which local LLMs run well on it, with max context and tokens/sec. Free, no sign-up.`;
}

/** Nav label of /primer, which took in the dataset docs and the About page. */
export const PRIMER_NAV_LABEL = 'How it works';

/** Heading (h1, og:title) of /primer. */
export const PRIMER_HEADING = 'How it works: running LLMs locally, VRAM, quantization and speed';

/** Meta description of /primer. */
export const PRIMER_DESCRIPTION =
  'How much VRAM an LLM needs, what Q4_K_M means, why bandwidth sets speed, how our estimates are made, the open dataset, and who runs the site.';

/**
 * Heading for a model page: the longest wording that fits in MAX_TITLE_CHARS,
 * falling back to shorter patterns for long model names. Says both "GPU" and
 * "VRAM requirements" (the two most searched shapes), and "size" when it fits.
 * @param {string} name  Model display name, e.g. "Qwen3.8 27B"
 * @returns {string}
 */
export function modelPageHeading(name) {
  const patterns = [
    `${name} GPU and VRAM requirements: size and which GPUs run it`,
    `${name} GPU and VRAM requirements: size, GPUs that run it`,
    `${name} GPU and VRAM requirements and size`,
    `${name} GPU and VRAM requirements`,
  ];
  return patterns.find((p) => p.length <= MAX_TITLE_CHARS) ?? `${name} VRAM requirements`;
}

/**
 * Document <title> for a model page: the heading plus the site name.
 * @param {string} name
 * @returns {string}
 */
export function modelPageTitle(name) {
  return withSiteName(modelPageHeading(name));
}
