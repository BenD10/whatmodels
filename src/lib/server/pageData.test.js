import { describe, it, expect } from 'vitest';
import { MODEL_PAGE_MID_CONTEXT_K, homePageData, primerPageData, gpuIndexData, gpuPageData, modelIndexData, modelPageData, releaseNotesData, upgradeCandidates } from './pageData.js';
import releasesData from '../data/releases.json';
import { namesList, releaseView } from './releases.js';
import { TIGHT_FIT_CONTEXT_K, bucketModels, calcVramForContext, cheapestGpusFor, effectiveBandwidth, gpuConfigs, summarizeResults, upgradeOptionsFor } from '../calculations.js';
import { gpuDescription, gpuPageFacts, modelDescription, modelItemListLd, modelPageFacts, modelPages, quotedContextK } from './pages.js';
import { gpuCard, modelCard } from './og/cards.js';
import { resultModels } from '../projections.js';
import modelsData from '../data/models.json';
import gpusData from '../data/gpus.json';

const gpu = (id) => gpusData.find((g) => g.id === id);
const pages = modelPages(modelsData);
const variantsOf = (rows) => {
  const map = new Map();
  for (const m of rows) map.set(m.name, [...(map.get(m.name) ?? []), m]);
  return [...map.values()];
};

describe('upgradeCandidates', () => {
  it('gives ModelResults the same upgrade picks as the full GPU list, for every memory size the pages show', () => {
    const sizes = new Set([...gpusData.flatMap((g) => gpuConfigs(g).map((c) => c.vram))]);
    const groups = variantsOf(resultModels(modelsData));
    for (const vram of sizes) {
      const candidates = upgradeCandidates(gpusData, vram);
      for (const variants of groups) {
        expect(cheapestGpusFor(variants, candidates, { minVramExclusive: vram })).toEqual(
          cheapestGpusFor(variants, gpusData, { minVramExclusive: vram })
        );
      }
    }
  }, 30_000);

  it('keeps only buyable GPUs with more VRAM', () => {
    // 24 GB → no Apple chips, nothing at or under 24 GB, nothing without a price
    const list = upgradeCandidates(gpusData, 24);
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((g) => g.manufacturer !== 'Apple' && g.vram_gb > 24 && g.msrp_usd != null)).toBe(true);
    expect(upgradeCandidates(gpusData, 10_000)).toEqual([]);
  });
});

describe('gpuPageData', () => {
  it('passes the slimmed rows, the head and upgrades the page used to compute', () => {
    const g = gpu('rtx-4090');
    const data = gpuPageData(g, modelsData, gpusData);
    expect(data.gpu).toBe(g);
    expect(data.models).toEqual(resultModels(modelsData));
    const facts = gpuPageFacts(g, modelsData);
    expect(data.head.title).toBe('What AI models can an RTX 4090 (24 GB) run?');
    expect(data.head.description).toBe(gpuDescription(g, facts));
    expect(data.head.ogAlt).toBe(gpuCard(g, facts).alt);
    expect(data.upgrades).toEqual(
      upgradeOptionsFor(g, gpusData).map((u) => ({
        gpu: u,
        runsWell: summarizeResults(bucketModels(modelsData, u.vram_gb, effectiveBandwidth(u), null, null)).counts.fits,
      }))
    );
    expect(data.upgradeGpus).toEqual(upgradeCandidates(gpusData, 24));
  });

  it('JSON-LD: the page, its breadcrumb, and the models that run well, best MMLU-Pro first', () => {
    const g = gpu('rtx-4090');
    const [webPage, crumbs, list] = gpuPageData(g, modelsData, gpusData).head.jsonLd['@graph'];
    expect(webPage).toMatchObject({ '@type': 'WebPage', url: 'https://whatmodelscanirun.com/gpu/rtx-4090' });
    expect(crumbs['@type']).toBe('BreadcrumbList');
    const fits = bucketModels(resultModels(modelsData), 24, effectiveBandwidth(g), null, null).fits;
    expect(list).toEqual(modelItemListLd('Best local AI models for the RTX 4090', fits));
  });

  it('covers every memory option of a unified-memory chip', () => {
    const g = gpu('m4-max');
    const configs = gpuConfigs(g);
    expect(configs.length).toBeGreaterThan(1);
    // Upgrade picks above the smallest option cover the larger ones too
    expect(gpuPageData(g, modelsData, gpusData).upgradeGpus).toEqual(upgradeCandidates(gpusData, configs[0].vram));
  });

  it('leaves the dataset-only fields out', () => {
    const json = JSON.stringify(gpuPageData(gpu('rtx-4090'), modelsData, gpusData));
    for (const field of ['notes', 'gguf_repo', 'gguf_shards']) expect(json).not.toContain(`"${field}"`);
  });
});

