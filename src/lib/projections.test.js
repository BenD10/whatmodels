import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { RESULT_MODEL_FIELDS, pickFields, resultModels } from './projections.js';
import { bucketModels, cheapestGpusFor, gpuConfigs, groupByBestStatus, summarizeResults, topModelsByScore } from './calculations.js';
import { modelItemListLd, modelPages } from './pages.js';
import homeModels from 'virtual:result-models';
import modelsData from './data/models.json';
import gpusData from './data/gpus.json';

const DROPPED = [...new Set(modelsData.flatMap((m) => Object.keys(m)))].filter((k) => !RESULT_MODEL_FIELDS.includes(k));

/**
 * Slim rows that throw when code reads a field models.json has but the
 * projection dropped, so a calculation that starts reading one fails here
 * instead of silently getting undefined in the browser.
 */
function guardedRows() {
  return modelsData.map((full) => {
    const slim = pickFields(full, RESULT_MODEL_FIELDS);
    return new Proxy(slim, {
      get(target, key, receiver) {
        if (typeof key === 'string' && key in full && !(key in target)) {
          throw new Error(`read dropped field ${key} of ${full.id}`);
        }
        return Reflect.get(target, key, receiver);
      },
    });
  });
}

/** Results with the dropped fields deleted, so full-row and slim-row output compare equal. */
function strip(value) {
  if (Array.isArray(value)) return value.map(strip);
  if (value && typeof value === 'object') {
    const out = {};
    // GPU objects (in upgrade picks) keep their own id
    const isGpu = 'manufacturer' in value;
    for (const [k, v] of Object.entries(value)) if (!DROPPED.includes(k) || (isGpu && k === 'id')) out[k] = strip(v);
    return out;
  }
  return value;
}

function byName(rows) {
  const map = new Map();
  for (const m of rows) map.set(m.name, [...(map.get(m.name) ?? []), m]);
  return map;
}

// Every input combination the home tool can produce, in the shapes the calculations branch on
const SCENARIOS = [];
for (const vram of [4, 12, 24, 48, 192]) {
  for (const bandwidth of [null, 1008]) {
    for (const systemRamGB of [null, 64]) {
      for (const [minContextK, minTokPerSec, features] of [[null, null, []], [32, 20, ['vision']], [128, null, ['reasoning', 'tool_use']]]) {
        for (const sortBy of ['mmlu', 'swe-bench']) SCENARIOS.push({ vram, bandwidth, systemRamGB, minContextK, minTokPerSec, features, sortBy });
      }
    }
  }
}

/** What the home tool computes from the model rows for one input combination. */
function homeOutputs(rows, s) {
  const results = bucketModels(rows, s.vram, s.bandwidth, s.minContextK, s.minTokPerSec, s.features, s.sortBy, s.systemRamGB);
  const grouped = groupByBestStatus(results);
  const variants = byName(rows);
  const upgrades = [...grouped.tight, ...grouped.noFit].map((g) => cheapestGpusFor(variants.get(g.name), gpusData, { minVramExclusive: s.vram }));
  return {
    results,
    grouped,
    summary: summarizeResults(results),
    upgrades,
    picks: [topModelsByScore(results.fits, 'mmlu_score', 5), topModelsByScore(results.fits, 'swe_bench_score', 5)],
    itemList: modelItemListLd('x', results.fits),
  };
}

describe('home page model count', () => {
  it('counts the same models from the slim rows as modelPages() does from models.json', () => {
    // The home description counts distinct names in virtual:result-models
    expect(new Set(homeModels.map((m) => m.name)).size).toBe(modelPages(modelsData).length);
  });
});

describe('resultModels', () => {
  it('keeps only RESULT_MODEL_FIELDS, in that order, and leaves absent fields absent', () => {
    const rows = resultModels(modelsData);
    expect(rows).toHaveLength(modelsData.length);
    for (const [i, row] of rows.entries()) {
      expect(Object.keys(row)).toEqual(RESULT_MODEL_FIELDS.filter((f) => f in modelsData[i]));
    }
    const dense = rows.find((r) => !('active_weight_gb' in r));
    expect(dense).toBeDefined();
  });

  it('drops the fields nothing on the results reads (notes, repos, IDs)', () => {
    expect(DROPPED).toEqual(expect.arrayContaining(['id', 'notes', 'gguf_repo', 'gguf_shards']));
  });

  it('is what the home bundle imports as virtual:result-models', () => {
    expect(homeModels).toEqual(resultModels(modelsData));
  });

  it('carries every field the home calculations read', () => {
    const rows = guardedRows();
    for (const s of SCENARIOS) expect(() => homeOutputs(rows, s)).not.toThrow();
  }, 30_000);

  it('gives the same results as the full rows for every kind of input', () => {
    const slim = resultModels(modelsData);
    for (const s of SCENARIOS) {
      expect(homeOutputs(slim, s)).toEqual(strip(homeOutputs(modelsData, s)));
    }
  }, 30_000);

  it('gives the same results for every GPU configuration', () => {
    const slim = resultModels(modelsData);
    for (const gpu of gpusData) {
      for (const c of gpuConfigs(gpu)) {
        expect(bucketModels(slim, c.vram, c.bandwidth, null, null)).toEqual(strip(bucketModels(modelsData, c.vram, c.bandwidth, null, null)));
      }
    }
  }, 30_000);

  // Templates read fields the calculations don't (badges, MoE notes), so scan the
  // components and pages that render result rows for model fields they use
  it('carries every model field the result templates read', () => {
    const files = [
      'src/lib/components/ModelResults.svelte',
      'src/lib/components/ResultsSummary.svelte',
      'src/lib/components/CheapestGpus.svelte',
      'src/routes/gpu/[slug]/+page.svelte',
      'src/routes/vram/[size]/+page.svelte',
    ];
    const modelFields = new Set(modelsData.flatMap((m) => Object.keys(m)));
    const used = new Set();
    for (const file of files) {
      // `.id` on a GPU (gpu.id, p.gpu.id) is the GPU's, not a model row's
      const source = readFileSync(file, 'utf8').replace(/\bgpu\.id\b/g, '');
      for (const [, field] of source.matchAll(/\.([a-z_][a-z0-9_]*)\b/gi)) if (modelFields.has(field)) used.add(field);
    }
    expect(used.size).toBeGreaterThan(8);
    expect([...used].filter((f) => !RESULT_MODEL_FIELDS.includes(f))).toEqual([]);
  });
});
