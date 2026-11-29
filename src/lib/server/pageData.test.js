import { describe, it, expect } from 'vitest';
import { homePageData, primerPageData, gpuIndexData, gpuPageData, modelIndexData, modelPageData, releaseNotesData, upgradeCandidates } from './pageData.js';
import releasesData from '../data/releases.json';
import { namesList, releaseView } from '../releases.js';
import { TIGHT_FIT_CONTEXT_K, bucketModels, calcVramForContext, cheapestGpusFor, effectiveBandwidth, gpuConfigs, summarizeResults, upgradeOptionsFor } from '../calculations.js';
import { gpuPageFacts, modelPageFacts, modelPages } from '../pages.js';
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
    expect(modelIndexData(modelsData).tightContextLabel).toBe('16K');
  });

  it('/gpus gets every GPU with only the fields the list shows', () => {
    const { gpus } = gpuIndexData(gpusData);
    expect(gpus).toHaveLength(gpusData.length);
    const chip = gpus.find((g) => g.vram_options);
    expect(Object.keys(chip.vram_options[0])).toEqual(['vram_gb']);
    expect(gpus.every((g) => !('amazon_search' in g) && !('msrp_usd' in g))).toBe(true);
  });

  it('/data/ gets row counts', () => {
    expect(primerPageData(modelsData, gpusData)).toEqual({ modelRows: modelsData.length, modelCount: pages.length, gpuCount: gpusData.length });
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
