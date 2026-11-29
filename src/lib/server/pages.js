/**
 * What the GPU and model landing pages say, built from the fit maths: the
 * facts they lead with, their meta descriptions, the sitemap and the ItemList
 * structured data. Pure functions, run at prerender (server loads, OG images,
 * the sitemap) and by the landing pages themselves, which ship calculations.js
 * anyway. Names, URLs and other helpers every page needs are in site.js.
 */

import { TIGHT_FIT_CONTEXT_K, bucketModels, calcVramForContext, gpuConfigs, gpusForModel, groupVariants, summarizeResults, topModelsByScore } from '../calculations.js';

import { contextLabel } from '../format.js';
import { DATA_UPDATED, ITEM_LIST_LIMIT, SITE_URL, firstThatFits, gpuShortName, gpuVramLabel, modelSlug, sizeLabel } from '../site.js';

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
 * Group models.json variants into one entry per model page, sorted by name.
 * @param {Array} models  Raw model objects
 * @returns {Array} groupVariants() groups with an added `slug`
 */
export function modelPages(models) {
  return groupVariants(models)
    .map((g) => ({ ...g, slug: modelSlug(g.name), max_context_k: Math.max(...g.variants.map((v) => v.max_context_k)) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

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
