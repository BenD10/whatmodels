import { describe, it, expect } from 'vitest';
import { calcMaxContext, calcMaxContextWithOffload, calcMultiGpuResources, calcOffloadConfig, calcOffloadPenalty, calcTokPerSec, qualityTier, codingQualityTier, bucketModels, groupVariants, calcVramForContext, gpuConfigs, topModelsByScore, bestVariantFor, gpusForModel, summarizeResults, groupByBestStatus, cheapestGpusFor, upgradeOptionsFor, upgradeGainsFor, MIN_UPGRADE_VRAM_GB, GOOD_QUALITY_MMLU, INFERENCE_OVERHEAD_GB, GIB_IN_GB, MOE_TOKEN_OVERHEAD_MS, APPLE_ULTRA_BANDWIDTH_EFFICIENCY, effectiveBandwidth, isAppleUltra, TIGHT_FIT_CONTEXT_K, OFFLOAD_RESERVED_CONTEXT_K, MAX_OFFLOAD_RATIO, ALMOST_FITS_FACTOR, TOP_PICK_MIN_TOK_PER_SEC, TOP_PICK_FALLBACK_POOL, shortfallGB, splitAlmostFits, topPick } from './calculations.js';
import allGpus from './data/gpus.json';

// ---------------------------------------------------------------------------
// Test fixtures
// ---------------------------------------------------------------------------

/** A small model that fits easily on most GPUs */
const smallModel = {
  id: 'test-small',
  name: 'Test Small',
  params_b: 1.24,
  quantization: 'Q8_0',
  weight_gb: 1.32,
  kv_per_1k_gb: 0.031,
  max_context_k: 128,
  layers: 16,
  mmlu_score: 49.3,
  swe_bench_score: null,
};

/** A medium model that needs ~9 GB for weights alone */
const mediumModel = {
  id: 'test-medium',
  name: 'Test Medium',
  params_b: 14,
  quantization: 'Q4_K_M',
  weight_gb: 8.99,
  kv_per_1k_gb: 0.25,
  max_context_k: 128,
  layers: 48,
  mmlu_score: 79.9,
  swe_bench_score: 22.6,
};

/** An 8B Q8 model that just overflows an 8 GB GPU (Llama 3.1 8B Q8_0) */
const offloadModel = {
  id: 'test-offload',
  name: 'Test Offload',
  params_b: 8.03,
  quantization: 'Q8_0',
  weight_gb: 8.54,
  kv_per_1k_gb: 0.122,
  max_context_k: 128,
  layers: 32,
  mmlu_score: 69.4,
  swe_bench_score: 6.2,
};

/** A large model that won't fit on consumer GPUs */
const largeModel = {
  id: 'test-large',
  name: 'Test Large',
  params_b: 72,
  quantization: 'Q4_K_M',
  weight_gb: 43.5,
  kv_per_1k_gb: 1.25,
  max_context_k: 128,
  layers: 80,
  mmlu_score: 86.1,
  swe_bench_score: 33.4,
};

/** A sparse MoE model: 20.5 GB in VRAM, ~1.76 GB of active experts per token (Qwen3.5 35B A3B Q4_K_M) */
const moeModel = {
  id: 'test-moe',
  name: 'Test MoE',
  params_b: 35,
  quantization: 'Q4_K_M',
  weight_gb: 20.5,
  active_weight_gb: 1.76,
  kv_per_1k_gb: 0.019,
  max_context_k: 256,
  layers: 40,
  mmlu_score: 85.3,
  swe_bench_score: 69.2,
};

/** A model with vision feature */
const visionModel = {
  id: 'test-vision',
  name: 'Test Vision',
  params_b: 12,
  quantization: 'Q8_0',
  weight_gb: 12.5,
  kv_per_1k_gb: 0.466,
  max_context_k: 128,
  layers: 48,
  mmlu_score: 74.0,
  swe_bench_score: 12.8,
  features: ['vision'],
};

/** A model with reasoning feature */
const reasoningModel = {
  id: 'test-reasoning',
  name: 'Test Reasoning',
  params_b: 14,
  quantization: 'Q4_K_M',
  weight_gb: 8.99,
  kv_per_1k_gb: 0.183,
  max_context_k: 128,
  layers: 48,
  mmlu_score: 72.0,
  swe_bench_score: 20.4,
  features: ['reasoning'],
};

/** A model with multiple features */
const multiFeatureModel = {
  id: 'test-multi',
  name: 'Test Multi',
  params_b: 24,
  quantization: 'Q8_0',
  weight_gb: 25.0,
  kv_per_1k_gb: 0.153,
  max_context_k: 128,
  layers: 40,
  mmlu_score: 81.0,
  swe_bench_score: 20.8,
  features: ['vision', 'tool_use'],
};

// ---------------------------------------------------------------------------
// calcMaxContext
// ---------------------------------------------------------------------------

describe('calcMaxContext', () => {
  it('returns 0 when VRAM is less than weight', () => {
    expect(calcMaxContext(mediumModel, 5)).toBe(0);
  });

  it('returns 0 when VRAM exactly equals weight (no room for KV cache)', () => {
    expect(calcMaxContext(mediumModel, mediumModel.weight_gb)).toBe(0);
  });

  it('calculates correct context for a model that fits', () => {
    // 24 GB VRAM, 8.99 GB weights → 15.01 GB for KV
    // 15.01 / 0.25 = 60.04 → floor = 60K
    const result = calcMaxContext(mediumModel, 24);
    expect(result).toBe(60);
  });

  it('caps at model max_context_k when plenty of VRAM', () => {
    // 192 GB VRAM, 1.32 GB weights → 190.68 GB for KV
    // 190.68 / 0.031 = 6151K, but max_context_k = 128
    const result = calcMaxContext(smallModel, 192);
    expect(result).toBe(128);
  });

  it('handles fractional VRAM values', () => {
    // 10.5 GB VRAM, 8.99 weights → 1.51 GB for KV
    // 1.51 / 0.25 = 6.04 → floor = 6K
    const result = calcMaxContext(mediumModel, 10.5);
    expect(result).toBe(6);
  });

  it('returns 0 for negative VRAM', () => {
    expect(calcMaxContext(smallModel, -1)).toBe(0);
  });

  it('returns 0 for zero VRAM', () => {
    expect(calcMaxContext(smallModel, 0)).toBe(0);
  });

  it('handles a model with zero kv_per_1k_gb gracefully', () => {
    const zeroCost = { ...smallModel, kv_per_1k_gb: 0 };
    // Should return max_context_k (no KV cost = unlimited context up to model max)
    expect(calcMaxContext(zeroCost, 8)).toBe(128);
  });
});

// ---------------------------------------------------------------------------
// calcTokPerSec
// ---------------------------------------------------------------------------

describe('calcTokPerSec', () => {
  it('returns null when bandwidth is null', () => {
    expect(calcTokPerSec(mediumModel, null)).toBeNull();
  });

  it('returns null when bandwidth is undefined', () => {
    expect(calcTokPerSec(mediumModel, undefined)).toBeNull();
  });

  it('calculates correct tok/s for known bandwidth', () => {
    // 504 GB/s, 8.99 GiB → 9.65 GB + 1.0 = 10.65 GB per token
    // 504 / 10.65 ≈ 47.31 → 47
    const result = calcTokPerSec(mediumModel, 504);
    expect(result).toBe(47);
  });

  it('handles small model with high bandwidth', () => {
    // 1008 GB/s, 1.32 GiB → 1.42 GB + 1.0 = 2.42 GB
    // 1008 / 2.42 ≈ 416.99 → 417
    const result = calcTokPerSec(smallModel, 1008);
    expect(result).toBe(417);
  });

  it('handles large model', () => {
    // 960 GB/s, 43.5 GiB → 46.71 GB + 1.0 = 47.71 GB
    // 960 / 47.71 ≈ 20.12 → 20
    const result = calcTokPerSec(largeModel, 960);
    expect(result).toBe(20);
  });

  it('converts GiB weights to decimal GB before dividing by GB/s bandwidth', () => {
    // weight_gb is GiB (bytes / 2^30); bandwidth is decimal GB/s (10^9 bytes/s)
    expect(GIB_IN_GB).toBe(2 ** 30 / 1e9);
    // A 10 GiB file is 10.737 GB: 1000 GB/s / (10.737 + 1.0) = 85.2 → 85
    // (dividing by the GiB figure directly would say 1000 / 11 = 91, 7% high)
    expect(calcTokPerSec({ weight_gb: 10 }, 1000)).toBe(85);
    // Same for MoE active weights: 2 GiB → 2.147 GB + 1.0 = 3.147 / 1000 = 3.147 ms
    // + 2.5 ms = 5.647 ms → 177 (not (3.0 / 1000 + 2.5 ms) → 182)
    expect(calcTokPerSec({ weight_gb: 20, active_weight_gb: 2 }, 1000)).toBe(177);
    // Llama 3.1 8B Q4_K_M: 4,920,000,000-byte file = 4.58 GiB → back to 4.92 GB:
    // the README's RX 9070 XT check, 640 / 5.92 = 108 tok/s, is unchanged
    expect(calcTokPerSec({ weight_gb: 4.92e9 / 2 ** 30 }, 640)).toBe(108);
  });

  it('uses the documented overhead constant', () => {
    expect(INFERENCE_OVERHEAD_GB).toBe(1.0);
  });

  it('uses the documented MoE per-token overhead constant', () => {
    expect(MOE_TOKEN_OVERHEAD_MS).toBe(2.5);
  });

  it('adds a fixed per-token cost for MoE models', () => {
    // RTX 5090: 1792 GB/s, 1.76 GiB active → 1.89 GB
    // (1.89 + 1.0) / 1792 = 1.613 ms + 2.5 ms = 4.113 ms/token → 243.2 → 243
    // (the old bandwidth-only estimate was 1792 / 2.89 ≈ 620)
    expect(calcTokPerSec(moeModel, 1792)).toBe(243);
  });

  it('stays close to the bandwidth bound for MoE on slow memory', () => {
    // DGX Spark: 273 GB/s → 2.89 / 273 = 10.585 ms + 2.5 ms = 13.085 ms → 76.4 → 76
    expect(calcTokPerSec(moeModel, 273)).toBe(76);
  });

  it('caps MoE speed below 1000 / MOE_TOKEN_OVERHEAD_MS however fast the memory', () => {
    // 1e6 GB/s → 0.003 ms + 2.5 ms = 2.503 ms → 399.5 → 400 (upper bound is 1000 / 2.5 = 400)
    expect(calcTokPerSec(moeModel, 1e6)).toBeLessThanOrEqual(1000 / MOE_TOKEN_OVERHEAD_MS);
  });

  it('still runs MoE faster than a dense model of the same size', () => {
    // dense 20.5 GiB → 22.01 GB at 1792 GB/s: 1792 / 23.01 ≈ 77.9 → 78 vs MoE 243
    const dense = { ...moeModel, active_weight_gb: undefined };
    expect(calcTokPerSec(dense, 1792)).toBe(78);
    expect(calcTokPerSec(moeModel, 1792)).toBeGreaterThan(calcTokPerSec(dense, 1792));
  });

  it('returns 0 for MoE with zero bandwidth', () => {
    // 2.89 / 0 = Infinity → 1 / Infinity = 0
    expect(calcTokPerSec(moeModel, 0)).toBe(0);
  });

  it('leaves dense estimates unchanged', () => {
    // MoE overhead must not apply without active_weight_gb:
    // 8.99 GiB → 9.65 GB; 1008 / 10.65 ≈ 94.6 → 95
    expect(calcTokPerSec(mediumModel, 1008)).toBe(95);
  });
});

