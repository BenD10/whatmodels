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
import { gpuDescription, gpuPageFacts, largestGpuMemory, modelDescription, modelItemListLd, modelPageFacts, modelPages, quotedContextK } from './pages.js';
import { gpuCard, modelCard } from './og/cards.js';
import { CONTACT_EMAIL, SITE_NAME, SITE_REPO, SITE_URL, breadcrumbLd, gpuShortName, gpuVramLabel, indefiniteArticle } from '../site.js';
import { PRIMER_DESCRIPTION, PRIMER_HEADING, modelPageHeading, modelPageTitle } from '../titles.js';
import { datasetLd } from '../dataset.js';
import { pickFields, resultModels } from '../projections.js';
import { namesList, releaseView } from './releases.js';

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

/** The WebPage node every landing page's JSON-LD starts with. */
function webPageLd({ title, path, description }) {
  return {
    '@type': 'WebPage',
    name: title,
    url: `${SITE_URL}${path}`,
    description,
    isPartOf: { '@type': 'WebSite', name: SITE_NAME, url: SITE_URL },
  };
}

/**
 * What a GPU page puts in <head>: its title (also the h1), meta description,
 * preview-image alt text and JSON-LD. Made here, at prerender, so the page
 * doesn't ship the code that writes them. All describe the prerendered
 * (largest) memory option, as search engines and link previews see it.
 * @param {object} gpu
 * @param {Array} rows  The rows the page's results use (resultModels())
 * @param {ReturnType<typeof gpuPageFacts>} facts
 */
export function gpuPageHead(gpu, rows, facts) {
  const shortName = gpuShortName(gpu);
  const configs = gpuConfigs(gpu);
  const config = configs.at(-1);
  const path = `/gpu/${gpu.id}`;
  const title = `What AI models can ${indefiniteArticle(shortName)} ${shortName} (${gpuVramLabel(gpu)}) run?`;
  const description = gpuDescription(gpu, facts);
  // Same models and order as the page's "runs well" list (MMLU-Pro, best first)
  const fits = bucketModels(rows, config.vram, config.bandwidth, null, null).fits;
  return {
    title,
    description,
    ogAlt: gpuCard(gpu, facts).alt,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        webPageLd({ title, path, description }),
        breadcrumbLd([
          { name: SITE_NAME, path: '/' },
          { name: 'GPUs', path: '/gpus' },
          { name: gpu.name, path },
        ]),
        // Omitted when nothing runs well
        modelItemListLd(`Best local AI models for the ${shortName}${configs.length > 1 ? ` (${config.vram} GB)` : ''}`, fits),
      ].filter(Boolean),
    },
  };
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
  const rows = resultModels(models);
  return {
    gpu,
    models: rows,
    upgradeGpus: upgradeCandidates(gpus, smallestVram),
    head: gpuPageHead(gpu, rows, gpuPageFacts(gpu, models)),
    upgrades: upgradesWithCounts(upgradeOptionsFor(gpu, gpus), models),
  };
}

/** Model-row fields a model page reads: the VRAM table, the run commands and the "On your GPU" line. */
const MODEL_PAGE_VARIANT_FIELDS = ['id', 'quantization', 'weight_gb', 'active_weight_gb', 'kv_per_1k_gb', 'max_context_k', 'gguf_repo', 'gguf_shards'];

/** GB to one decimal, as the page prints it: keeps the inlined data short. */
const gb1 = (gb) => Number(gb.toFixed(1));

/** The VRAM table's middle column, between TIGHT_FIT_CONTEXT_K and the full context: what coding tools want. */
export const MODEL_PAGE_MID_CONTEXT_K = 64;

/**
 * What a model page puts in <head>; see gpuPageHead.
 * @param {object} model  A modelPages() entry
 * @param {ReturnType<typeof modelPageFacts>} facts
 * @param {number} gpuCount
 */
export function modelPageHead(model, facts, gpuCount) {
  const path = `/model/${model.slug}`;
  // Searchers' wording: "<model> VRAM requirements", "which GPUs can run it"
  const title = modelPageHeading(model.name);
  const description = modelDescription(model, facts, { gpuCount });
  const minVramGb = calcVramForContext(model.variants[0], quotedContextK(model));
  return {
    title,
    docTitle: modelPageTitle(model.name),
    description,
    ogAlt: modelCard(model, facts, { gpuCount, minVramGb }).alt,
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        webPageLd({ title, path, description }),
        breadcrumbLd([
          { name: SITE_NAME, path: '/' },
          { name: 'Models', path: '/models' },
          { name: model.name, path },
        ]),
      ],
    },
  };
}

