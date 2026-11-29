/**
 * Pages that moved in the merge-and-trim of 2026-11 (biz ADR 0006), and where
 * each old URL now sends people. GitHub Pages can't send redirects, so every
 * old URL is a prerendered stub (Redirect.svelte) with a canonical link and an
 * instant meta refresh to its target. Stubs are left out of the sitemap; their
 * targets are in it. Pure functions, shared by the stub routes and the tests.
 */

import { SITE_URL } from './pages.js';

/** The primer's sections that took in /data/ and /about. */
export const PRIMER_DATA_PATH = '/primer#data';
export const PRIMER_ABOUT_PATH = '/primer#about';

/**
 * Where a VRAM-tier page now sends people: the tool with that much memory
 * entered (the tool reads `?vram=`).
 * @param {number} size  GB
 * @returns {string}
 */
export function tierTarget(size) {
  return `/?vram=${size}`;
}

/**
 * The canonical URL a stub declares: its target, absolute, without the
 * #anchor (search engines ignore fragments in canonicals).
 * @param {string} to  Site path, e.g. "/primer#data" or "/?vram=16"
 * @returns {string}
 */
export function redirectCanonical(to) {
  return `${SITE_URL}${to.split('#')[0]}`;
}