// ---------------------------------------------------------------------------
// calcTokPerSec vs published benchmarks (docs/speed-calibration.md)
// ---------------------------------------------------------------------------

/** A benchmark point with decimal-GB sizes, as a model row with GiB sizes (models.json units). */
function toModel(p) {
  return {
    weight_gb: p.gb / GIB_IN_GB,
    ...(p.active_gb != null ? { active_weight_gb: p.active_gb / GIB_IN_GB } : {}),
  };
}

describe('calcTokPerSec against published llama-bench tg128 results', () => {
  // gb / active_gb are the GGUF sizes in decimal GB as docs/speed-calibration.md lists
  // them (active = size × active / total params, as models.json does). They are turned
  // into GiB below, the unit models.json stores. Measured values are llama-bench tg128
  // (tg32 on DGX Spark) from the sources in that doc.
  const points = [
    // MoE
    { name: 'Qwen3 30B-A3B Q4_K_M, RTX 5090', bw: 1792, gb: 18.55, active_gb: 1.82, measured: 276.8 },
    { name: 'gpt-oss 20B MXFP4, RTX 4090', bw: 1008, gb: 12.1, active_gb: 2.08, measured: 225.2 },
    { name: 'gpt-oss 20B MXFP4, RTX 3090', bw: 936, gb: 12.1, active_gb: 2.08, measured: 161.8 },
    { name: 'Qwen3 30B-A3B Q4_K_M, Radeon AI PRO R9700', bw: 640, gb: 18.55, active_gb: 1.82, measured: 183.5 },
    { name: 'gpt-oss 120B MXFP4, DGX Spark', bw: 273, gb: 63.37, active_gb: 2.77, measured: 58.7 },
    { name: 'Qwen3-Coder 30B-A3B Q8_0, DGX Spark', bw: 273, gb: 32.48, active_gb: 3.19, measured: 61.1 },
    // Dense
    { name: 'Llama 2 7B Q4_0, RTX 4090', bw: 1008, gb: 3.82, measured: 186.2 },
    { name: 'Llama 2 7B Q4_0, RTX 3060', bw: 360, gb: 3.82, measured: 75.6 },
    { name: 'Qwen2.5-Coder 7B Q8_0, DGX Spark', bw: 273, gb: 8.1, measured: 29.4 },
  ];

  for (const p of points) {
    it(`${p.name} is within ±35% of ${p.measured} tok/s`, () => {
      // e.g. Qwen3 30B-A3B on a 5090: 1.82 GB (1.695 GiB) active, 2.82 / 1792 = 1.574 ms
      // + 2.5 ms = 4.074 ms → 245 (−11%), the same figure the doc's fit gave
      const predicted = calcTokPerSec(toModel(p), p.bw);
      expect(predicted / p.measured).toBeGreaterThan(0.65);
      expect(predicted / p.measured).toBeLessThan(1.35);
    });
  }
});

// ---------------------------------------------------------------------------
// effectiveBandwidth (Apple Ultra Metal efficiency)
// ---------------------------------------------------------------------------

const m3Ultra = { id: 'm3-ultra', name: 'M3 Ultra', manufacturer: 'Apple', vram_options: [{ vram_gb: 96, bandwidth_gbps: 819 }, { vram_gb: 512, bandwidth_gbps: 819 }] };
const m4Max = { id: 'm4-max', name: 'M4 Max', manufacturer: 'Apple', vram_options: [{ vram_gb: 36, bandwidth_gbps: 410 }, { vram_gb: 128, bandwidth_gbps: 546 }] };
const rtx4090 = { id: 'rtx-4090', name: 'GeForce RTX 4090', manufacturer: 'NVIDIA', vram_gb: 24, bandwidth_gbps: 1008 };

describe('effectiveBandwidth', () => {
  it('uses the documented Apple Ultra efficiency constant', () => {
    expect(APPLE_ULTRA_BANDWIDTH_EFFICIENCY).toBe(0.7);
  });

  it('scales an Apple Ultra memory option by the efficiency factor', () => {
    // 819 GB/s × 0.70 = 573.3 GB/s
    expect(effectiveBandwidth(m3Ultra, m3Ultra.vram_options[0])).toBeCloseTo(573.3);
  });

  it('leaves single-die Apple chips unchanged', () => {
    // M4 Max 128 GB option: 546 GB/s as quoted
    expect(effectiveBandwidth(m4Max, m4Max.vram_options[1])).toBe(546);
  });

  it('leaves discrete GPUs unchanged', () => {
    expect(effectiveBandwidth(rtx4090)).toBe(1008);
  });

  it('returns null when the bandwidth is unknown', () => {
    expect(effectiveBandwidth({ name: 'Mystery', manufacturer: 'NVIDIA', vram_gb: 8 })).toBeNull();
    expect(effectiveBandwidth(m3Ultra, { vram_gb: 96 })).toBeNull();
  });

  it('only treats Apple parts named Ultra as Ultra', () => {
    expect(isAppleUltra(m3Ultra)).toBe(true);
    expect(isAppleUltra(m4Max)).toBe(false);
    expect(isAppleUltra({ name: 'Ultra Card', manufacturer: 'NVIDIA' })).toBe(false);
    expect(isAppleUltra(null)).toBe(false);
  });

  it('matches exactly the Ultra chips in gpus.json', () => {
    const ultras = allGpus.filter(isAppleUltra).map((g) => g.id).sort();
    expect(ultras).toEqual(['m1-ultra', 'm2-ultra', 'm3-ultra', 'm5-ultra']);
  });

  it('passes every non-Ultra GPU in gpus.json through unchanged', () => {
    // NVIDIA, AMD, Intel and single-die Apple speeds must not move
    for (const g of allGpus.filter((x) => !isAppleUltra(x))) {
      if (g.vram_options) {
        for (const o of g.vram_options) expect(effectiveBandwidth(g, o)).toBe(o.bandwidth_gbps ?? null);
      } else {
        expect(effectiveBandwidth(g)).toBe(g.bandwidth_gbps ?? null);
      }
    }
  });

  it('slows an M3 Ultra dense estimate and leaves an M4 Max alone', () => {
    // Llama 3.1 8B Q4_K_M (4.58 GiB → 4.92 GB): M3 Ultra 573.3 / 5.92 ≈ 96.9 → 97
    // (was 819 / 5.92 ≈ 138)
    const llama8b = { weight_gb: 4.58 };
    expect(calcTokPerSec(llama8b, effectiveBandwidth(m3Ultra, m3Ultra.vram_options[0]))).toBe(97);
    // M4 Max 546 GB/s: 546 / 5.92 ≈ 92.3 → 92 (unchanged)
    expect(calcTokPerSec(llama8b, effectiveBandwidth(m4Max, m4Max.vram_options[1]))).toBe(92);
  });

  it('slows an M3 Ultra MoE estimate', () => {
    // Qwen3.5 35B A3B Q4_K_M, 1.76 GiB → 1.89 GB active:
    // 2.89 / 573.3 = 5.041 ms + 2.5 ms = 7.541 ms → 132.6 → 133
    // (was 2.89 / 819 = 3.528 ms + 2.5 ms = 6.028 ms → 166)
    expect(calcTokPerSec(moeModel, effectiveBandwidth(m3Ultra, m3Ultra.vram_options[0]))).toBe(133);
  });
});

describe('gpuConfigs on Apple Ultra', () => {
  it('carries the effective bandwidth for speed and the quoted one for display', () => {
    expect(gpuConfigs(m3Ultra)).toEqual([
      { vram: 96, bandwidth: 819 * APPLE_ULTRA_BANDWIDTH_EFFICIENCY, peakBandwidth: 819, memIdx: 0 },
      { vram: 512, bandwidth: 819 * APPLE_ULTRA_BANDWIDTH_EFFICIENCY, peakBandwidth: 819, memIdx: 1 },
    ]);
  });
});

