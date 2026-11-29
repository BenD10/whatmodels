/**
 * Site-wide names, URLs and small formatting helpers that any page may ship to
 * the browser: the site's name and address, paths, slugs, GPU names, the `mem`
 * URL param and JSON-LD wrappers.
 *
 * This module must not import calculations.js (or anything that does): the
 * root layout and every page import it, so the fit maths would ship on every
 * page. site.test.js enforces that. Anything built from the fit maths (page
 * facts, descriptions, the sitemap) lives in pages.js, which runs at prerender.
 */

export const SITE_URL = 'https://whatmodelscanirun.com';

export const SITE_NAME = 'What Models?';

/** The site's public source repo; issues are where corrections go. */
export const SITE_REPO = 'https://github.com/BenD10/whatmodels';

/** Already public on /privacy. The maintainer is named only by their GitHub handle. */
export const CONTACT_EMAIL = 'hello@whatmodelscanirun.com';

/**
 * Date of the last data release (gpus.json / models.json), as YYYY-MM-DD.
 * Bump it in the same PR as every data update: it drives the footer's
 * "Data last updated" month and the sitemap's <lastmod> for every page
 * whose content comes from the data.
 */
export const DATA_UPDATED = '2026-11-28';

/**
 * "November 2026" for a YYYY-MM-DD date.
 * @param {string} isoDate
 * @returns {string}
 */
