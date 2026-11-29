/**
 * Helpers for the static GPU and model landing pages: slugs, display
 * names, URLs and structured data. Pure functions, shared by the routes
 * and the sitemap.
 */

import { TIGHT_FIT_CONTEXT_K, bucketModels, calcVramForContext, contextLabel, gpuConfigs, gpusForModel, groupVariants, summarizeResults, topModelsByScore } from './calculations.js';

export const SITE_URL = 'https://whatmodelscanirun.com';
export const SITE_NAME = 'What Models?';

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
 * Every URL in the sitemap. Pages built from the data (including /models,
 * whose release notes come from releases.json, and /primer, whose dataset
 * section quotes the data's counts and date) carry DATA_UPDATED as their
 * lastmod; hand-written pages (privacy) have no reliable date, so they carry
 * none rather than a made-up one. Moved pages (redirects.js) are
 * stubs and are left out.
 * @param {Array} gpus  gpus.json
 * @param {Array} models  models.json
 * @param {string} [dataUpdated]
 * @returns {Array<{ path: string, priority: string, changefreq: string, lastmod: string|null }>}
 */
export function sitemapEntries(gpus, models, dataUpdated = DATA_UPDATED) {
  const data = (path, priority, changefreq) => ({ path, priority, changefreq, lastmod: dataUpdated });
  const fixed = (path, priority, changefreq) => ({ path, priority, changefreq, lastmod: null });
  return [
    data('/', '1.0', 'weekly'),
    data('/gpus', '0.8', 'weekly'),
    data('/models', '0.8', 'weekly'),
    // Its dataset section quotes the data's counts and date
    data('/primer', '0.8', 'monthly'),
    fixed('/privacy', '0.3', 'yearly'),
    ...gpus.map((g) => data(`/gpu/${g.id}`, '0.7', 'monthly')),
    ...modelPages(models).map((m) => data(`/model/${m.slug}`, '0.7', 'monthly')),
  ];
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

/**
 * The single GPU configuration with the most memory.
 * @param {Array} gpus
 * @returns {{ gpu: object, vram: number }|null}
 */
export function largestGpuMemory(gpus) {
  let best = null;
  for (const gpu of gpus) {
    for (const c of gpuConfigs(gpu)) {
      if (best == null || c.vram > best.vram) best = { gpu, vram: c.vram };
    }
  }
  return best;
}

/**
 * The context a model page quotes VRAM at: TIGHT_FIT_CONTEXT_K, or the model's
 * whole trained context if that is shorter (Gemma 2 stops at 8K).
 * @param {{ max_context_k: number }} model
 * @returns {number}
 */
export function quotedContextK(model) {
  return Math.min(TIGHT_FIT_CONTEXT_K, model.max_context_k);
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
 * Meta description for a model page, with the numbers people search for
 * ("<model> size", "<model> vram requirements", "minimum requirements"): the
 * file size of each quantization, the smallest GPU memory that runs it well
 * (or loads it at all), and its max context. Drops the call to action, then
 * extra quantizations, then the context, until it fits MAX_DESCRIPTION_CHARS.
 * @param {object} model  A modelPages() entry (variants smallest first)
 * @param {ReturnType<typeof modelPageFacts>} facts
 * @param {{ gpuCount: number }} counts  GPUs in the database
 * @returns {string}
 */
export function modelDescription(model, { runners, runnersWell, cheapest, smallestRunner }, { gpuCount }) {
  const sizes = (variants) => `${model.name} size: ${variants.map((v) => `${sizeLabel(v.weight_gb)} GB at ${v.quantization}`).join(', ')}.`;
  let fit;
  let cta = ' See tokens/sec on each GPU.';
  if (cheapest) {
    fit = ` Runs well from ${cheapest.config.vram} GB of VRAM (${runnersWell.length} of ${gpuCount} GPUs).`;
  } else if (smallestRunner) {
    fit = ` Runs from ${smallestRunner.config.vram} GB of VRAM as a tight fit (${runners.length} of ${gpuCount} GPUs).`;
  } else {
    const smallest = model.variants[0];
    fit = ` Needs ${calcVramForContext(smallest, quotedContextK(model)).toFixed(1)} GB of VRAM, more than any single GPU.`;
    cta = ' See multi-GPU and offload options.';
  }
  const ctx = ` Up to ${contextLabel(model.max_context_k)} context.`;
  const all = sizes(model.variants);
  const two = sizes(model.variants.slice(0, 2));
  const one = sizes(model.variants.slice(0, 1));
  return firstThatFits([all + fit + ctx + cta, all + fit + ctx, two + fit + ctx, two + fit, one + fit]);
}

/**
 * The numbers a model page leads with: which GPUs can load it, which run it
 * well, and the smallest memory for each. Shared by the page and its preview
 * image, so the two never disagree.
 * @param {object} model  A modelPages() entry
 * @param {Array} gpus  gpus.json
 * @returns {{ runners: Array, runnersWell: Array, cheapest: object|null, smallestRunner: object|null }}
 *   gpusForModel() entries; cheapest is the smallest-memory GPU that runs it
 *   well, smallestRunner the smallest-memory one that can load it at all
 */
export function modelPageFacts(model, gpus) {
  const runners = gpusForModel(model.variants, gpus);
  const runnersWell = runners.filter((r) => r.status === 'fits');
  const smallest = (list) => list.reduce((best, r) => (best == null || r.config.vram < best.config.vram ? r : best), null);
  return { runners, runnersWell, cheapest: smallest(runnersWell), smallestRunner: smallest(runners) };
}

/**
 * The numbers a GPU page leads with, for the configuration it is prerendered
 * with (the largest memory option of a unified-memory chip). Shared by the
 * meta description and the preview image.
 * @param {object} gpu
 * @param {Array} models  models.json
 * @returns {{ config: object, multiConfig: boolean, runsWell: number, tight: number, topNames: string[] }}
 *   runsWell and tight count models, not variants; topNames are the two best
 *   by MMLU-Pro among those that run well
 */
export function gpuPageFacts(gpu, models) {
  const configs = gpuConfigs(gpu);
  const config = configs.at(-1);
  const results = bucketModels(models, config.vram, config.bandwidth, null, null);
  const { counts } = summarizeResults(results);
  return {
    config,
    multiConfig: configs.length > 1,
    runsWell: counts.fits,
    tight: counts.tight,
    topNames: topModelsByScore(results.fits, 'mmlu_score', 2).map((m) => m.name),
  };
}

/**
 * Meta description for a GPU page: "<GPU> (<memory>): <N> local LLMs run
 * well, <M> more are a tight fit. Best: <top 2>." Same facts and wording as
 * the preview image's alt text (gpuCard in og.js). Drops the call to action,
 * then the tight-fit count, then the second pick, to fit MAX_DESCRIPTION_CHARS.
 * @param {object} gpu
 * @param {ReturnType<typeof gpuPageFacts>} facts
 * @returns {string}
 */
export function gpuDescription(gpu, { config, multiConfig, runsWell, tight, topNames }) {
  const lead = `${gpuShortName(gpu)} (${gpuVramLabel(gpu)}): ${runsWell} local ${runsWell === 1 ? 'LLM runs' : 'LLMs run'} well${multiConfig ? ` with ${config.vram} GB` : ''}`;
  const tightNote = tight > 0 ? `, ${tight} more ${tight === 1 ? 'is a' : 'are a'} tight fit` : '';
  const best = (names) => (names.length > 0 ? ` Best: ${names.join(' and ')}.` : '');
  const cta = ' Max context and tokens/sec for each, free.';
  return firstThatFits([
    `${lead}${tightNote}.${best(topNames)}${cta}`,
    `${lead}${tightNote}.${best(topNames)}`,
    `${lead}.${best(topNames)}`,
    `${lead}.${best(topNames.slice(0, 1))}`,
    `${lead}.`,
  ]);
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

/**
 * Group models.json variants into one entry per model page, sorted by name.
 * @param {Array} models  Raw model objects
 * @returns {Array} groupVariants() groups with an added `slug`
 */
export function modelPages(models) {
  return groupVariants(models)
    .map((g) => ({ ...g, slug: modelSlug(g.name), max_context_k: Math.max(...g.variants.map((v) => v.max_context_k)) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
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

/**
 * ItemList structured data for the models that run well on a landing page:
 * one ListItem per model (quantization variants collapsed), in the order
 * given, capped at `limit`.
 * @param {string} name  The list's name
 * @param {Array} fits  bucketModels().fits, already in the page's order
 * @param {number} [limit]
 * @returns {object|null} null when nothing runs well, so the page omits the list
 */
export function modelItemListLd(name, fits, limit = ITEM_LIST_LIMIT) {
  const groups = groupVariants(fits).slice(0, limit);
  if (groups.length === 0) return null;
  return {
    '@type': 'ItemList',
    name,
    itemListElement: groups.map((g, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: g.name,
      url: `${SITE_URL}/model/${modelSlug(g.name)}`,
    })),
  };
}
