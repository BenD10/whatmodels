/**
 * What each prerendered landing page receives from its +page.server.js load:
 * the rows and computed facts it renders, not all of models.json and
 * gpus.json. Server loads run only at build time and their output is inlined
 * in the page's HTML, so the datasets stay out of the client JS of these
 * pages. Living under $lib/server, this module can't be imported into
 * browser code by accident.
 *
 * Pure functions over the data passed in; all maths comes from
 * calculations.js and pages.js.
 *
 * Pages with a ModelResults list (GPU pages) still recompute it in
 * the browser when the visitor re-sorts it or switches a unified-memory
 * chip's memory option, so they get the model rows cut to
 * RESULT_MODEL_FIELDS (about 4 KiB gzipped) and the GPUs the list can
 * suggest as upgrades. Precomputing every sort and memory option instead
 * would be 3x that for a single-config GPU and 13x for a four-option chip.
 */

import { TIGHT_FIT_CONTEXT_K, bucketModels, calcVramForContext, cheapestGpusFor, effectiveBandwidth, gpuConfigs, isBuyableGpu, summarizeResults, upgradeOptionsFor } from '../calculations.js';

import { contextLabel } from '../format.js';
import { gpuPageFacts, largestGpuMemory, modelPageFacts, modelPages } from '../pages.js';
import { pickFields, resultModels } from '../projections.js';
import { namesList, releaseView } from '../releases.js';

/**
 * The GPUs ModelResults can suggest for models that don't run well in `vram`
 * GB: cheapestGpusFor only picks buyable GPUs with more VRAM than that.
 * @param {Array} gpus  gpus.json
 * @param {number} vram  The smallest VRAM the list is shown for
 * @returns {Array}
 */
export function upgradeCandidates(gpus, vram) {
  return gpus.filter((g) => isBuyableGpu(g) && g.vram_gb > vram);
}

/** Upgrade GPUs with how many models each runs well, for the "Upgrade options" lists. */
function upgradesWithCounts(upgrades, models) {
  return upgrades.map((g) => ({
    gpu: g,
    runsWell: summarizeResults(bucketModels(models, g.vram_gb, effectiveBandwidth(g), null, null)).counts.fits,
  }));
}

/**
 * Data for /gpu/[slug]. The page recomputes results for the selected memory
 * option from `models`; everything that doesn't depend on it comes ready.
 * @param {object} gpu
 * @param {Array} models  models.json
 * @param {Array} gpus  gpus.json
 */
export function gpuPageData(gpu, models, gpus) {
  const smallestVram = gpuConfigs(gpu)[0].vram;
  return {
    gpu,
    models: resultModels(models),
    upgradeGpus: upgradeCandidates(gpus, smallestVram),
    // Meta description and preview image: the prerendered (largest) config
    pageFacts: gpuPageFacts(gpu, models),
    upgrades: upgradesWithCounts(upgradeOptionsFor(gpu, gpus), models),
  };
}

/** Model-row fields a model page reads: the VRAM table and the run commands. */
const MODEL_PAGE_VARIANT_FIELDS = ['id', 'quantization', 'weight_gb', 'active_weight_gb', 'kv_per_1k_gb', 'max_context_k', 'gguf_repo', 'gguf_shards'];

/** A gpusForModel() entry cut to what the GPU list and the summary show. */
function slimRunner(r) {
  return {
    gpu: pickFields(r.gpu, ['id', 'name', 'manufacturer']),
    config: { vram: r.config.vram },
    status: r.status,
    variant: pickFields(r.variant, ['quantization', 'maxCtxK', 'tokPerSec']),
  };
}

/**
 * Data for /model/[slug].
 * @param {object} model  A modelPages() entry
 * @param {Array} gpus  gpus.json
 */
export function modelPageData(model, gpus) {
  const facts = modelPageFacts(model, gpus);
  const runners = facts.runners.map(slimRunner);
  const same = (r) => (r == null ? null : runners[facts.runners.indexOf(r)]);
  const largest = largestGpuMemory(gpus);
  return {
    model: { ...model, variants: model.variants.map((v) => pickFields(v, MODEL_PAGE_VARIANT_FIELDS)) },
    facts: {
      runners,
      runnersWell: runners.filter((r) => r.status === 'fits'),
      cheapest: same(facts.cheapest),
      smallestRunner: same(facts.smallestRunner),
    },
    cheapestToBuy: cheapestGpusFor(model.variants, gpus),
    largest: largest && { gpu: { name: largest.gpu.name }, vram: largest.vram },
    gpuCount: gpus.length,
  };
}

/**
 * Data for /models: one entry per model page with the VRAM its smallest
 * quantization needs at TIGHT_FIT_CONTEXT_K.
 * @param {Array} models  models.json
 */
export function modelIndexData(models) {
  return {
    // The context the minimum VRAM is quoted at, as the intro says it ("16K")
    tightContextLabel: contextLabel(TIGHT_FIT_CONTEXT_K),
    models: modelPages(models).map((m) => ({
      slug: m.slug,
      name: m.name,
      minVramGb: calcVramForContext(m.variants[0], TIGHT_FIT_CONTEXT_K),
    })),
  };
}

/**
 * The release notes on /models: the newest release in full, and the earlier
 * ones cut to what their compact entries show (names and links, no sizes).
 * @param {Array} releases  releases.json, newest first
 * @param {Array} models  models.json
 * @param {Array} gpus  gpus.json
 */
export function releaseNotesData(releases, models, gpus) {
  const [latest, ...past] = releases.map((r) => releaseView(r, models, gpus));
  return {
    latestRelease: latest,
    // "A, B and 3 more": the intro's link to the latest release
    latestNames: namesList(latest.models.map((m) => m.name)),
    pastReleases: past.map((r) => ({
      ...pickFields(r, ['date', 'title', 'summary', 'dateLabel', 'countsLabel', 'corrections']),
      models: r.models.map((m) => pickFields(m, ['name', 'slug'])),
      gpus: r.gpus.map((g) => pickFields(g, ['id', 'name'])),
    })),
  };
}

/**
 * Data for /gpus: what the GPU list shows and sorts by.
 * @param {Array} gpus  gpus.json
 */
export function gpuIndexData(gpus) {
  return {
    gpus: gpus.map((g) => ({
      ...pickFields(g, ['id', 'name', 'manufacturer', 'vram_gb']),
      ...(g.vram_options && { vram_options: g.vram_options.map((o) => ({ vram_gb: o.vram_gb })) }),
    })),
  };
}

/**
 * Data for /primer: only the counts its dataset section (#data) quotes.
 * @param {Array} models  models.json
 * @param {Array} gpus  gpus.json
 */
export function primerPageData(models, gpus) {
  return { modelRows: models.length, modelCount: modelPages(models).length, gpuCount: gpus.length };
}

/**
 * Data for the home page's snippet: one model per model page (not per
 * quantization), as the site's OG card counts them. Computed at prerender so
 * the model rows stay out of the home page's first download.
 * @param {Array} models  models.json
 * @param {Array} gpus  gpus.json
 */
export function homePageData(models, gpus) {
  return { modelCount: modelPages(models).length, gpuCount: gpus.length };
}
