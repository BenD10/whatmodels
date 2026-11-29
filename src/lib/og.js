/**
 * Open Graph preview images: where each page's image lives and its URL, for
 * the tags OgImage.svelte puts on every page. What's drawn on each card, and
 * the drawing itself, run only at build time: $lib/server/og/.
 */

import { SITE_URL } from './site.js';

export const OG_WIDTH = 1200;
export const OG_HEIGHT = 630;

/**
 * The deploy's base path as an absolute path: '' on the custom domain,
 * "/whatmodels" on a project Pages URL. Injected by vite.config.js from
 * svelte.config.js; `base` from $app/paths can't be used for absolute URLs
 * because it is relative ("..") while prerendering.
 */
export const DEPLOY_BASE = typeof __BASE_PATH__ === 'string' ? __BASE_PATH__ : '';

/** Path of the image for the pages that share one (home, indexes, primer, privacy). */
export const SITE_OG_PATH = '/og/site.png';

/** og:image:alt for the shared image. Fixed text, so pages using it needn't load the data. */
export const SITE_OG_ALT = 'What Models? Check which local AI models your GPU can run, with VRAM, context and speed.';

/** Path of a GPU page's image: "/og/gpu/rtx-4090.png". */
export function gpuOgPath(gpu) {
  return `/og/gpu/${gpu.id}.png`;
}

/** Path of a model page's image: "/og/model/qwen3-5-27b.png". */
export function modelOgPath(model) {
  return `/og/model/${model.slug}.png`;
}

/**
 * Absolute URL of an image, as crawlers need it: the site origin, then the
 * deploy's base path (empty on the custom domain), then the image path.
 * @param {string} path  e.g. "/og/site.png"
 * @param {string} [basePath]  DEPLOY_BASE (not `base` from $app/paths, which is relative while prerendering)
 * @returns {string}
 */
export function ogImageUrl(path, basePath = '') {
  return `${SITE_URL}${basePath}${path}`;
}