describe('calcTokPerSec against published Apple Silicon llama-bench results', () => {
  // Recent llama.cpp builds (2026), from docs/speed-calibration.md. bw is the gpus.json
  // figure; effectiveBandwidth applies APPLE_ULTRA_BANDWIDTH_EFFICIENCY to Ultra chips only.
  // gb / active_gb are decimal GB as the doc lists them, turned into GiB by toModel.
  const points = [
    // Single-die: no correction needed
    { name: 'Llama 2 7B Q4_0, M5 Max', gpu: 'M5 Max', bw: 614, gb: 3.82, measured: 119.92 },
    { name: 'Llama 2 7B Q8_0, M5 Pro', gpu: 'M5 Pro', bw: 307, gb: 7.16, measured: 38.92 },
    { name: 'Llama 2 7B F16, M6', gpu: 'M6', bw: 170, gb: 13.48, measured: 11.59 },
    { name: 'gpt-oss 20B MXFP4, M5 Max', gpu: 'M5 Max', bw: 614, gb: 12.1, active_gb: 2.08, measured: 150.75 },
    { name: 'gpt-oss 120B MXFP4, M5 Max', gpu: 'M5 Max', bw: 614, gb: 63.37, active_gb: 2.77, measured: 104.9 },
    // Ultra: corrected
    { name: 'Llama 2 7B Q4_0, M1 Ultra', gpu: 'M1 Ultra', bw: 800, gb: 3.82, measured: 113.79 },
    { name: 'Llama 2 7B Q4_0, M5 Ultra', gpu: 'M5 Ultra', bw: 1200, gb: 3.82, measured: 179.1 },
    // 14.32 GiB (4.5 bits/weight scaled from the models.json Q8_0 size) = 15.38 GB
    { name: 'Qwen3.8 27B Q4_0, M3 Ultra', gpu: 'M3 Ultra', bw: 819, gb: 15.38, measured: 34.97 },
    { name: 'gpt-oss 20B MXFP4, M2 Ultra', gpu: 'M2 Ultra', bw: 800, gb: 12.1, active_gb: 2.08, measured: 137.71 },
    { name: 'Qwen3.5 35B-A3B Q8_0, M3 Ultra', gpu: 'M3 Ultra', bw: 819, gb: 36.89, active_gb: 3.16, measured: 85.5 },
  ];

  for (const p of points) {
    it(`${p.name} is within ±25% of ${p.measured} tok/s`, () => {
      // e.g. Llama 2 7B Q4_0 on an M1 Ultra: 800 × 0.70 = 560 GB/s, 560 / 4.82 ≈ 116 (+2%; was 166, +46%)
      const bw = effectiveBandwidth({ name: p.gpu, manufacturer: 'Apple', bandwidth_gbps: p.bw });
      const predicted = calcTokPerSec(toModel(p), bw);
      expect(predicted / p.measured).toBeGreaterThan(0.75);
      expect(predicted / p.measured).toBeLessThan(1.25);
    });
  }
});

// ---------------------------------------------------------------------------
// calcMultiGpuResources
// ---------------------------------------------------------------------------

describe('calcMultiGpuResources', () => {
  it('returns single GPU values when quantity is 1', () => {
    expect(calcMultiGpuResources(24, 1008, 1)).toEqual({
      vram: 24,
      bandwidth: 1008,
    });
  });

  it('returns single GPU values when quantity is null', () => {
    expect(calcMultiGpuResources(24, 1008, null)).toEqual({
      vram: 24,
      bandwidth: 1008,
    });
  });

  it('doubles VRAM for 2 GPUs', () => {
    // 2 × 24 = 48 GB
    const result = calcMultiGpuResources(24, 1008, 2);
    expect(result.vram).toBe(48);
  });

  it('applies 15% overhead for 2 GPUs (85% efficiency)', () => {
    // 2 × 1008 × 0.85 = 1713.6 → 1714
    const result = calcMultiGpuResources(24, 1008, 2);
    expect(result.bandwidth).toBe(1714);
  });

  it('applies 25% overhead for 3 GPUs (75% efficiency)', () => {
    // 3 × 1008 × 0.75 = 2268
    const result = calcMultiGpuResources(24, 1008, 3);
    expect(result.vram).toBe(72);
    expect(result.bandwidth).toBe(2268);
  });

  it('applies 30% overhead for 4+ GPUs (70% efficiency)', () => {
    // 4 × 1008 × 0.70 = 2822.4 → 2822
    const result = calcMultiGpuResources(24, 1008, 4);
    expect(result.vram).toBe(96);
    expect(result.bandwidth).toBe(2822);
  });

  it('uses 70% efficiency for 8 GPUs too', () => {
    // 8 × 1008 × 0.70 = 5644.8 → 5645
    const result = calcMultiGpuResources(24, 1008, 8);
    expect(result.vram).toBe(192);
    expect(result.bandwidth).toBe(5645);
  });

  it('handles null bandwidth', () => {
    const result = calcMultiGpuResources(24, null, 2);
    expect(result).toEqual({
      vram: 48,
      bandwidth: null,
    });
  });

  it('handles manual VRAM entry with no bandwidth', () => {
    const result = calcMultiGpuResources(16, null, 3);
    expect(result).toEqual({
      vram: 48,
      bandwidth: null,
    });
  });
});

// ---------------------------------------------------------------------------
// qualityTier
// ---------------------------------------------------------------------------

describe('qualityTier', () => {
  it('returns Excellent for score >= 83', () => {
    expect(qualityTier(83)).toEqual({ label: 'Excellent', cls: 'tier-excellent' });
    expect(qualityTier(90)).toEqual({ label: 'Excellent', cls: 'tier-excellent' });
  });

  it('returns Great for score 75–82', () => {
    expect(qualityTier(75)).toEqual({ label: 'Great', cls: 'tier-great' });
    expect(qualityTier(82.9)).toEqual({ label: 'Great', cls: 'tier-great' });
  });

  it('returns Good for score 67–74', () => {
    expect(qualityTier(67)).toEqual({ label: 'Good', cls: 'tier-good' });
    expect(qualityTier(74.9)).toEqual({ label: 'Good', cls: 'tier-good' });
  });

  it('returns Fair for score 55–66', () => {
    expect(qualityTier(55)).toEqual({ label: 'Fair', cls: 'tier-fair' });
    expect(qualityTier(66.9)).toEqual({ label: 'Fair', cls: 'tier-fair' });
  });

  it('returns Basic for score < 55', () => {
    expect(qualityTier(54.9)).toEqual({ label: 'Basic', cls: 'tier-basic' });
    expect(qualityTier(0)).toEqual({ label: 'Basic', cls: 'tier-basic' });
  });
});

// ---------------------------------------------------------------------------
// bucketModels
// ---------------------------------------------------------------------------