/** A gpusForModel() entry as a model page's GPU list prints it. */
function listedGpu(r) {
  return {
    id: r.gpu.id,
    name: gpuShortName(r.gpu),
    vram: r.config.vram,
    quantization: r.variant.quantization,
    maxCtxK: r.variant.maxCtxK,
    tokPerSec: r.variant.tokPerSec,
    tight: r.status === 'tight',
  };
}

/** The GPU an intro sentence names ("from 8 GB (Q4_K_M, e.g. GeForce RTX 4060)"), or null. */
function namedGpu(r) {
  return r && { vram: r.config.vram, quantization: r.variant.quantization, gpuName: r.gpu.name };
}

/**
 * A model page's GPU list: grouped by manufacturer in gpus.json order, each
 * group by memory, then name.
 * @param {Array} runners  gpusForModel() entries
 * @returns {Array<{ manufacturer: string, gpus: Array<ReturnType<typeof listedGpu>> }>}
 */
export function modelGpuGroups(runners) {
  const groups = new Map();
  for (const r of runners) {
    if (!groups.has(r.gpu.manufacturer)) groups.set(r.gpu.manufacturer, []);
    groups.get(r.gpu.manufacturer).push(r);
  }
  return [...groups].map(([manufacturer, list]) => ({
    manufacturer,
    gpus: list.sort((a, b) => a.config.vram - b.config.vram || a.gpu.name.localeCompare(b.gpu.name)).map(listedGpu),
  }));
}

/**
 * Data for /model/[slug].
 * @param {object} model  A modelPages() entry
 * @param {Array} gpus  gpus.json
 */
export function modelPageData(model, gpus) {
  const facts = modelPageFacts(model, gpus);
  const largest = largestGpuMemory(gpus);
  const quotedK = quotedContextK(model);
  return {
    model: {
      ...model,
      variants: model.variants.map((v) => ({
        ...pickFields(v, MODEL_PAGE_VARIANT_FIELDS),
        // The VRAM table: weights plus KV cache at each context it shows
        vramGb: {
          tight: gb1(calcVramForContext(v, TIGHT_FIT_CONTEXT_K)),
          mid: gb1(calcVramForContext(v, MODEL_PAGE_MID_CONTEXT_K)),
          max: gb1(calcVramForContext(v, v.max_context_k)),
        },
      })),
    },
    head: modelPageHead(model, facts, gpus.length),
    // Context lengths the page's text and table quote, in K tokens
    contexts: { tightK: TIGHT_FIT_CONTEXT_K, midK: MODEL_PAGE_MID_CONTEXT_K, quotedK },
    // The smallest quantization at quotedK: what it needs when no GPU loads it
    minVramGb: gb1(calcVramForContext(model.variants[0], quotedK)),
    // What the intro says: how many GPUs load it and run it well, and the smallest of each
    facts: {
      runnerCount: facts.runners.length,
      runsWellCount: facts.runnersWell.length,
      cheapest: namedGpu(facts.cheapest),
      smallestRunner: namedGpu(facts.smallestRunner),
    },
    gpuGroups: modelGpuGroups(facts.runners),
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
    // The context the minimum VRAM is quoted at, as the intro says it ("32K")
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
 * Data for /primer: the counts its dataset section (#data) quotes, not the
 * dataset, and its JSON-LD (WebPage, Organization for #about, Dataset for #data).
 * @param {Array} models  models.json
 * @param {Array} gpus  gpus.json
 */
export function primerPageData(models, gpus) {
  const modelRows = models.length;
  const modelCount = modelPages(models).length;
  const gpuCount = gpus.length;
  const datasetDescription = `Open JSON dataset of GGUF weight sizes, KV cache per 1K tokens, context limits and benchmarks for ${modelCount} local LLMs (${modelRows} quantizations), plus VRAM and bandwidth for ${gpuCount} GPUs. MIT licensed.`;
  return {
    modelRows,
    modelCount,
    gpuCount,
    // Only facts the repo already states: no address, founder or founding date
    jsonLd: {
      '@context': 'https://schema.org',
      '@graph': [
        { ...webPageLd({ title: PRIMER_HEADING, path: '/primer', description: PRIMER_DESCRIPTION }), about: { '@id': `${SITE_URL}/#organization` } },
        {
          '@type': 'Organization',
          '@id': `${SITE_URL}/#organization`,
          name: SITE_NAME,
          url: SITE_URL,
          logo: `${SITE_URL}/logo.png`,
          email: CONTACT_EMAIL,
          sameAs: [SITE_REPO],
        },
        datasetLd({ name: 'What Models Can I Run? LLM memory dataset', description: datasetDescription, modelCount: modelRows, gpuCount }),
      ],
    },
  };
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
