import { describe, it, expect } from 'vitest';
import { datasetPageData, gpuIndexData, gpuPageData, modelIndexData, modelPageData, tierPageData, upgradeCandidates } from './pageData.js';
import { TIGHT_FIT_CONTEXT_K, bucketModels, calcVramForContext, cheapestGpusFor, effectiveBandwidth, gpuConfigs, summarizeResults, upgradeOptionsFor } from '../calculations.js';
import { gpuPageFacts, modelPageFacts, modelPages, VRAM_TIERS } from '../pages.js';
import { resultModels } from '../projections.js';
import { tierPageFacts } from '../vram-tiers.js';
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
    const sizes = new Set([...VRAM_TIERS, ...gpusData.flatMap((g) => gpuConfigs(g).map((c) => c.vram))]);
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
  it('passes the slimmed rows, the facts and upgrades the page used to compute', () => {
    const g = gpu('rtx-4090');
    const data = gpuPageData(g, modelsData, gpusData);
    expect(data.gpu).toBe(g);
    expect(data.models).toEqual(resultModels(modelsData));
    expect(data.pageFacts).toEqual(gpuPageFacts(g, modelsData));
    expect(data.upgrades).toEqual(
      upgradeOptionsFor(g, gpusData).map((u) => ({
        gpu: u,
        runsWell: summarizeResults(bucketModels(modelsData, u.vram_gb, effectiveBandwidth(u), null, null)).counts.fits,
      }))
    );
    expect(data.upgradeGpus).toEqual(upgradeCandidates(gpusData, 24));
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

describe('tierPageData', () => {
  it('passes tierPageFacts() without its results, which the page rebuilds identically from the rows', () => {
    for (const size of VRAM_TIERS) {
      const data = tierPageData(size, modelsData, gpusData);
      const { results, ...facts } = tierPageFacts(size, gpusData, modelsData);
      expect(data.facts).toEqual(facts);
      const rebuilt = bucketModels(data.models, size, data.facts.bandwidth, null, null);
      expect(summarizeResults(rebuilt).counts).toEqual(summarizeResults(results).counts);
      expect(rebuilt.fits.map((e) => `${e.name} ${e.quantization}`)).toEqual(results.fits.map((e) => `${e.name} ${e.quantization}`));
    }
  });

  it('names the next tier and what it unlocks, and none past the largest', () => {
    const data = tierPageData(16, modelsData, gpusData);
    expect(data.next).toBe(24);
    expect(data.unlocks.count).toBeGreaterThan(0);
    expect(Object.keys(data.unlocks.top[0])).toEqual(['name']);
    const top = tierPageData(VRAM_TIERS.at(-1), modelsData, gpusData);
    expect(top.next).toBeNull();
    expect(top.unlocks).toBeNull();
  });
});

describe('modelPageData', () => {
  const model = pages.find((p) => p.slug === 'qwen3-5-27b');

  it('passes the same runners, cheapest GPUs and counts as modelPageFacts()', () => {
    const data = modelPageData(model, gpusData);
    const facts = modelPageFacts(model, gpusData);
    expect(data.gpuCount).toBe(gpusData.length);
    expect(data.facts.runners.map((r) => [r.gpu.id, r.config.vram, r.status, r.variant.quantization, r.variant.maxCtxK, r.variant.tokPerSec])).toEqual(
      facts.runners.map((r) => [r.gpu.id, r.config.vram, r.status, r.variant.quantization, r.variant.maxCtxK, r.variant.tokPerSec])
    );
    expect(data.facts.runnersWell).toHaveLength(facts.runnersWell.length);
    // cheapest and smallestRunner are entries of runners, as in modelPageFacts()
    expect(data.facts.runners).toContain(data.facts.cheapest);
    expect(data.facts.cheapest.config.vram).toBe(facts.cheapest.config.vram);
    expect(data.facts.smallestRunner.config.vram).toBe(facts.smallestRunner.config.vram);
    expect(data.cheapestToBuy).toEqual(cheapestGpusFor(model.variants, gpusData));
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

  it('handles a model no single GPU can load', () => {
    const huge = { ...model, variants: model.variants.map((v) => ({ ...v, weight_gb: 5000 })) };
    const data = modelPageData(huge, gpusData);
    expect(data.facts).toEqual({ runners: [], runnersWell: [], cheapest: null, smallestRunner: null });
    expect(data.largest.vram).toBeGreaterThan(0);
  });
});

describe('index pages', () => {
  it('/models gets each model page with its minimum VRAM at the tight-fit context', () => {
    const { models } = modelIndexData(modelsData);
    expect(models).toHaveLength(pages.length);
    expect(models[0]).toEqual({ slug: pages[0].slug, name: pages[0].name, minVramGb: calcVramForContext(pages[0].variants[0], TIGHT_FIT_CONTEXT_K) });
  });

  it('/gpus gets every GPU with only the fields the list shows', () => {
    const { gpus } = gpuIndexData(gpusData);
    expect(gpus).toHaveLength(gpusData.length);
    const chip = gpus.find((g) => g.vram_options);
    expect(Object.keys(chip.vram_options[0])).toEqual(['vram_gb']);
    expect(gpus.every((g) => !('amazon_search' in g) && !('msrp_usd' in g))).toBe(true);
  });

  it('/data/ gets row counts', () => {
    expect(datasetPageData(modelsData, gpusData)).toEqual({ modelRows: modelsData.length, modelCount: pages.length, gpuCount: gpusData.length });
  });
});