describe('bucketModels', () => {
  const models = [smallModel, mediumModel, largeModel];

  it('puts all models in noFit when VRAM is tiny', () => {
    const result = bucketModels(models, 0.5, 500, null, null);
    expect(result.fits).toHaveLength(0);
    expect(result.tight).toHaveLength(0);
    expect(result.noFit).toHaveLength(3);
  });

  it('puts small model in fits with enough VRAM', () => {
    // 8 GB: small model fits well (weight 1.32 + kv = plenty of context)
    // medium model: weight 8.99 + kv 0.25 = 9.24 needed, 8 GB < 9.24 → noFit
    const result = bucketModels(models, 8, 500, null, null);
    expect(result.fits.some((m) => m.id === 'test-small')).toBe(true);
    expect(result.noFit.some((m) => m.id === 'test-large')).toBe(true);
  });

  it('puts model in tight when context < 4K', () => {
    // Medium model: weight 8.99, kv 0.25 per 1K
    // 9.5 GB: 9.5 - 8.99 = 0.51 GB for KV → 0.51/0.25 = 2K context → tight fit
    const result = bucketModels([mediumModel], 9.5, 500, null, null);
    expect(result.tight).toHaveLength(1);
    expect(result.fits).toHaveLength(0);
  });

  it('applies minimum context filter', () => {
    // With 12 GB: medium model gets (12-8.99)/0.25 = 12K context
    // minContextK = 16 → doesn't meet minimum → hidden by the filter, not a tight fit
    const result = bucketModels([mediumModel], 12, 500, 16, null);
    expect(result.filteredOut).toHaveLength(1);
    expect(result.filteredOut[0].hiddenBy).toEqual(['context']);
    expect(result.tight).toHaveLength(0);
    expect(result.fits).toHaveLength(0);
  });

  it('applies minimum speed filter', () => {
    // Medium model with 504 GB/s bandwidth: 504/9.99 ≈ 50 tok/s
    // minTokPerSec = 100 → doesn't meet minimum → hidden by the filter
    const result = bucketModels([mediumModel], 24, 504, null, 100);
    expect(result.filteredOut).toHaveLength(1);
    expect(result.filteredOut[0].hiddenBy).toEqual(['speed']);
    expect(result.tight).toHaveLength(0);
    expect(result.fits).toHaveLength(0);
  });

  it('handles null bandwidth (manual VRAM) gracefully for speed filter', () => {
    // When bandwidth is null and minTokPerSec is set, meetsMinSpeed should
    // still be true (can't evaluate, so don't penalize)
    const result = bucketModels([mediumModel], 24, null, null, 100);
    expect(result.fits).toHaveLength(1);
    expect(result.tight).toHaveLength(0);
  });

  it('sorts fits by MMLU score descending', () => {
    // All three models with 200 GB VRAM → all fit
    const result = bucketModels(models, 200, 1000, null, null);
    expect(result.fits.length).toBeGreaterThan(1);
    for (let i = 1; i < result.fits.length; i++) {
      expect(result.fits[i - 1].mmlu_score).toBeGreaterThanOrEqual(result.fits[i].mmlu_score);
    }
  });

  it('returns empty arrays when model list is empty', () => {
    const result = bucketModels([], 24, 500, null, null);
    expect(result.fits).toHaveLength(0);
    expect(result.tight).toHaveLength(0);
    expect(result.noFit).toHaveLength(0);
  });

  it('uses TIGHT_FIT_CONTEXT_K threshold', () => {
    expect(TIGHT_FIT_CONTEXT_K).toBe(32);
  });

  it('keeps offloading on its own, lower context reserve', () => {
    expect(OFFLOAD_RESERVED_CONTEXT_K).toBe(16);
    expect(OFFLOAD_RESERVED_CONTEXT_K).toBeLessThan(TIGHT_FIT_CONTEXT_K);
  });

  // Feature filtering tests

  it('returns all models in fits when no features required', () => {
    const models = [visionModel, reasoningModel, multiFeatureModel];
    const result = bucketModels(models, 200, 1000, null, null, []);
    expect(result.fits).toHaveLength(3);
    expect(result.tight).toHaveLength(0);
  });

  it('filters to only models with required vision feature', () => {
    const models = [visionModel, reasoningModel, multiFeatureModel];
    const result = bucketModels(models, 200, 1000, null, null, ['vision']);
    // visionModel and multiFeatureModel have vision
    expect(result.fits.map((m) => m.id)).toContain('test-vision');
    expect(result.fits.map((m) => m.id)).toContain('test-multi');
    // reasoningModel is hidden by the filter (missing vision), not moved to tight
    expect(result.filteredOut.map((m) => m.id)).toEqual(['test-reasoning']);
    expect(result.tight).toHaveLength(0);
  });

  it('filters to only models matching all required features', () => {
    const models = [visionModel, reasoningModel, multiFeatureModel];
    // Require both vision and tool_use — only multiFeatureModel has both
    const result = bucketModels(models, 200, 1000, null, null, ['vision', 'tool_use']);
    expect(result.fits).toHaveLength(1);
    expect(result.fits[0].id).toBe('test-multi');
    expect(result.filteredOut).toHaveLength(2);
    expect(result.tight).toHaveLength(0);
  });

  it('hides models without features array when features required', () => {
    // smallModel has no features field
    const result = bucketModels([smallModel], 200, 1000, null, null, ['vision']);
    expect(result.fits).toHaveLength(0);
    expect(result.filteredOut).toHaveLength(1);
    expect(result.filteredOut[0].meetsFeatures).toBe(false);
    expect(result.filteredOut[0].hiddenBy).toEqual(['features']);
  });

  it('sets meetsFeatures true when no features required', () => {
    const result = bucketModels([smallModel], 200, 1000, null, null, []);
    expect(result.fits).toHaveLength(1);
    expect(result.fits[0].meetsFeatures).toBe(true);
  });

  // sortBy benchmark tests

  it('sorts by swe_bench_score when sortBy is swe-bench', () => {
    // All models fit at 200 GB, should be sorted by swe_bench_score descending
    const result = bucketModels([smallModel, mediumModel, largeModel], 200, 1000, null, null, [], 'swe-bench');
    // largeModel: 33.4, mediumModel: 22.6, smallModel: null → null at bottom
    expect(result.fits[0].id).toBe('test-large');
    expect(result.fits[1].id).toBe('test-medium');
    expect(result.fits[2].id).toBe('test-small'); // null score → bottom
  });

  it('puts null swe_bench_score models at bottom when sortBy is swe-bench', () => {
    const modelWithScore = { ...smallModel, id: 'has-score', swe_bench_score: 5.0, mmlu_score: 30 };
    const modelWithoutScore = { ...smallModel, id: 'no-score', swe_bench_score: null, mmlu_score: 90 };
    const result = bucketModels([modelWithoutScore, modelWithScore], 200, 1000, null, null, [], 'swe-bench');
    // Despite lower MMLU, has-score should be above no-score when sorting by SWE-bench
    expect(result.fits[0].id).toBe('has-score');
    expect(result.fits[1].id).toBe('no-score');
  });

  it('uses codingQualityTier when sortBy is swe-bench', () => {
    const result = bucketModels([mediumModel], 200, 1000, null, null, [], 'swe-bench');
    // mediumModel has swe_bench_score = 22.6 → Great tier (>= 22)
    expect(result.fits[0].tier).toEqual({ label: 'Great', cls: 'tier-great' });
  });

  it('uses qualityTier (MMLU) when sortBy is mmlu', () => {
    const result = bucketModels([mediumModel], 200, 1000, null, null, [], 'mmlu');
    // mediumModel has mmlu_score = 79.9 → Great tier (>= 75)
    expect(result.fits[0].tier).toEqual({ label: 'Great', cls: 'tier-great' });
  });

  it('defaults to MMLU sorting when sortBy is omitted', () => {
    const result = bucketModels([smallModel, mediumModel, largeModel], 200, 1000, null, null);
    // Should sort by mmlu_score: largeModel 86.1, mediumModel 79.9, smallModel 49.3
    expect(result.fits[0].id).toBe('test-large');
    expect(result.fits[1].id).toBe('test-medium');
    expect(result.fits[2].id).toBe('test-small');
  });

  it('does not enforce 64K minimum context when sortBy is swe-bench', () => {
    // 24 GB VRAM, medium model: (24 - 8.99) / 0.25 = 60K context
    // Without agentic mode, no 64K enforcement → model fits (60K > 4K tight threshold)
    const result = bucketModels([mediumModel], 24, 500, null, null, [], 'swe-bench');
    expect(result.fits).toHaveLength(1);
    expect(result.tight).toHaveLength(0);
  });

  it('hides a model whose trained context is under the user minContextK', () => {
    // Model max_context_k = 32 can never reach user's requested 64K: a filter, not memory
    const lowCtxModel = { ...mediumModel, id: 'low-ctx', max_context_k: 32 };
    const result = bucketModels([lowCtxModel], 200, 1000, 64, null, []);
    expect(result.noFit).toHaveLength(0);
    expect(result.filteredOut.map((m) => m.id)).toEqual(['low-ctx']);
    expect(result.filteredOut[0].hiddenBy).toEqual(['context']);
  });

  it('hides a model that fails a feature filter even when it does not fit', () => {
    // 4 GB: medium (9.24 GB needed) doesn't fit, and it has no vision
    const result = bucketModels([mediumModel], 4, 500, null, null, ['vision']);
    expect(result.noFit).toHaveLength(0);
    expect(result.filteredOut[0].hiddenBy).toEqual(['features']);
  });

  it('ignores context and speed filters for models that do not run', () => {
    // 4 GB: medium doesn't fit at all; a speed or context minimum says nothing more about it
    const result = bucketModels([mediumModel], 4, 500, 32, 100);
    expect(result.filteredOut).toHaveLength(0);
    expect(result.noFit).toHaveLength(1);
  });

  it('lists every reason a model is hidden', () => {
    // 24 GB, 504 GB/s: medium gets 60K at ~50 tok/s; needs 128K, 100 tok/s and vision
    const result = bucketModels([mediumModel], 24, 504, 128, 100, ['vision']);
    expect(result.filteredOut[0].hiddenBy).toEqual(['features', 'context', 'speed']);
  });

  it('sorts noFit closest first, with the shortfall in GB', () => {
    // 8 GB: medium needs 8.99 + 0.25 = 9.24 → 1.24 over; large needs far more
    const result = bucketModels([largeModel, mediumModel], 8, 500, null, null);
    expect(result.noFit.map((m) => m.id)).toEqual(['test-medium', 'test-large']);
    expect(result.noFit[0].shortfallGB).toBeCloseTo(1.24, 5);
    expect(result.noFit[1].shortfallGB).toBeGreaterThan(result.noFit[0].shortfallGB);
  });

  it('returns an empty filteredOut list when no filters are set', () => {
    const result = bucketModels([smallModel, mediumModel, largeModel], 8, 500, null, null);
    expect(result.filteredOut).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// groupVariants
// ---------------------------------------------------------------------------

describe('groupVariants', () => {
  // Build enriched entries like bucketModels would produce
  const makeEntry = (overrides) => ({
    name: 'Test Model',
    params_b: 8,
    mmlu_score: 70,
    swe_bench_score: null,
    features: [],
    tier: { label: 'Good', cls: 'tier-good' },
    maxCtxK: 64,
    tokPerSec: 50,
    weight_gb: 5,
    quantization: 'Q8_0',
    ...overrides,
  });

  it('groups entries with the same name', () => {
    const models = [
      makeEntry({ quantization: 'Q8_0', weight_gb: 8.5, tokPerSec: 45 }),
      makeEntry({ quantization: 'Q4_K_M', weight_gb: 4.9, tokPerSec: 62 }),
    ];
    const groups = groupVariants(models);
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe('Test Model');
    expect(groups[0].variants).toHaveLength(2);
  });

  it('keeps different models as separate groups', () => {
    const models = [
      makeEntry({ name: 'Model A', quantization: 'Q8_0' }),
      makeEntry({ name: 'Model B', quantization: 'Q8_0' }),
    ];
    const groups = groupVariants(models);
    expect(groups).toHaveLength(2);
    expect(groups[0].name).toBe('Model A');
    expect(groups[1].name).toBe('Model B');
  });

  it('sorts variants within a group by weight_gb ascending', () => {
    const models = [
      makeEntry({ quantization: 'Q8_0', weight_gb: 8.5 }),
      makeEntry({ quantization: 'fp16', weight_gb: 16.0 }),
      makeEntry({ quantization: 'Q4_K_M', weight_gb: 4.9 }),
    ];
    const groups = groupVariants(models);
    expect(groups[0].variants.map((v) => v.quantization)).toEqual(['Q4_K_M', 'Q8_0', 'fp16']);
  });

  it('preserves order of first appearance across groups', () => {
    const models = [
      makeEntry({ name: 'Better Model', mmlu_score: 85 }),
      makeEntry({ name: 'Worse Model', mmlu_score: 60 }),
      makeEntry({ name: 'Better Model', mmlu_score: 85, quantization: 'Q4_K_M', weight_gb: 3 }),
    ];
    const groups = groupVariants(models);
    expect(groups[0].name).toBe('Better Model');
    expect(groups[1].name).toBe('Worse Model');
    expect(groups[0].variants).toHaveLength(2);
  });

  it('copies shared metadata from first entry', () => {
    const models = [
      makeEntry({ params_b: 14, mmlu_score: 79.9, swe_bench_score: 22.6, features: ['tool_use'] }),
    ];
    const groups = groupVariants(models);
    expect(groups[0].params_b).toBe(14);
    expect(groups[0].mmlu_score).toBe(79.9);
    expect(groups[0].swe_bench_score).toBe(22.6);
    expect(groups[0].features).toEqual(['tool_use']);
  });

  it('returns empty array for empty input', () => {
    expect(groupVariants([])).toEqual([]);
  });

  it('handles single variant per model', () => {
    const models = [makeEntry({ name: 'Solo Model' })];
    const groups = groupVariants(models);
    expect(groups).toHaveLength(1);
    expect(groups[0].variants).toHaveLength(1);
  });

  it('defaults swe_bench_score to null when undefined', () => {
    const models = [makeEntry({ swe_bench_score: undefined })];
    const groups = groupVariants(models);
    expect(groups[0].swe_bench_score).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// codingQualityTier
// ---------------------------------------------------------------------------

describe('codingQualityTier', () => {
  it('returns N/A for null score', () => {
    expect(codingQualityTier(null)).toEqual({ label: 'N/A', cls: 'tier-na' });
  });

  it('returns Excellent for score >= 30', () => {
    expect(codingQualityTier(30)).toEqual({ label: 'Excellent', cls: 'tier-excellent' });
    expect(codingQualityTier(45)).toEqual({ label: 'Excellent', cls: 'tier-excellent' });
  });

  it('returns Great for score 22–29', () => {
    expect(codingQualityTier(22)).toEqual({ label: 'Great', cls: 'tier-great' });
    expect(codingQualityTier(29.9)).toEqual({ label: 'Great', cls: 'tier-great' });
  });

  it('returns Good for score 15–21', () => {
    expect(codingQualityTier(15)).toEqual({ label: 'Good', cls: 'tier-good' });
    expect(codingQualityTier(21.9)).toEqual({ label: 'Good', cls: 'tier-good' });
  });

  it('returns Fair for score 8–14', () => {
    expect(codingQualityTier(8)).toEqual({ label: 'Fair', cls: 'tier-fair' });
    expect(codingQualityTier(14.9)).toEqual({ label: 'Fair', cls: 'tier-fair' });
  });

  it('returns Basic for score < 8', () => {
    expect(codingQualityTier(7.9)).toEqual({ label: 'Basic', cls: 'tier-basic' });
    expect(codingQualityTier(0)).toEqual({ label: 'Basic', cls: 'tier-basic' });
  });
});

// ---------------------------------------------------------------------------
// calcMaxContextWithOffload
// ---------------------------------------------------------------------------

describe('calcMaxContextWithOffload', () => {
  it('behaves like calcMaxContext when systemRamGB is null', () => {
    // 24 GB VRAM, 8.99 GB weights → 15.01 / 0.25 = 60K (same as calcMaxContext)
    const result = calcMaxContextWithOffload(mediumModel, 24, null);
    expect(result.maxCtxK).toBe(60);
    expect(result.ramCtxK).toBe(0);
    expect(result.usingSystemRam).toBe(false);
  });

  it('behaves like calcMaxContext when systemRamGB is undefined', () => {
    const result = calcMaxContextWithOffload(mediumModel, 24, undefined);
    expect(result.maxCtxK).toBe(60);
    expect(result.usingSystemRam).toBe(false);
  });

  it('extends context with system RAM', () => {
    // 12 GB VRAM, 8.99 GB weights → VRAM for KV: 3.01 → vramCtxK = 12K
    // 32 GB system RAM → 32 / 0.25 = 128K from RAM
    // Total: 12 + 128 = 140K, capped at max_context_k = 128K
    const result = calcMaxContextWithOffload(mediumModel, 12, 32);
    expect(result.maxCtxK).toBe(128);
    expect(result.vramCtxK).toBe(12);
    expect(result.ramCtxK).toBe(116); // 128 - 12 = 116K from RAM
    expect(result.usingSystemRam).toBe(true);
  });

  it('does not use system RAM when VRAM is sufficient for max context', () => {
    // Small model: 1.32 GB weights, very low KV. 8 GB VRAM → plenty of context
    // vramCtxK = floor((8 - 1.32) / 0.031) = floor(215.48) = 215K, capped at 128K
    const result = calcMaxContextWithOffload(smallModel, 8, 32);
    expect(result.maxCtxK).toBe(128);
    expect(result.ramCtxK).toBe(0);
    expect(result.usingSystemRam).toBe(false);
  });

  it('returns 0 when VRAM is less than model weights', () => {
    const result = calcMaxContextWithOffload(mediumModel, 5, 32);
    expect(result.maxCtxK).toBe(0);
    expect(result.usingSystemRam).toBe(false);
  });

  it('handles zero kv_per_1k_gb gracefully', () => {
    const zeroCost = { ...smallModel, kv_per_1k_gb: 0 };
    const result = calcMaxContextWithOffload(zeroCost, 8, 32);
    expect(result.maxCtxK).toBe(128);
    expect(result.usingSystemRam).toBe(false);
  });

  it('limits extension to what system RAM can provide', () => {
    // 10 GB VRAM, 8.99 weights → 1.01 GB for KV → vramCtxK = 4K
    // 2 GB system RAM → 2 / 0.25 = 8K from RAM
    // Total: 4 + 8 = 12K (under model max 128K)
    const result = calcMaxContextWithOffload(mediumModel, 10, 2);
    expect(result.maxCtxK).toBe(12);
    expect(result.vramCtxK).toBe(4);
    expect(result.ramCtxK).toBe(8);
    expect(result.usingSystemRam).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// calcOffloadConfig
// ---------------------------------------------------------------------------

describe('calcOffloadConfig', () => {
  it('returns feasible with 0 offload when model fits in VRAM', () => {
    // 24 GB VRAM, 8.99 GB weights → fits (8.99 < 24 - 1.0)
    const result = calcOffloadConfig(mediumModel, 24, 32);
    expect(result.feasible).toBe(true);
    expect(result.offloadRatio).toBe(0);
    expect(result.ramWeightGB).toBe(0);
  });

  it('offloads enough weights to keep OFFLOAD_RESERVED_CONTEXT_K (16K) of KV cache on the GPU', () => {
    // 8 GB VRAM − (1.0 overhead + 0.122 × 16K = 1.952 KV) → 5.048 GB for weights
    // 8.54 GB weights → 3.492 GB overflow → offloadRatio = 3.492/8.54 ≈ 0.409
    const result = calcOffloadConfig(offloadModel, 8, 32);
    expect(result.feasible).toBe(true);
    expect(result.gpuWeightGB).toBeCloseTo(5.048, 3);
    expect(result.ramWeightGB).toBeCloseTo(3.492, 3);
    expect(result.offloadRatio).toBeCloseTo(0.409, 3);
  });

  it('returns infeasible when offload ratio exceeds 50%', () => {
    // 8 GB VRAM − (1.0 + 0.25 × 16K = 4) → 3 GB for weights, 5.99 GB to offload
    // offloadRatio = 5.99/8.99 = 0.67 → exceeds MAX_OFFLOAD_RATIO
    const result = calcOffloadConfig(mediumModel, 8, 32);
    expect(result.feasible).toBe(false);
    expect(MAX_OFFLOAD_RATIO).toBe(0.5);
  });

  it('returns infeasible when system RAM is null', () => {
    const result = calcOffloadConfig(offloadModel, 8, null);
    expect(result.feasible).toBe(false);
  });

  it('returns infeasible when system RAM is insufficient', () => {
    // 8 GB VRAM → 3.492 GB overflow, but only 3 GB system RAM
    const result = calcOffloadConfig(offloadModel, 8, 3);
    expect(result.feasible).toBe(false);
  });

  it('calculates correct estimated layers', () => {
    // offloadModel: 32 layers, offloadRatio ≈ 0.409 → round(13.1) = 13
    const result = calcOffloadConfig(offloadModel, 8, 32);
    expect(result.estimatedLayers).toBe(13);
  });

  it('handles 0 VRAM', () => {
    const result = calcOffloadConfig(smallModel, 0, 32);
    // 0 VRAM → available = -1, ramWeightGB = 1.32 - 0 = 1.32
    // offloadRatio = 1.32/1.32 = 1.0 → exceeds MAX_OFFLOAD_RATIO
    expect(result.feasible).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// calcOffloadPenalty
// ---------------------------------------------------------------------------

describe('calcOffloadPenalty', () => {
  it('returns 0 penalty for 0 offload ratio', () => {
    const result = calcOffloadPenalty(0, 500);
    expect(result.penaltyPercent).toBe(0);
    expect(result.speedMultiplier).toBe(1.0);
  });

  it('returns positive penalty for positive offload ratio', () => {
    const result = calcOffloadPenalty(0.25, 500);
    expect(result.penaltyPercent).toBeGreaterThan(0);
    expect(result.speedMultiplier).toBeLessThan(1.0);
  });

  it('applies lower penalty for low-bandwidth GPUs', () => {
    const lowBw = calcOffloadPenalty(0.3, 300);
    const highBw = calcOffloadPenalty(0.3, 800);
    expect(lowBw.penaltyPercent).toBeLessThan(highBw.penaltyPercent);
  });

  it('caps penalty at 50%', () => {
    const result = calcOffloadPenalty(0.5, 1000);
    expect(result.penaltyPercent).toBeLessThanOrEqual(50);
    expect(result.speedMultiplier).toBeGreaterThanOrEqual(0.5);
  });

  it('handles null bandwidth (uses full penalty)', () => {
    const result = calcOffloadPenalty(0.3, null);
    expect(result.penaltyPercent).toBeGreaterThan(0);
  });

  it('penalty increases with offload ratio', () => {
    const low = calcOffloadPenalty(0.1, 500);
    const high = calcOffloadPenalty(0.4, 500);
    expect(high.penaltyPercent).toBeGreaterThan(low.penaltyPercent);
  });
});

// ---------------------------------------------------------------------------
// bucketModels with systemRamGB (offloading)
// ---------------------------------------------------------------------------

describe('bucketModels with offloading', () => {
  const models = [smallModel, mediumModel, largeModel];

  it('behaves identically when systemRamGB is null', () => {
    const without = bucketModels(models, 8, 500, null, null, [], 'mmlu', null);
    const withNull = bucketModels(models, 8, 500, null, null, [], 'mmlu');
    expect(without.fits.length).toBe(withNull.fits.length);
    expect(without.tight.length).toBe(withNull.tight.length);
    expect(without.noFit.length).toBe(withNull.noFit.length);
  });

  it('moves offloadable models from noFit to tight', () => {
    // offloadModel (8.54 GB) on 8 GB VRAM without RAM → noFit
    const noRam = bucketModels([offloadModel], 8, 272, null, null, [], 'mmlu', null);
    expect(noRam.noFit.some((m) => m.id === 'test-offload')).toBe(true);

    // With 32 GB system RAM → tight (offloadable, ~41% offload)
    const withRam = bucketModels([offloadModel], 8, 272, null, null, [], 'mmlu', 32);
    expect(withRam.tight.some((m) => m.id === 'test-offload')).toBe(true);
    expect(withRam.noFit.some((m) => m.id === 'test-offload')).toBe(false);
  });

  it('gives offloaded models the 16K context reserved on the GPU (OFFLOAD_RESERVED_CONTEXT_K)', () => {
    // RTX 4060 (8 GB) + 32 GB RAM: previously the weights took all but the
    // overhead, leaving 0K context
    const result = bucketModels([offloadModel], 8, 272, null, null, [], 'mmlu', 32);
    expect(result.tight[0].maxCtxK).toBe(16);
  });

  it('keeps models in noFit when offload ratio exceeds 50%', () => {
    // largeModel (43.5 GB) on 44 GB: available = 44 - (1.0 + 1.25 × 16K) = 23,
    // overflow = 20.5, ratio = 20.5/43.5 ≈ 0.47 → feasible with enough RAM
    const result = bucketModels([largeModel], 44, 500, null, null, [], 'mmlu', 64);
    expect(result.tight.some((m) => m.id === 'test-large')).toBe(true);

    // On 40 GB → available = 19, overflow = 24.5, ratio ≈ 0.563 → infeasible
    const result2 = bucketModels([largeModel], 40, 500, null, null, [], 'mmlu', 64);
    expect(result2.noFit.some((m) => m.id === 'test-large')).toBe(true);
  });

  it('enriches offloaded models with offloadInfo', () => {
    const result = bucketModels([offloadModel], 8, 272, null, null, [], 'mmlu', 32);
    const m = result.tight.find((m) => m.id === 'test-offload');
    expect(m.offloadInfo).not.toBeNull();
    expect(m.offloadInfo.type).toBe('weights');
    expect(m.offloadInfo.offloadRatio).toBeGreaterThan(0);
    expect(m.offloadInfo.penaltyPercent).toBeGreaterThan(0);
  });

  it('extends context with system RAM for models that fit', () => {
    // smallModel (1.32 GB) on 2 GB VRAM: vramCtxK = floor((2-1.32)/0.031) = 21K
    // With 32 GB system RAM: extends to 128K (model max)
    const result = bucketModels([smallModel], 2, 500, null, null, [], 'mmlu', 32);
    const m = result.fits[0];
    expect(m.maxCtxK).toBe(128);
    expect(m.ctxInfo).not.toBeNull();
    expect(m.ctxInfo.ramCtxK).toBeGreaterThan(0);
  });

  it('does not add ctxInfo when no RAM extension needed', () => {
    // smallModel on 8 GB → already gets 128K (max) in VRAM alone
    const result = bucketModels([smallModel], 8, 500, null, null, [], 'mmlu', 32);
    const m = result.fits[0];
    expect(m.ctxInfo).toBeNull();
  });

  it('applies speed penalty for offloaded models', () => {
    // offloadModel: tok/s = round(500 / (8.54 + 1.0)) = 52
    const noRam = bucketModels([offloadModel], 24, 500, null, null, [], 'mmlu', null);
    const fullSpeed = noRam.fits[0].tokPerSec;

    // With offloading on 8 GB VRAM
    const withRam = bucketModels([offloadModel], 8, 500, null, null, [], 'mmlu', 32);
    const offloadSpeed = withRam.tight[0].tokPerSec;

    expect(offloadSpeed).toBeLessThan(fullSpeed);
  });

  it('offloaded models never go to fits (always tight)', () => {
    // Even with no context/speed filters, offloaded models stay in tight
    const result = bucketModels([offloadModel], 8, 272, null, null, [], 'mmlu', 32);
    expect(result.fits.some((m) => m.id === 'test-offload')).toBe(false);
    expect(result.tight.some((m) => m.id === 'test-offload')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Landing-page helpers
// ---------------------------------------------------------------------------

describe('calcVramForContext', () => {
  it('adds KV cache for the requested context', () => {
    // 8.99 GB weights + 0.25 × 32K = 16.99 GB
    expect(calcVramForContext(mediumModel, 32)).toBeCloseTo(16.99);
  });

  it('caps context at the model max', () => {
    // 1.32 + 0.031 × 128 (not 1000) = 5.288 GB
    expect(calcVramForContext(smallModel, 1000)).toBeCloseTo(5.288);
  });
});

describe('gpuConfigs', () => {
  it('returns a single config for fixed-VRAM GPUs', () => {
    expect(gpuConfigs({ vram_gb: 8, bandwidth_gbps: 272 })).toEqual([{ vram: 8, bandwidth: 272, peakBandwidth: 272, memIdx: null }]);
  });

  it('sorts vram_options ascending and keeps original indices', () => {
    const gpu = { vram_options: [{ vram_gb: 64, bandwidth_gbps: 400 }, { vram_gb: 32, bandwidth_gbps: 400 }] };
    expect(gpuConfigs(gpu)).toEqual([
      { vram: 32, bandwidth: 400, peakBandwidth: 400, memIdx: 1 },
      { vram: 64, bandwidth: 400, peakBandwidth: 400, memIdx: 0 },
    ]);
  });
});

const mediumQ4 = { ...mediumModel, id: 'test-medium-q4', quantization: 'Q4_K_M', weight_gb: 4.9 };

describe('topModelsByScore', () => {
  it('returns one variant per model, highest precision, best score first', () => {
    // 96 GB: Test Large leaves 52.5 / 1.25 = 42K → runs well, so it leads on MMLU
    const { fits } = bucketModels([smallModel, mediumModel, mediumQ4, largeModel], 96, 1000, null, null);
    const top = topModelsByScore(fits, 'mmlu_score', 2);
    expect(top.map((m) => m.name)).toEqual(['Test Large', 'Test Medium']);
    expect(top[1].id).toBe('test-medium');
  });

  it('skips models without a score', () => {
    const { fits } = bucketModels([smallModel, mediumModel], 24, 1000, null, null);
    expect(topModelsByScore(fits, 'swe_bench_score').map((m) => m.name)).toEqual(['Test Medium']);
  });

  it('returns an empty list for an empty bucket', () => {
    expect(topModelsByScore([], 'mmlu_score')).toEqual([]);
  });
});

describe('bestVariantFor', () => {
  it('picks the highest-precision variant that runs well', () => {
    // 18 GB: Q8 (8.99 GB) leaves 9.01 / 0.25 = 36K context → fits
    const best = bestVariantFor([mediumModel, mediumQ4], 18, 500);
    expect(best.status).toBe('fits');
    expect(best.variant.id).toBe('test-medium');
  });

  it('falls back to a smaller variant when the larger does not fit', () => {
    // 14 GB: Q8 (8.99 GB) leaves 5.01 / 0.25 = 20K → only tight; Q4 (4.9 GB) → 36K → fits
    expect(bestVariantFor([mediumModel, mediumQ4], 14, 500).variant.id).toBe('test-medium-q4');
  });

  it('reports tight when only a tight fit exists', () => {
    // 5.5 GB: Q4 leaves 0.6 / 0.25 = 2K context → tight
    expect(bestVariantFor([mediumModel, mediumQ4], 5.5, 500).status).toBe('tight');
  });

  it('returns null when nothing fits', () => {
    expect(bestVariantFor([largeModel], 8, 500)).toBeNull();
  });
});

describe('gpusForModel', () => {
  const gpus = [
    { id: 'small', vram_gb: 4, bandwidth_gbps: 200 },
    { id: 'mid', vram_gb: 12, bandwidth_gbps: 500 },
    { id: 'apple', vram_options: [{ vram_gb: 8, bandwidth_gbps: 100 }, { vram_gb: 16, bandwidth_gbps: 100 }] },
  ];

  it('omits GPUs that cannot run the model', () => {
    expect(gpusForModel([mediumModel, mediumQ4], gpus).map((r) => r.gpu.id)).toEqual(['mid', 'apple']);
  });

  it('uses the smallest memory config that runs the model well', () => {
    // 8 GB gives Q4 only 3.1 / 0.25 = 12K (tight); 16 GB gives 44K
    const apple = gpusForModel([mediumModel, mediumQ4], gpus).find((r) => r.gpu.id === 'apple');
    expect(apple.config.memIdx).toBe(1);
    expect(apple.status).toBe('fits');
  });
});

describe('summarizeResults', () => {
  it('counts each model once, at its best status', () => {
    // 14 GB: mediumQ4 runs well (36K) but mediumModel Q8 gets only 20K (tight), so
    // Test Medium counts only as fits; largeModel does not fit
    const r = bucketModels([smallModel, mediumModel, mediumQ4, largeModel], 14, 500, null, null);
    const s = summarizeResults(r);
    expect(s.counts).toEqual({ fits: 2, tight: 0, noFit: 1, filteredOut: 0 });
    expect(s.runs).toBe(2);
    expect(s.total).toBe(3);
  });

  it('counts models hidden by a filter separately', () => {
    // 200 GB, vision required: none of the three has vision, so all are hidden
    const s = summarizeResults(bucketModels([smallModel, mediumModel, mediumQ4], 200, 1000, null, null, ['vision']));
    expect(s.counts).toEqual({ fits: 0, tight: 0, noFit: 0, filteredOut: 2 });
    expect(s.total).toBe(2);
  });

  it('picks highlights from models that run well', () => {
    // 96 GB: Test Large gets 42K → runs well
    const r = bucketModels([smallModel, mediumModel, mediumQ4, largeModel], 96, 1000, null, null);
    const s = summarizeResults(r);
    expect(s.bestGeneral.name).toBe('Test Large');
    expect(s.bestCoding.name).toBe('Test Large');
    expect(s.largest.name).toBe('Test Large');
    // Highest-precision variant of Test Medium is the Q8
    expect(summarizeResults(bucketModels([mediumModel, mediumQ4], 24, 1000, null, null)).largest.id).toBe('test-medium');
  });

  it('uses the fastest variant for fastest', () => {
    // Both Test Medium variants run well at 24 GB; Q4 (4.9 GB) is faster than Q8
    expect(summarizeResults(bucketModels([mediumModel, mediumQ4], 24, 1000, null, null)).fastest.id).toBe('test-medium-q4');
  });

  it('picks an MoE model as fastest using the calibrated MoE speed', () => {
    // 32 GB, 1792 GB/s: moeModel ≈ 243 tok/s vs mediumModel 1792 / (9.65 + 1.0) ≈ 168
    const s = summarizeResults(bucketModels([mediumModel, moeModel], 32, 1792, null, null));
    expect(s.fastest.id).toBe('test-moe');
    expect(s.fastest.tokPerSec).toBe(243);
  });

  it('only considers good-quality models for fastest', () => {
    // smallModel (MMLU 49.3) is faster but below the Good tier
    expect(smallModel.mmlu_score).toBeLessThan(GOOD_QUALITY_MMLU);
    const s = summarizeResults(bucketModels([smallModel, mediumQ4], 24, 1000, null, null));
    expect(s.fastest.name).toBe('Test Medium');
  });

  it('returns null highlights when nothing runs well', () => {
    const s = summarizeResults(bucketModels([largeModel], 8, 500, null, null));
    expect(s).toMatchObject({ counts: { fits: 0, tight: 0, noFit: 1, filteredOut: 0 }, bestGeneral: null, largest: null, fastest: null });
  });

  it('leaves fastest null without bandwidth', () => {
    expect(summarizeResults(bucketModels([mediumModel], 24, null, null, null)).fastest).toBeNull();
  });
});

describe('groupByBestStatus', () => {
  it('lists each model once, under its best status', () => {
    // 14 GB: Test Medium Q4 runs well (36K), its Q8 is only tight (20K); Test Large does not fit at all
    const g = groupByBestStatus(bucketModels([smallModel, mediumModel, mediumQ4, largeModel], 14, 500, null, null));
    expect(g.fits.map((m) => m.name).sort()).toEqual(['Test Medium', 'Test Small']);
    expect(g.tight).toEqual([]);
    expect(g.noFit.map((m) => m.name)).toEqual(['Test Large']);
  });

  it('keeps worse variants on the card as otherVariants, tagged with their status', () => {
    // A lighter KV cache (0.05 GB per 1K), so one GPU can run the Q4 well and not load the Q8.
    // 9 GB: Q4 leaves 4.1 / 0.05 = 82K → fits; Q8 leaves 0.01 / 0.05 = 0K → doesn't fit
    const lightQ8 = { ...mediumModel, kv_per_1k_gb: 0.05 };
    const lightQ4 = { ...mediumQ4, kv_per_1k_gb: 0.05 };
    const g = groupByBestStatus(bucketModels([lightQ8, lightQ4], 9, 500, null, null));
    const medium = g.fits[0];
    expect(medium.variants.map((v) => v.id)).toEqual(['test-medium-q4']);
    expect(medium.otherVariants.map((v) => [v.id, v.status])).toEqual([['test-medium', 'noFit']]);
  });

  it('tags tight variants of a model that runs well', () => {
    // 14 GB: Q4 (4.9 GB) leaves 9.1 / 0.25 = 36K → fits; Q8 (8.99 GB) leaves 5.01 / 0.25 = 20K → tight
    const g = groupByBestStatus(bucketModels([mediumModel, mediumQ4], 14, 500, null, null));
    expect(g.fits[0].otherVariants.map((v) => [v.id, v.status])).toEqual([['test-medium', 'tight']]);
    expect(g.tight).toEqual([]);
  });

  it('gives models with a single status no otherVariants', () => {
    const g = groupByBestStatus(bucketModels([smallModel], 8, 500, null, null));
    expect(g.fits[0].otherVariants).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Upgrade suggestions
// ---------------------------------------------------------------------------

const shopGpus = [
  { id: 'cheap-8', manufacturer: 'Intel', vram_gb: 8, bandwidth_gbps: 400, msrp_usd: 179 },
  { id: 'mid-12', manufacturer: 'Intel', vram_gb: 12, bandwidth_gbps: 456, msrp_usd: 249 },
  { id: 'mid-12-pricey', manufacturer: 'NVIDIA', vram_gb: 12, bandwidth_gbps: 504, msrp_usd: 549 },
  { id: 'big-16', manufacturer: 'AMD', vram_gb: 16, bandwidth_gbps: 640, msrp_usd: 599 },
  { id: 'huge-24', manufacturer: 'NVIDIA', vram_gb: 24, bandwidth_gbps: 1008, msrp_usd: 1599 },
  { id: 'no-price', manufacturer: 'NVIDIA', vram_gb: 48, bandwidth_gbps: 960, msrp_usd: null },
  { id: 'mac', manufacturer: 'Apple', vram_options: [{ vram_gb: 64, bandwidth_gbps: 400 }], msrp_usd: 1999 },
];

describe('cheapestGpusFor', () => {
  it('ranks buyable GPUs that run the smallest quantization well by MSRP', () => {
    // Test Medium Q4 (4.9 GB): 12 GB leaves 7.1 / 0.25 = 28K (only tight); 16 GB leaves 44K
    const picks = cheapestGpusFor([mediumModel, mediumQ4], shopGpus);
    expect(picks.map((p) => p.gpu.id)).toEqual(['big-16', 'huge-24']);
    // tok/s is for the smallest quantization: 4.9 GiB → 5.26 GB; round(640 / 6.26) = 102
    expect(picks[0].tokPerSec).toBe(102);
    // By MSRP among those that run it well: smallModel runs well on all five priced cards
    expect(cheapestGpusFor([smallModel], shopGpus).map((p) => p.gpu.id)).toEqual(['cheap-8', 'mid-12', 'mid-12-pricey']);
  });

  it('skips Apple, GPUs without an MSRP, and GPUs that only fit tightly', () => {
    // Test Large (43.5 GB) fits nothing here except the unpriced 48 GB card and the Mac
    expect(cheapestGpusFor([largeModel], shopGpus)).toEqual([]);
  });

  it('only suggests GPUs with more VRAM than the current one when asked', () => {
    const picks = cheapestGpusFor([mediumQ4], shopGpus, { minVramExclusive: 12 });
    expect(picks.map((p) => p.gpu.id)).toEqual(['big-16', 'huge-24']);
  });

  it('respects the limit', () => {
    expect(cheapestGpusFor([smallModel], shopGpus, { limit: 1 })).toHaveLength(1);
  });
});

describe('upgradeOptionsFor', () => {
  it('picks the cheapest GPU at each of the next VRAM tiers', () => {
    const from8 = upgradeOptionsFor(shopGpus[0], shopGpus);
    expect(from8.map((g) => g.id)).toEqual(['mid-12', 'big-16']);
  });

  it('needs at least MIN_UPGRADE_VRAM_GB more VRAM', () => {
    const gpus = [...shopGpus, { id: 'side-10', manufacturer: 'Intel', vram_gb: 8 + MIN_UPGRADE_VRAM_GB - 2, bandwidth_gbps: 380, msrp_usd: 199 }];
    expect(upgradeOptionsFor(shopGpus[0], gpus).map((g) => g.id)).not.toContain('side-10');
  });

  it('skips a tier when more VRAM costs the same or less', () => {
    const gpus = [...shopGpus, { id: 'bargain-20', manufacturer: 'AMD', vram_gb: 20, bandwidth_gbps: 800, msrp_usd: 549 }];
    // big-16 at $599 is beaten by bargain-20 at $549
    expect(upgradeOptionsFor(shopGpus[0], gpus).map((g) => g.id)).toEqual(['mid-12', 'bargain-20']);
  });

  it('measures from the largest memory option of multi-config chips', () => {
    expect(upgradeOptionsFor(shopGpus.at(-1), shopGpus)).toEqual([]);
  });
});

describe('upgradeGainsFor', () => {
  const models = [smallModel, mediumModel, largeModel];

  it('counts the models each upgrade adds, leaving out upgrades that add none', () => {
    // 8 GB: only Test Small runs well. 12 GB: Test Medium has 3.01 / 0.25 = 12K (tight), so no gain.
    // 24 GB: 15.01 / 0.25 = 60K → runs well, one more. upgradeOptionsFor(limit 2) stops at 16 GB,
    // where it has 7.01 / 0.25 = 28K (tight), so from 8 GB nothing is gained
    expect(upgradeGainsFor(models, shopGpus, { vram: 8, bandwidth: 400 })).toEqual([]);
    const from12 = upgradeGainsFor(models, shopGpus, { vram: 12, bandwidth: 456 });
    expect(from12.map((u) => [u.gpu.id, u.runsWell, u.gain])).toEqual([['huge-24', 2, 1]]);
  });

  it('applies the same filters to both sides', () => {
    // 24 GB gives Test Medium 60K: under a 64K minimum it adds nothing
    expect(upgradeGainsFor(models, shopGpus, { vram: 12, bandwidth: 456 }, { minContextK: 64 })).toEqual([]);
  });

  it('ignores a speed filter while the speed now is unknown (VRAM entered by hand)', () => {
    expect(upgradeGainsFor(models, shopGpus, { vram: 12 }, { minTokPerSec: 5000 }).map((u) => u.gain)).toEqual([1]);
    expect(upgradeGainsFor(models, shopGpus, { vram: 12, bandwidth: 456 }, { minTokPerSec: 5000 })).toEqual([]);
  });

  it('suggests nothing without VRAM or above the largest card', () => {
    expect(upgradeGainsFor(models, shopGpus, { vram: null })).toEqual([]);
    expect(upgradeGainsFor(models, shopGpus, { vram: 24, bandwidth: 1008 })).toEqual([]);
    expect(upgradeGainsFor([], shopGpus, { vram: 12 })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Hidden by filters, almost fits, top pick
// ---------------------------------------------------------------------------

describe('groupByBestStatus with filters', () => {
  it('lists a model that runs but fails a filter as hidden, not as almost fitting', () => {
    // 10 GB, 64K minimum: mediumQ4 runs with (10 - 4.9) / 0.25 = 20K and the Q8 with
    // (10 - 8.99) / 0.25 = 4K, both under 64K, so the model is hidden by the context
    // filter; largeModel doesn't fit at all
    const r = bucketModels([mediumModel, mediumQ4, largeModel], 10, 500, 64, null);
    const g = groupByBestStatus(r);
    expect(g.filteredOut.map((m) => m.name)).toEqual(['Test Medium']);
    expect(g.noFit.map((m) => m.name)).toEqual(['Test Large']);
    expect(g.tight).toEqual([]);
  });

  it('keeps a model under runs well when only its other variant is hidden', () => {
    // 24 GB at 504 GB/s, 60 tok/s minimum: Q4 ≈ 504 / (4.9 × 1.0737 + 1) ≈ 80 tok/s runs well,
    // Q8 ≈ 504 / (8.99 × 1.0737 + 1) ≈ 48 tok/s is hidden by the speed filter
    const g = groupByBestStatus(bucketModels([mediumModel, mediumQ4], 24, 504, null, 60));
    expect(g.fits.map((m) => m.name)).toEqual(['Test Medium']);
    expect(g.fits[0].otherVariants.map((v) => [v.id, v.status])).toEqual([['test-medium', 'filteredOut']]);
    expect(g.filteredOut).toEqual([]);
  });
});

describe('shortfallGB', () => {
  it('is the weights plus 1K of KV cache minus the VRAM', () => {
    // medium: 8.99 + 0.25 = 9.24 GB needed on 8 GB → 1.24 GB short
    expect(shortfallGB(mediumModel, 8)).toBeCloseTo(1.24, 5);
  });

  it('is 0 when it fits', () => {
    expect(shortfallGB(mediumModel, 24)).toBe(0);
  });
});

describe('splitAlmostFits', () => {
  it('keeps models within 2× the memory as almost fitting, closest first', () => {
    expect(ALMOST_FITS_FACTOR).toBe(2);
    // 8 GB: medium needs 9.24 GB (≤ 16) → near; large needs more than 16 → far
    const { noFit } = groupByBestStatus(bucketModels([largeModel, mediumModel, smallModel], 8, 500, null, null));
    const { near, far } = splitAlmostFits(noFit, 8);
    expect(near.map((g) => g.name)).toEqual(['Test Medium']);
    expect(far.map((g) => g.name)).toEqual(['Test Large']);
  });

  it('uses the smallest variant of each model', () => {
    // 4 GB: mediumQ4 needs 4.9 + 0.25 = 5.15 GB (≤ 8) even though the Q8 needs 9.24
    const { noFit } = groupByBestStatus(bucketModels([mediumModel, mediumQ4], 4, 500, null, null));
    expect(splitAlmostFits(noFit, 4).near.map((g) => g.name)).toEqual(['Test Medium']);
  });

  it('handles an empty list', () => {
    expect(splitAlmostFits([], 8)).toEqual({ near: [], far: [] });
  });
});

describe('topPick', () => {
  // Dense test models with 128K trained context and 0.05 GB of KV per 1K
  const mk = (name, weight_gb, mmlu_score, mmlu_kind, extra = {}) => ({
    id: name.toLowerCase().replace(/ /g, '-'), name, params_b: weight_gb * 1.7, quantization: 'Q4_K_M', weight_gb,
    kv_per_1k_gb: 0.05, max_context_k: 128, layers: 32, mmlu_score, mmlu_kind, swe_bench_score: null, features: [], ...extra,
  });
  const proNine = mk('Pro Nine', 5.6, 82.5, 'pro');
  const oldEight = mk('Old Eight', 4.6, 86, 'original');
  const bigPro = mk('Big Pro', 14, 86, 'pro');
  const midPro = mk('Mid Pro', 9, 84, 'pro');
  const tinyPro = mk('Tiny Pro', 3, 60, 'pro');
  const pick = (models, vram, bandwidth, opts = {}) =>
    topPick(bucketModels(models, vram, bandwidth, null, null, [], opts.sortBy), { bandwidthKnown: bandwidth != null, ...opts });

  it('uses a 20 tok/s threshold and a pool of 3', () => {
    expect(TOP_PICK_MIN_TOK_PER_SEC).toBe(20);
    expect(TOP_PICK_FALLBACK_POOL).toBe(3);
  });

  it('ranks MMLU-Pro above original MMLU, whatever the numbers', () => {
    // 8 GB, 272 GB/s: both run well and fast (Pro Nine ≈ 272 / (5.6 × 1.0737 + 1) ≈ 39 tok/s,
    // Old Eight ≈ 46 tok/s); Old Eight's 86 is original MMLU, so it isn't comparable
    const r = pick([oldEight, proNine], 8, 272);
    expect(r.entry.name).toBe('Pro Nine');
    expect(r.reason).toBe('fast');
  });

  it('prefers a model reaching 20 tok/s over a better, slower one', () => {
    // 24 GB, 200 GB/s: Big Pro ≈ 200 / (14 × 1.0737 + 1) ≈ 12 tok/s; Pro Nine ≈ 29 tok/s
    const r = pick([bigPro, proNine], 24, 200);
    expect(r.entry.name).toBe('Pro Nine');
    expect(r.entry.tokPerSec).toBeGreaterThanOrEqual(TOP_PICK_MIN_TOK_PER_SEC);
  });

  it('breaks quality ties by speed', () => {
    // Same score: the lighter one is faster
    const twin = mk('Twin', 4, 82.5, 'pro');
    expect(pick([proNine, twin], 24, 400).entry.name).toBe('Twin');
  });

  it('takes the fastest of the 3 best when nothing reaches 20 tok/s', () => {
    // 24 GB, 60 GB/s: Big Pro ≈ 4, Mid Pro ≈ 6, Pro Nine ≈ 9, Tiny Pro ≈ 14 tok/s.
    // The 3 best by score are Big (86), Mid (84), Nine (82.5); Nine is the fastest of them.
    // Tiny Pro is faster still but 4th by score.
    const r = pick([bigPro, midPro, proNine, tinyPro], 24, 60);
    expect(r.entry.name).toBe('Pro Nine');
    expect(r.reason).toBe('fastest-of-best');
  });

  it('takes the best score when speed is unknown (manual VRAM), ties to more context', () => {
    // 12 GB, no bandwidth: Big Pro doesn't fit; Mid Pro (84) beats Pro Nine (82.5)
    expect(pick([bigPro, midPro, proNine], 12, null)).toEqual({ entry: expect.objectContaining({ name: 'Mid Pro' }), reason: 'best' });
    // Same score: Pro Nine gets (12 - 5.6) / 0.05 = 128K (capped), a 9 GB twin only 60K
    const heavyTwin = mk('Heavy Twin', 9, 82.5, 'pro');
    expect(pick([heavyTwin, proNine], 12, null).entry.name).toBe('Pro Nine');
  });

  it('runs the variant that keeps 20 tok/s, else the one with the most context', () => {
    const q8 = mk('Pro Nine', 10.4, 82.5, 'pro', { id: 'pro-nine-q8', quantization: 'Q8_0' });
    // 24 GB, 250 GB/s: Q4 ≈ 250 / 7.01 ≈ 36 tok/s, Q8 ≈ 250 / 12.17 ≈ 21 tok/s: both fast and
    // both at the full 128K, so the higher-precision Q8 wins
    expect(pick([proNine, q8], 24, 250).entry.quantization).toBe('Q8_0');
    // 24 GB, 200 GB/s: Q8 ≈ 16 tok/s is under 20, so the Q4 (≈ 29)
    expect(pick([proNine, q8], 24, 200).entry.quantization).toBe('Q4_K_M');
    // 12 GB, unknown speed: Q4 gets 128K, Q8 only (12 - 10.4) / 0.05 = 32K
    expect(pick([proNine, q8], 12, null).entry.quantization).toBe('Q4_K_M');
  });

  it('ranks rows with no score after scored ones', () => {
    const unscored = mk('Unscored', 2, null, null);
    expect(pick([unscored, tinyPro], 24, 1000).entry.name).toBe('Tiny Pro');
  });

  it('follows SWE-bench Verified when sorting for coding', () => {
    const coder = mk('Coder', 5, 70, 'pro', { swe_bench_score: 40 });
    expect(pick([proNine, coder], 24, 1000, { sortBy: 'swe-bench' }).entry.name).toBe('Coder');
    expect(pick([proNine, coder], 24, 1000).entry.name).toBe('Pro Nine');
  });

  it('only considers models that run well', () => {
    // 6 GB: Pro Nine gets (6 - 5.6) / 0.05 = 8K, a tight fit, so Tiny Pro is the pick
    expect(pick([proNine, tinyPro], 6, 1000).entry.name).toBe('Tiny Pro');
  });

  it('returns null when nothing runs well', () => {
    expect(pick([bigPro], 8, 500)).toBeNull();
    expect(topPick({ fits: [] })).toBeNull();
  });
});