describe('modelPageData', () => {
  const model = pages.find((p) => p.slug === 'qwen3-5-27b');

  it('passes the same counts, named GPUs and cheapest to buy as modelPageFacts()', () => {
    const data = modelPageData(model, gpusData);
    const facts = modelPageFacts(model, gpusData);
    expect(data.gpuCount).toBe(gpusData.length);
    expect(data.facts.runnerCount).toBe(facts.runners.length);
    expect(data.facts.runsWellCount).toBe(facts.runnersWell.length);
    expect(data.facts.cheapest).toEqual({ vram: facts.cheapest.config.vram, quantization: facts.cheapest.variant.quantization, gpuName: facts.cheapest.gpu.name });
    expect(data.facts.smallestRunner.vram).toBe(facts.smallestRunner.config.vram);
    expect(data.cheapestToBuy).toEqual(cheapestGpusFor(model.variants, gpusData));
  });

  it('lists every runner once, grouped by manufacturer in gpus.json order, by memory within each', () => {
    const { gpuGroups } = modelPageData(model, gpusData);
    const facts = modelPageFacts(model, gpusData);
    const listed = gpuGroups.flatMap((g) => g.gpus);
    expect(listed).toHaveLength(facts.runners.length);
    expect(new Set(listed.map((g) => g.id))).toEqual(new Set(facts.runners.map((r) => r.gpu.id)));
    const order = [...new Set(gpusData.map((g) => g.manufacturer))];
    expect(gpuGroups.map((g) => g.manufacturer)).toEqual(order.filter((m) => gpuGroups.some((g) => g.manufacturer === m)));
    for (const { gpus } of gpuGroups) {
      for (let i = 1; i < gpus.length; i++) expect(gpus[i].vram).toBeGreaterThanOrEqual(gpus[i - 1].vram);
    }
    const r = facts.runners.find((x) => x.gpu.name.startsWith('GeForce '));
    expect(listed.find((g) => g.id === r.gpu.id)).toEqual({
      id: r.gpu.id, name: r.gpu.name.replace(/^GeForce /, ''), vram: r.config.vram, quantization: r.variant.quantization,
      maxCtxK: r.variant.maxCtxK, tokPerSec: r.variant.tokPerSec, tight: r.status === 'tight',
    });
  });

  it('keeps what the VRAM table and run commands read, and drops notes', () => {
    const { model: m } = modelPageData(model, gpusData);
    expect(m.slug).toBe('qwen3-5-27b');
    expect(m.variants).toHaveLength(model.variants.length);
    for (const v of m.variants) {
      expect(v).toHaveProperty('gguf_repo');
      expect(v).not.toHaveProperty('notes');
    }
    expect(calcVramForContext(m.variants[0], 16)).toBe(calcVramForContext(model.variants[0], 16));
  });

  it('precomputes the VRAM table and the contexts the text quotes', () => {
    const data = modelPageData(model, gpusData);
    for (const [i, v] of data.model.variants.entries()) {
      const src = model.variants[i];
      // e.g. weights + 16 × kv_per_1k_gb at the tight-fit context, to one decimal as printed
      const gb1 = (gb) => Number(gb.toFixed(1));
      expect(v.vramGb).toEqual({
        tight: gb1(calcVramForContext(src, TIGHT_FIT_CONTEXT_K)),
        mid: gb1(calcVramForContext(src, MODEL_PAGE_MID_CONTEXT_K)),
        max: gb1(calcVramForContext(src, src.max_context_k)),
      });
      // toFixed(1) of the rounded value prints the same as of the exact one
      expect(v.vramGb.tight.toFixed(1)).toBe(calcVramForContext(src, TIGHT_FIT_CONTEXT_K).toFixed(1));
    }
    expect(MODEL_PAGE_MID_CONTEXT_K).toBe(64);
    expect(data.contexts).toEqual({ tightK: TIGHT_FIT_CONTEXT_K, midK: MODEL_PAGE_MID_CONTEXT_K, quotedK: quotedContextK(model) });
    expect(data.minVramGb.toFixed(1)).toBe(calcVramForContext(model.variants[0], quotedContextK(model)).toFixed(1));
  });

  it('builds the head the page used to: heading, description, preview alt, JSON-LD', () => {
    const { head } = modelPageData(model, gpusData);
    const facts = modelPageFacts(model, gpusData);
    expect(head.description).toBe(modelDescription(model, facts, { gpuCount: gpusData.length }));
    expect(head.ogAlt).toBe(
      modelCard(model, facts, { gpuCount: gpusData.length, minVramGb: calcVramForContext(model.variants[0], quotedContextK(model)) }).alt
    );
    expect(head.jsonLd['@graph'].map((n) => n['@type'])).toEqual(['WebPage', 'BreadcrumbList']);
    expect(head.jsonLd['@graph'][0].url).toBe('https://whatmodelscanirun.com/model/qwen3-5-27b');
  });

  it('handles a model no single GPU can load', () => {
    const huge = { ...model, variants: model.variants.map((v) => ({ ...v, weight_gb: 5000 })) };
    const data = modelPageData(huge, gpusData);
    expect(data.facts).toEqual({ runnerCount: 0, runsWellCount: 0, cheapest: null, smallestRunner: null });
    expect(data.gpuGroups).toEqual([]);
    expect(data.largest.vram).toBeGreaterThan(0);
  });
});