export function monthYearLabel(isoDate) {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * The release notes: a section of /models, one #<date> anchor per data
 * release. They replaced the "What's new" pages (/new/ and /new/<date>),
 * whose URLs are now stubs to these anchors.
 */
export const RELEASE_NOTES_PATH = '/models#release-notes';

/** The old "What's new" index, now a stub to RELEASE_NOTES_PATH. */
export const NEW_PATH = '/new/';

/** The "What's new" RSS feed, kept at its URL for subscribers. */
export const FEED_PATH = '/new.xml';

/** Where one data release's notes are: "2026-11-13" → "/models#2026-11-13". */
export function releasePath(date) {
  return `/models#${date}`;
}

/**
 * The release's old page, now a stub to releasePath(): "2026-11-13" →
 * "/new/2026-11-13". The feed keeps it as each item's guid, so readers don't
 * see every release again as new.
 */
export function legacyReleasePath(date) {
  return `/new/${date}`;
}

/**
 * VRAM sizes (GB) that had a landing page at /vram/<size>gb. The pages were
 * folded into the tool; each URL is now a stub to /?vram=<size> (redirects.js).
 */
export const VRAM_TIERS = [8, 12, 16, 24, 32, 48, 64, 96, 128];

/** URL slug for a VRAM tier: 16 → "16gb", matching how the size is searched. */
export function tierSlug(size) {
  return `${size}gb`;
}

/** Path of a VRAM tier page: 16 → "/vram/16gb". */
export function tierPath(size) {
  return `/vram/${tierSlug(size)}`;
}

/**
 * Parse a tier slug back to its size. Only listed tiers parse, and only in
 * their canonical spelling ("16gb", not "16", "16GB" or "016gb").
 * @param {string} slug
 * @returns {number|null}
 */
export function parseTierSlug(slug) {
  const size = VRAM_TIERS.find((t) => tierSlug(t) === slug);
  return size ?? null;
}

/** Longest meta description before search results truncate it. */
export const MAX_DESCRIPTION_CHARS = 155;

/**
 * The first candidate that fits in `max` characters, else the last (shortest) one.
 * @param {string[]} candidates  Longest wording first
 * @param {number} [max]
 * @returns {string}
 */
export function firstThatFits(candidates, max = MAX_DESCRIPTION_CHARS) {
  return candidates.find((c) => c.length <= max) ?? candidates.at(-1);
}

/** A file size for a snippet: one decimal under 100 GB, whole GB above ("900 GB", not "900.0 GB"). */
export function sizeLabel(gb) {
  return gb >= 100 ? gb.toFixed(0) : gb.toFixed(1);
}

/**
 * Turn a display name into a URL slug: "Qwen3.5 27B" → "qwen3-5-27b".
 * @param {string} name
 * @returns {string}
 */
export function slugify(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

/** Slug for a model page, derived from the shared variant name. */
export function modelSlug(name) {
  return slugify(name);
}

/** Shorter GPU name as people search for it: "GeForce RTX 4060" → "RTX 4060". */
export function gpuShortName(gpu) {
  return gpu.name.replace(/^GeForce /, '');
}

/**
 * "a" or "an" for a GPU name. Acronyms and model codes (RTX, AMD, M3, L40S)
 * are read letter by letter; ordinary words (Radeon, Arc) by their first letter.
 * @param {string} name
 * @returns {'a'|'an'}
 */
export function indefiniteArticle(name) {
  const word = name.split(/\s+/)[0];
  const first = word[0]?.toUpperCase() ?? '';
  const isAcronym = word === word.toUpperCase();
  const vowelSound = isAcronym ? 'AEFHILMNORSX' : 'AEIOU';
  return vowelSound.includes(first) ? 'an' : 'a';
}

/**
 * VRAM label for a GPU: "8 GB", or "36–128 GB" for multi-config chips.
 * @param {object} gpu
 * @returns {string}
 */
export function gpuVramLabel(gpu) {
  if (!gpu.vram_options) return `${gpu.vram_gb} GB`;
  const sizes = gpu.vram_options.map((o) => o.vram_gb);
  const min = Math.min(...sizes);
  const max = Math.max(...sizes);
  return min === max ? `${min} GB` : `${min}–${max} GB`;
}

/**
 * Resolve a `mem` URL param to an index into gpu.vram_options. The param
 * is the memory size in GB (`mem=128`); older links used the option index
 * (`mem=1`), which is still accepted when no size matches. The two can't
 * collide: every option is larger than any GPU's option count (pinned in
 * data.test.js).
 * @param {object} gpu
 * @param {string|null} raw  The raw `mem` param
 * @returns {number|null} Option index, or null if the param is invalid
 */
export function memOptionIndex(gpu, raw) {
  const options = gpu?.vram_options;
  if (!options || raw == null || raw === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  const byGb = options.findIndex((o) => o.vram_gb === n);
  if (byGb !== -1) return byGb;
  return Number.isInteger(n) && n >= 0 && n < options.length ? n : null;
}

/**
 * The `mem` URL param for a memory option: its size in GB.
 * @param {object} gpu
 * @param {number|string|null} memIdx  Index into gpu.vram_options, or null/''
 * @returns {number|null}
 */
export function memParam(gpu, memIdx) {
  if (memIdx == null || memIdx === '') return null;
  return gpu?.vram_options?.[Number(memIdx)]?.vram_gb ?? null;
}

/**
 * Query string that opens the main tool with this GPU (and memory option) selected.
 * @param {object} gpu
 * @param {number|null} memIdx  Index into gpu.vram_options, or null
 * @returns {string}
 */
export function toolQuery(gpu, memIdx = null) {
  const params = new URLSearchParams({ gpu: gpu.id });
  const mem = memParam(gpu, memIdx);
  if (mem != null) params.set('mem', String(mem));
  return `?${params}`;
}

/**
 * Serialise JSON-LD into a <script> tag for {@html}, escaping `<` so data
 * can never close the tag early.
 * @param {object} data
 * @returns {string}
 */
export function jsonLdScript(data) {
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

/**
 * BreadcrumbList structured data for a page under an index page.
 * @param {Array<{ name: string, path: string }>} crumbs  From the root down
 * @returns {object}
 */
export function breadcrumbLd(crumbs) {
  return {
    '@type': 'BreadcrumbList',
    itemListElement: crumbs.map((c, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: c.name,
      item: `${SITE_URL}${c.path}`,
    })),
  };
}

/** Most models a landing page's ItemList names: a summary, not the full table. */
export const ITEM_LIST_LIMIT = 10;
