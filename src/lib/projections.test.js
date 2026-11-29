import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { HOME_MODEL_FIELDS, RESULT_MODEL_FIELDS, homeModels as homeRows, modelRowId, packColumns, pickFields, resultModels, rowId, unpackColumns } from './projections.js';
import { bucketModels, cheapestGpusFor, gpuConfigs, groupByBestStatus, splitAlmostFits, summarizeResults, topModelsByScore, topPick } from './calculations.js';
import { runCommands } from './runCommands.js';
import { modelItemListLd, modelPages } from './pages.js';
import homeModels from 'virtual:result-models';
import modelsData from './data/models.json';
import gpusData from './data/gpus.json';

const ALL_FIELDS = [...new Set(modelsData.flatMap((m) => Object.keys(m)))];
const DROPPED = ALL_FIELDS.filter((k) => !RESULT_MODEL_FIELDS.includes(k));
const HOME_DROPPED = ALL_FIELDS.filter((k) => !HOME_MODEL_FIELDS.includes(k));

/**
 * Slim rows that throw when code reads a field models.json has but the
 * projection dropped, so a calculation that starts reading one fails here
 * instead of silently getting undefined in the browser.
 */
function guardedRows(project = (rows) => rows.map((r) => pickFields(r, RESULT_MODEL_FIELDS)), fields = RESULT_MODEL_FIELDS) {
  const slimRows = project(modelsData);
  return modelsData.map((full, i) => {
    const slim = slimRows[i];
    return new Proxy(slim, {
      get(target, key, receiver) {
        if (typeof key === 'string' && key in full && !(key in target) && !fields.includes(key)) {
          throw new Error(`read dropped field ${key} of ${full.id}`);
        }
        return Reflect.get(target, key, receiver);
      },
    });
  });
}

/** Results with the dropped fields deleted, so full-row and slim-row output compare equal. */
function strip(value, dropped = DROPPED) {
  if (Array.isArray(value)) return value.map((v) => strip(v, dropped));
  if (value && typeof value === 'object') {
    const out = {};
    // GPU objects (in upgrade picks) keep their own id
    const isGpu = 'manufacturer' in value;
    for (const [k, v] of Object.entries(value)) if (!dropped.includes(k) || (isGpu && k === 'id')) out[k] = strip(v, dropped);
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

/** What only the home tool adds: the top pick, its run commands and the almost-fits split. */
function homeOnlyOutputs(rows, s) {
  const results = bucketModels(rows, s.vram, s.bandwidth, s.minContextK, s.minTokPerSec, s.features, s.sortBy, s.systemRamGB);
  const pick = topPick(results, { bandwidthKnown: s.bandwidth != null, sortBy: s.sortBy });
  return {
    pick,
    run: pick && runCommands(pick.entry),
    rowRuns: results.fits.map((e) => runCommands(e)),
    almost: splitAlmostFits(groupByBestStatus(results).noFit, s.vram),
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

  it('drops the fields the landing-page results never read (notes, repos, IDs)', () => {
    expect(DROPPED).toEqual(expect.arrayContaining(['id', 'notes', 'gguf_repo', 'gguf_shards']));
  });

  it('home rows extend the landing-page rows', () => {
    expect(HOME_MODEL_FIELDS.slice(0, RESULT_MODEL_FIELDS.length)).toEqual(RESULT_MODEL_FIELDS);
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
  it('home rows carry every field the top pick and run commands read', () => {
    const rows = guardedRows(homeRows, HOME_MODEL_FIELDS);
    for (const s of SCENARIOS) expect(() => homeOnlyOutputs(rows, s)).not.toThrow();
    // id and a single-file gguf_shards are left out where they can be derived
    const dropped = [...HOME_DROPPED, 'id', 'gguf_shards'];
    const slim = homeRows(modelsData);
    for (const s of SCENARIOS) expect(strip(homeOnlyOutputs(slim, s), dropped)).toEqual(strip(homeOnlyOutputs(modelsData, s), dropped));
  }, 30_000);

  it('home rows are what the home bundle imports as virtual:result-models', () => {
    expect(homeModels).toEqual(homeRows(modelsData));
    expect(HOME_DROPPED).toEqual(['notes']);
  });

  it('home rows give back every models.json id', () => {
    const slim = homeRows(modelsData);
    expect(slim.map(rowId)).toEqual(modelsData.map((m) => m.id));
    // Stored only where the name doesn't derive it
    expect(slim.filter((r) => 'id' in r).length).toBeLessThan(10);
  });

  it('home rows keep a shard count only for split GGUFs', () => {
    const slim = homeRows(modelsData);
    for (const [i, r] of slim.entries()) expect(r.gguf_shards ?? 1).toBe(modelsData[i].gguf_shards ?? 1);
    expect(slim.some((r) => r.gguf_shards > 1)).toBe(true);
  });

  it('packs home rows column by column and back exactly', () => {
    const rows = homeRows(modelsData);
    expect(unpackColumns(JSON.parse(JSON.stringify(packColumns(rows))))).toEqual(rows);
    // Dense rows have no active_weight_gb at all, not a null one
    expect(unpackColumns(packColumns(rows)).find((r) => r.name === 'Llama 3.1 8B')).not.toHaveProperty('active_weight_gb');
    expect(() => packColumns([{ a: null }, {}])).toThrow();
  });

  it('derives ids the way add_model.py does', () => {
    expect(modelRowId('Qwen3.8 27B', 'Q4_K_M')).toBe('qwen3.8-27b-q4');
    expect(modelRowId('Phi-4 Mini 3.8B', 'Q8_0')).toBe('phi-4-mini-3.8b-q8');
    expect(modelRowId('Step 3.5 Flash', 'Q4_K_S')).toBe('step-3.5-flash-q4ks');
    expect(modelRowId('Qwen 2.5 7B', 'fp16')).toBe('qwen-2.5-7b-fp16');
  });

  // Templates read fields the calculations don't (badges, MoE notes), so scan the
  // components and pages that render result rows for model fields they use
  it('carries every model field the result templates read', () => {
    const files = [
      'src/lib/components/ModelResults.svelte',
      'src/lib/components/ResultsSummary.svelte',
      'src/lib/components/CheapestGpus.svelte',
      'src/routes/gpu/[slug]/+page.svelte',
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

  it('home rows carry every model field the home-only templates read', () => {
    const files = ['src/lib/components/TopPick.svelte', 'src/lib/components/RowRun.svelte', 'src/lib/runCommands.js', 'src/routes/+page.svelte'];
    const modelFields = new Set(modelsData.flatMap((m) => Object.keys(m)));
    const used = new Set();
    for (const file of files) {
      const source = readFileSync(file, 'utf8').replace(/\bgpu\.id\b/g, '');
      for (const [, field] of source.matchAll(/\.([a-z_][a-z0-9_]*)\b/gi)) if (modelFields.has(field)) used.add(field);
    }
    expect(used).toContain('gguf_repo');
    expect([...used].filter((f) => !HOME_MODEL_FIELDS.includes(f))).toEqual([]);
  });
});