describe('index pages', () => {
  it('/models gets each model page with its minimum VRAM at the tight-fit context', () => {
    const { models } = modelIndexData(modelsData);
    expect(models).toHaveLength(pages.length);
    expect(models[0]).toEqual({ slug: pages[0].slug, name: pages[0].name, minVramGb: calcVramForContext(pages[0].variants[0], TIGHT_FIT_CONTEXT_K) });
    expect(modelIndexData(modelsData).tightContextLabel).toBe('32K');
  });

  it('/gpus gets every GPU with only the fields the list shows', () => {
    const { gpus } = gpuIndexData(gpusData);
    expect(gpus).toHaveLength(gpusData.length);
    const chip = gpus.find((g) => g.vram_options);
    expect(Object.keys(chip.vram_options[0])).toEqual(['vram_gb']);
    expect(gpus.every((g) => !('amazon_search' in g) && !('msrp_usd' in g))).toBe(true);
  });

  it('/data/ gets row counts', () => {
    const primer = primerPageData(modelsData, gpusData);
    expect(primer).toMatchObject({ modelRows: modelsData.length, modelCount: pages.length, gpuCount: gpusData.length });
    const types = primer.jsonLd['@graph'].map((n) => n['@type']);
    expect(types).toEqual(['WebPage', 'Organization', 'Dataset']);
  });

  it('home: one model per model page, and every GPU', () => {
    expect(homePageData(modelsData, gpusData)).toEqual({ modelCount: pages.length, gpuCount: gpusData.length });
  });
});

describe('releaseNotesData', () => {
  const data = releaseNotesData(releasesData, modelsData, gpusData);

  it('gives the newest release in full and every earlier one, newest first', () => {
    expect(data.latestRelease).toEqual(releaseView(releasesData[0], modelsData, gpusData));
    expect(data.latestNames).toBe(namesList(data.latestRelease.models.map((m) => m.name)));
    expect(data.pastReleases.map((r) => r.date)).toEqual(releasesData.slice(1).map((r) => r.date));
  });

  it('cuts earlier releases to names and links', () => {
    const withModels = data.pastReleases.find((r) => r.models.length > 0);
    expect(Object.keys(withModels.models[0])).toEqual(['name', 'slug']);
    const withGpus = data.pastReleases.find((r) => r.gpus.length > 0);
    expect(Object.keys(withGpus.gpus[0])).toEqual(['id', 'name']);
    expect(JSON.stringify(data.pastReleases)).not.toContain('"need"');
  });
});
