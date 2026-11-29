/**
 * What each prerendered landing page receives from its +page.server.js load:
 * the rows and computed facts it renders, not all of models.json and
 * gpus.json. Server loads run only at build time and their output is inlined
 * in the page's HTML, so the datasets stay out of the client JS of these
 * pages. Living under $lib/server, this module can't be imported into
 * browser code by accident.
 *
 * Pure functions over the data passed in; all maths comes from
 * calculations.js, pages.js and vram-tiers.js.
 *
 * Pages with a ModelResults list (GPU and VRAM pages) still recompute it in
 * the browser when the visitor re-sorts it or switches a unified-memory
 * chip's memory option, so they get the model rows cut to
 * RESULT_MODEL_FIELDS (about 4 KiB gzipped) and the GPUs the list can
 * suggest as upgrades. Precomputing every sort and memory option instead
 * would be 3x that for a single-config GPU and 13x for a four-option chip.
 */

import { TIGHT_FIT_CONTEXT_K, bucketModels, calcVramForContext, cheapestGpusFor, effectiveBandwidth, gpuConfigs, isBuyableGpu, summarizeResults, upgradeOptionsFor } from '../calculations.js';
import { gpuPageFacts, largestGpuMemory, modelPageFacts, modelPages } from '../pages.js';
import { pickFields, resultModels } from '../projections.js';
import { nextTier, representativeBandwidth, tierPageFacts, tierUnlocks } from '../vram-tiers.js';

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

/**
 * Data for /vram/[size]. `facts` is tierPageFacts() without its results,
 * which the page rebuilds from `models` (it needs them for re-sorting anyway).
 * @param {number} size  GB
 * @param {Array} models  models.json
 * @param {Array} gpus  gpus.json
 */
export function tierPageData(size, models, gpus) {
  const { results, ...facts } = tierPageFacts(size, gpus, models);
  const next = nextTier(size);
  const unlocks = next == null
    ? null
    : tierUnlocks(models, { vram: size, bandwidth: facts.bandwidth }, { vram: next, bandwidth: representativeBandwidth(gpus, next) });
  return {
    size,
    models: resultModels(models),
    upgradeGpus: upgradeCandidates(gpus, size),
    facts,
    next,
    // The page names the unlocked models and links them, nothing more
    unlocks: unlocks && { count: unlocks.count, top: unlocks.top.map((m) => ({ name: m.name })) },
    upgrades: upgradesWithCounts(upgradeOptionsFor({ vram_gb: size }, gpus), models),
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
    models: modelPages(models).map((m) => ({
      slug: m.slug,
      name: m.name,
      minVramGb: calcVramForContext(m.variants[0], TIGHT_FIT_CONTEXT_K),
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
 * Data for /data/: only the counts the docs page quotes.
 * @param {Array} models  models.json
 * @param {Array} gpus  gpus.json
 */
export function datasetPageData(models, gpus) {
  return { modelRows: models.length, modelCount: modelPages(models).length, gpuCount: gpus.length };
}
