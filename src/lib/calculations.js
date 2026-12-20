/**
 * Shared calculation functions for model-GPU compatibility.
 *
 * These are pure functions with no side effects, extracted here so they
 * can be unit-tested independently of the Svelte component layer.
 */

/**
 * Additional memory overhead for inference engine internals (activations,
 * scratch buffers, etc.). Empirically derived from real-world benchmarks
 * on consumer GPUs using llama.cpp-based engines.
 *
 * Units: in the speed formula this is decimal GB (10^9 bytes) of extra
 * traffic per token, because it was fitted against GGUF sizes in decimal GB
 * (README §4, docs/speed-calibration.md). In the memory-fit maths it is a
 * reserve in GiB, next to weight_gb and VRAM. The two readings differ by
 * 0.07, well inside the constant's own uncertainty, so one value serves both.
 */
export const INFERENCE_OVERHEAD_GB = 1.0;

/**
 * Decimal gigabytes per GiB: 2^30 / 10^9.
 *
 * `weight_gb` and `active_weight_gb` are GiB (bytes / 2^30), because they are
 * compared with GPU memory, which is sized in binary units (a "24 GB" card
 * holds 24 GiB). Memory bandwidth is quoted in decimal GB/s (10^9 bytes/s).
 * The speed estimate divides one by the other, so it converts the weights to
 * decimal GB first; without this, every speed would be 7.4% optimistic.
 */
export const GIB_IN_GB = 1.073741824;

/**
 * Models with less than this usable context (in K tokens) are a "tight fit"
 * regardless of other criteria. Raised from 16K on 2026-11-29: most current
 * models reason before answering, and a few thousand thinking tokens per
 * reply fill 16K within a few turns. 32K holds a real chat or a document;
 * coding and agents need more, which the use-case filter asks for.
 */
export const TIGHT_FIT_CONTEXT_K = 32;

/**
 * Context (K tokens) of KV cache an offloaded model keeps on the GPU. Offloading
 * is always a tight fit, so this is the least that's still usable, not the
 * runs-well bar: it stayed at 16K when TIGHT_FIT_CONTEXT_K went to 32K, so
 * raising that bar didn't drop offload options (an 8B Q8 on an 8 GB card
 * would need 64% of its weights in RAM to keep 32K, over MAX_OFFLOAD_RATIO).
 */
export const OFFLOAD_RESERVED_CONTEXT_K = 16;

/**
 * Calculate effective VRAM and bandwidth for multi-GPU setups.
 * VRAM pools additively, but bandwidth has communication overhead.
 *
 * @param {number} vram - Single GPU VRAM in GB
 * @param {number|null} bandwidth - Single GPU bandwidth in GB/s (null if unknown)
 * @param {number} quantity - Number of identical GPUs (1-8)
 * @returns {{ vram: number, bandwidth: number|null }}
 */
export function calcMultiGpuResources(vram, bandwidth, quantity) {
  if (quantity === 1 || quantity == null) {
    return { vram, bandwidth };
  }

  // VRAM pools linearly
  const totalVram = vram * quantity;

  // Bandwidth has communication overhead
  if (bandwidth == null) {
    return { vram: totalVram, bandwidth: null };
  }

  // Communication efficiency decreases with more GPUs
  const efficiency = quantity === 2 ? 0.85 : (quantity === 3 ? 0.75 : 0.70);
  const effectiveBandwidth = Math.round(bandwidth * quantity * efficiency);

  return { vram: totalVram, bandwidth: effectiveBandwidth };
}

/**
 * For a given model and user VRAM, calculate the max context (in K tokens)
 * that fits. Capped at the model's trained max_context_k.
 *
 * @param {{ weight_gb: number, kv_per_1k_gb: number, max_context_k: number }} model
 * @param {number} userVram  Available VRAM in GB
 * @returns {number} Max context in K tokens (0 if model doesn't fit)
 */
export function calcMaxContext(model, userVram) {
  const availableForKv = userVram - model.weight_gb;
  if (availableForKv <= 0) return 0;
  if (model.kv_per_1k_gb <= 0) return model.max_context_k;
  const maxTokensK = availableForKv / model.kv_per_1k_gb;
  return Math.min(Math.floor(maxTokensK), model.max_context_k);
}

/**
 * Fixed per-token decode cost of a sparse MoE model, in milliseconds, on top
 * of the time to stream its active weights.
 *
 * MoE decode in llama.cpp does far more than read the active experts: each
 * token runs the router, top-k selection, one small matmul per selected expert
 * and the gather/scatter around them, plus the shared attention and output
 * layers, which `active_weight_gb` (total weights scaled by active/total
 * params) undercounts. Those costs barely shrink as bandwidth grows, so they
 * show up as a near-constant time per token, not as extra gigabytes. Without
 * it, an RTX 5090 is predicted at ~650 tok/s for a 3B-active model that
 * benchmarks at ~280.
 *
 * Fitted (least squares on log error) to 26 published llama-bench tg128
 * results across NVIDIA, AMD and Apple hardware; leave-one-GPU-out fits stay
 * within 2.3–2.8 ms. The fit used decimal-GB sizes, and refitting after the
 * GiB/GB unit correction (Nov 2026) gives 2.52 ms, so it is unchanged.
 * Method and sources: docs/speed-calibration.md.
 */
export const MOE_TOKEN_OVERHEAD_MS = 2.5;

/**
 * Estimate decode tokens/sec from memory bandwidth.
 * During autoregressive generation, every token requires reading all weights
 * plus additional memory for KV cache reads, activations, and engine overhead.
 *
 * Dense:  tok/s ≈ bandwidth / (weight_gb × GIB_IN_GB + INFERENCE_OVERHEAD_GB)
 *
 * For sparse MoE models (those with active_weight_gb), only the active expert
 * weights are streamed per token, but routing and per-expert kernels add a
 * fixed time per token (MOE_TOKEN_OVERHEAD_MS), so:
 *
 * MoE:    seconds/token ≈ (active_weight_gb × GIB_IN_GB + INFERENCE_OVERHEAD_GB) / bandwidth
 *                          + MOE_TOKEN_OVERHEAD_MS / 1000
 *
 * Bytes per token are in decimal GB to match bandwidth in decimal GB/s:
 * weights are stored in GiB (see GIB_IN_GB), the overhead is already decimal.
 * VRAM still holds all weights; only the speed estimate uses the active subset.
 *
 * @param {{ weight_gb: number, active_weight_gb?: number }} model  Sizes in GiB
 * @param {number|null} bandwidth  Memory bandwidth in decimal GB/s, or null if unknown
 * @returns {number|null} Estimated tokens per second, or null if bandwidth unknown
 */
export function calcTokPerSec(model, bandwidth) {
  if (bandwidth == null) return null;
  if (model.active_weight_gb == null) {
    return Math.round(bandwidth / (model.weight_gb * GIB_IN_GB + INFERENCE_OVERHEAD_GB));
  }
  const secondsPerToken =
    (model.active_weight_gb * GIB_IN_GB + INFERENCE_OVERHEAD_GB) / bandwidth + MOE_TOKEN_OVERHEAD_MS / 1000;
  return Math.round(1 / secondsPerToken);
}

/**
 * Share of quoted memory bandwidth that llama.cpp's Metal backend turns into
 * decode speed on Apple's dual-die Ultra chips (M1–M5 Ultra).
 *
 * On recent llama.cpp builds (2026), single-die Apple chips (M5, M5 Pro,
 * M5 Max, M6, and an M2/M3 Max at 400 GB/s) land within ~2% of the
 * bandwidth formula for dense models, so they need no correction. Ultra chips
 * join two dies with UltraFusion and run 25–70% below it: their peak
 * bandwidth is the sum of both dies, which a single decode stream doesn't
 * reach. Fitted (least squares on log error) to 17 Ultra llama-bench results
 * on M1, M2, M3 and M5 Ultra; leave-one-chip-out fits stay within 0.67–0.74.
 * Refitting after the GiB/GB unit correction (Nov 2026) gives 0.70 again.
 * Method and sources: docs/speed-calibration.md.
 */
export const APPLE_ULTRA_BANDWIDTH_EFFICIENCY = 0.7;

/**
 * Whether a GPU is one of Apple's dual-die Ultra chips.
 * @param {{ manufacturer?: string, name?: string }} gpu
 * @returns {boolean}
 */
export function isAppleUltra(gpu) {
  return gpu?.manufacturer === 'Apple' && /\bUltra\b/.test(gpu.name ?? '');
}

/**
 * The bandwidth to feed the speed estimate for a GPU (or one of its memory
 * options): its quoted bandwidth, scaled by APPLE_ULTRA_BANDWIDTH_EFFICIENCY
 * on Apple Ultra chips. Every place that turns a selected GPU into a
 * bandwidth goes through this, so NVIDIA, AMD, Intel and single-die Apple
 * figures are passed through unchanged. Manually entered VRAM has no vendor
 * and no bandwidth, so it never comes here.
 *
 * @param {{ manufacturer?: string, name?: string, bandwidth_gbps?: number }} gpu
 * @param {{ bandwidth_gbps?: number }|null} [option]  A vram_options entry, for unified-memory GPUs
 * @returns {number|null} GB/s, or null if the bandwidth is unknown
 */
export function effectiveBandwidth(gpu, option = null) {
  const peak = (option ?? gpu)?.bandwidth_gbps ?? null;
  if (peak == null) return null;
  return isAppleUltra(gpu) ? peak * APPLE_ULTRA_BANDWIDTH_EFFICIENCY : peak;
}

/**
 * Maximum weight-offload ratio we consider practical. Beyond this the
 * model is too slow to be useful and goes into "doesn't fit".
 */
export const MAX_OFFLOAD_RATIO = 0.5;

/**
 * Calculate the max context (in K tokens) when system RAM can be used
 * to extend the KV cache beyond what VRAM alone supports.
 *
 * When systemRamGB is null/undefined, behaves identically to calcMaxContext().
 *
 * @param {{ weight_gb: number, kv_per_1k_gb: number, max_context_k: number }} model
 * @param {number} vram  Available VRAM in GB
 * @param {number|null} systemRamGB  System RAM available for KV overflow (null = VRAM-only)
 * @returns {{ maxCtxK: number, vramCtxK: number, ramCtxK: number, usingSystemRam: boolean }}
 */
export function calcMaxContextWithOffload(model, vram, systemRamGB) {
  const availableForKv = vram - model.weight_gb;
  if (availableForKv <= 0) return { maxCtxK: 0, vramCtxK: 0, ramCtxK: 0, usingSystemRam: false };
  if (model.kv_per_1k_gb <= 0) {
    return { maxCtxK: model.max_context_k, vramCtxK: model.max_context_k, ramCtxK: 0, usingSystemRam: false };
  }

  const vramCtxK = Math.floor(availableForKv / model.kv_per_1k_gb);

  if (systemRamGB == null) {
    // VRAM-only: same as calcMaxContext
    const capped = Math.min(vramCtxK, model.max_context_k);
    return { maxCtxK: capped, vramCtxK: capped, ramCtxK: 0, usingSystemRam: false };
  }

  const ramCtxK = Math.floor(systemRamGB / model.kv_per_1k_gb);
  const totalCtxK = Math.min(vramCtxK + ramCtxK, model.max_context_k);
  const actualRamCtxK = totalCtxK - Math.min(vramCtxK, totalCtxK);

  return {
    maxCtxK: totalCtxK,
    vramCtxK: Math.min(vramCtxK, totalCtxK),
    ramCtxK: actualRamCtxK,
    usingSystemRam: actualRamCtxK > 0,
  };
}

/** KV cache size in GB for a context (in K tokens), capped at the model's max context. */
function calcKvGB(model, contextK) {
  return model.kv_per_1k_gb * Math.min(contextK, model.max_context_k);
}

/**
 * Calculate how much of a model's weights must be offloaded to system RAM
 * when the model doesn't fully fit in VRAM.
 *
 * Enough layers are offloaded to leave OFFLOAD_RESERVED_CONTEXT_K of KV cache
 * on the GPU, since a model with no room for context can't run.
 *
 * Returns feasible: false when offloading is not possible (no system RAM,
 * >50% offload ratio, or insufficient system RAM).
 *
 * @param {{ weight_gb: number, layers: number }} model
 * @param {number} vram  Available VRAM in GB
 * @param {number|null} systemRamGB  System RAM available (null = no offloading)
 * @returns {{ feasible: boolean, gpuWeightGB?: number, ramWeightGB?: number, offloadRatio?: number, estimatedLayers?: number }}
 */
export function calcOffloadConfig(model, vram, systemRamGB) {
  // Model fits entirely on GPU — no offloading needed
  if (model.weight_gb <= vram - INFERENCE_OVERHEAD_GB) {
    return { feasible: true, gpuWeightGB: model.weight_gb, ramWeightGB: 0, offloadRatio: 0, estimatedLayers: 0 };
  }

  // Offload enough layers to keep OFFLOAD_RESERVED_CONTEXT_K of KV cache + overhead on the GPU
  const reserveForKV = INFERENCE_OVERHEAD_GB + calcKvGB(model, OFFLOAD_RESERVED_CONTEXT_K);
  const availableForWeights = vram - reserveForKV;

  // Can't offload without system RAM
  if (systemRamGB == null) return { feasible: false };

  const ramWeightGB = model.weight_gb - Math.max(availableForWeights, 0);
  const offloadRatio = ramWeightGB / model.weight_gb;

  // Too much offload is impractical, or not enough system RAM
  if (offloadRatio > MAX_OFFLOAD_RATIO || ramWeightGB > systemRamGB) {
    return { feasible: false };
  }

  return {
    feasible: true,
    gpuWeightGB: Math.max(availableForWeights, 0),
    ramWeightGB,
    offloadRatio,
    estimatedLayers: Math.round(offloadRatio * (model.layers ?? 0)),
  };
}

/**
 * Estimate the performance penalty from weight offloading.
 *
 * Based on empirical data from NEO, OFFMATE, and llama.cpp benchmarks:
 * - Base penalty scales linearly from ~15% at low offload to ~50% at max offload
 * - Lower-bandwidth GPUs see relatively less penalty (smaller gap between
 *   GPU memory and system RAM speeds)
 *
 * @param {number} offloadRatio  Fraction of weights offloaded (0–0.5)
 * @param {number|null} bandwidth  GPU memory bandwidth in GB/s (null if unknown)
 * @returns {{ penaltyPercent: number, speedMultiplier: number }}
 */
export function calcOffloadPenalty(offloadRatio, bandwidth) {
  if (offloadRatio <= 0) return { penaltyPercent: 0, speedMultiplier: 1.0 };

  // Base penalty: 15% at minimal offload, scaling to 50% at max
  let penalty = 0.15 + offloadRatio * 0.70;

  // Bandwidth adjustment: weaker GPUs (<400 GB/s) see ~20% less penalty
  if (bandwidth != null) {
    if (bandwidth < 400) {
      penalty *= 0.80;
    } else if (bandwidth < 700) {
      penalty *= 0.90;
    }
    // High-end GPUs (700+) use full penalty
  }

  penalty = Math.min(penalty, 0.50);

  return {
    penaltyPercent: Math.round(penalty * 100),
    speedMultiplier: 1 - penalty,
  };
}

/** Minimum MMLU score for the "Good" quality tier. */
export const GOOD_QUALITY_MMLU = 67;

/**
 * Quality tier based on MMLU score.
 * @param {number} score  MMLU score
 * @returns {{ label: string, cls: string }}
 */
export function qualityTier(score) {
  if (score >= 83) return { label: 'Excellent', cls: 'tier-excellent' };
  if (score >= 75) return { label: 'Great', cls: 'tier-great' };
  if (score >= GOOD_QUALITY_MMLU) return { label: 'Good', cls: 'tier-good' };
  if (score >= 55) return { label: 'Fair', cls: 'tier-fair' };
  return { label: 'Basic', cls: 'tier-basic' };
}

/**
 * Quality tier based on SWE-bench Verified score (% resolved).
 * SWE-bench ranges ~0–50% for local models, so thresholds are different from MMLU.
 * @param {number|null} score  SWE-bench score (null if unavailable)
 * @returns {{ label: string, cls: string }}
 */
export function codingQualityTier(score) {
  if (score == null) return { label: 'N/A', cls: 'tier-na' };
  if (score >= 30) return { label: 'Excellent', cls: 'tier-excellent' };
  if (score >= 22) return { label: 'Great', cls: 'tier-great' };
  if (score >= 15) return { label: 'Good', cls: 'tier-good' };
  if (score >= 8) return { label: 'Fair', cls: 'tier-fair' };
  return { label: 'Basic', cls: 'tier-basic' };
}

/**
 * Compare function for sorting by a score field (descending).
 * Null scores always sort to the bottom.
 * @param {number|null} a
 * @param {number|null} b
 * @returns {number}
 */
function compareScores(a, b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return b - a;
}

/**
 * Bucket a list of models into "fits", "tight", "noFit" and "filteredOut" categories
 * based on available VRAM and optional minimum-context / minimum-speed /
 * required-features filters.
 * Results are sorted by the selected benchmark (descending), with context/weight as tiebreakers.
 *
 * When systemRamGB is provided:
 * - Models that don't fit in VRAM may be moved to "tight" via weight offloading
 * - Models that fit but have limited context get extended context via KV-cache overflow
 * - Enriched entries gain offloadInfo for UI display
 *
 * When sortBy is 'swe-bench':
 * - Models are sorted by swe_bench_score instead of mmlu_score
 * - Quality tier uses codingQualityTier() thresholds
 * - Models without swe_bench_score sort to the bottom
 *
 * @param {Array} allModels       Full list of model objects
 * @param {number} vram           Available VRAM in GB
 * @param {number|null} bandwidth Memory bandwidth in GB/s (null if unknown)
 * @param {number|null} minContextK  Minimum required context in K tokens (null = any)
 * @param {number|null} minTokPerSec Minimum required tok/s (null = any)
 * @param {string[]} requiredFeatures  Features the model must support (empty = any)
 * @param {string} sortBy  Benchmark to sort by: 'mmlu' (default) or 'swe-bench'
 * @param {number|null} systemRamGB  System RAM for offloading (null = VRAM-only)
 * @returns {{ fits: Array, tight: Array, noFit: Array, filteredOut: Array }}
 *   filteredOut: entries that fail a filter the user set (features, context,
 *   speed), each with `hiddenBy` naming them; they are hidden rather than
 *   shown as a tight fit. noFit entries carry `shortfallGB` and come closest first.
 */
export function bucketModels(allModels, vram, bandwidth, minContextK, minTokPerSec, requiredFeatures = [], sortBy = 'mmlu', systemRamGB = null) {
  const effectiveMinCtx = minContextK;

  const entries = allModels.map((m) => {
    // Check if model weights fit in VRAM (basic check)
    const totalAtMinCtx = m.weight_gb + m.kv_per_1k_gb; // 1K min context
    const fitsInVram = vram >= totalAtMinCtx;

    // Try weight offloading if model doesn't fit in VRAM
    let offloadInfo = null;
    let weightsAvailable = fitsInVram; // Can we run this model at all?

    if (!fitsInVram && systemRamGB != null) {
      const offload = calcOffloadConfig(m, vram, systemRamGB);
      if (offload.feasible && offload.offloadRatio > 0) {
        const penalty = calcOffloadPenalty(offload.offloadRatio, bandwidth);
        offloadInfo = {
          type: 'weights',
          gpuWeightGB: offload.gpuWeightGB,
          ramWeightGB: offload.ramWeightGB,
          offloadRatio: offload.offloadRatio,
          estimatedLayers: offload.estimatedLayers,
          penaltyPercent: penalty.penaltyPercent,
          speedMultiplier: penalty.speedMultiplier,
        };
        weightsAvailable = true;
      }
    }

    // Calculate context — use system RAM for KV overflow when available
    let maxCtxK;
    let ctxInfo = null;

    if (weightsAvailable && !offloadInfo && systemRamGB != null) {
      // Model fits on GPU, potentially extend context with system RAM
      const extended = calcMaxContextWithOffload(m, vram, systemRamGB);
      maxCtxK = extended.maxCtxK;
      if (extended.usingSystemRam) {
        ctxInfo = {
          vramCtxK: extended.vramCtxK,
          ramCtxK: extended.ramCtxK,
        };
      }
    } else if (offloadInfo) {
      // Weight offloading: context on the VRAM calcOffloadConfig kept free for KV
      // (epsilon so float error doesn't floor the reserved context down by 1K)
      const vramForKv = Math.max(vram - offloadInfo.gpuWeightGB - INFERENCE_OVERHEAD_GB, 0);
      maxCtxK = m.kv_per_1k_gb > 0
        ? Math.min(Math.floor(vramForKv / m.kv_per_1k_gb + 1e-9), m.max_context_k)
        : m.max_context_k;
    } else {
      maxCtxK = calcMaxContext(m, vram);
    }

    // Model architecturally can't support the required context (regardless of VRAM)
    const modelSupportsCtx = effectiveMinCtx != null ? m.max_context_k >= effectiveMinCtx : true;
    const meetsMinCtx = effectiveMinCtx != null ? maxCtxK >= effectiveMinCtx : true;

    // Speed: apply offload penalty if applicable
    let tokPerSec = calcTokPerSec(m, bandwidth);
    if (tokPerSec != null && offloadInfo) {
      tokPerSec = Math.round(tokPerSec * offloadInfo.speedMultiplier);
    }
    const meetsMinSpeed = minTokPerSec != null && tokPerSec != null ? tokPerSec >= minTokPerSec : true;

    const modelFeatures = m.features ?? [];
    const meetsFeatures = requiredFeatures.length > 0
      ? requiredFeatures.every((f) => modelFeatures.includes(f))
      : true;
    const tier = sortBy === 'swe-bench'
      ? codingQualityTier(m.swe_bench_score ?? null)
      : qualityTier(m.mmlu_score);
    return {
      ...m,
      maxCtxK,
      fitsAtAll: weightsAvailable,
      meetsMinCtx,
      meetsMinSpeed,
      meetsFeatures,
      modelSupportsCtx,
      tokPerSec,
      tier,
      offloadInfo,
      ctxInfo,
    };
  });

  const fits = [];
  const tight = [];
  const noFit = [];
  const filteredOut = [];

  for (const e of entries) {
    const runs = e.fitsAtAll && e.maxCtxK > 0; // no room for any KV cache means it can't actually run
    // Filters the user set that this entry fails. Features and the model's
    // trained context hide it whatever the memory; the context and speed it
    // would get here only matter when it runs at all.
    const hiddenBy = [];
    if (!e.meetsFeatures) hiddenBy.push('features');
    if (!e.modelSupportsCtx || (runs && !e.meetsMinCtx)) hiddenBy.push('context');
    if (runs && !e.meetsMinSpeed) hiddenBy.push('speed');

    if (hiddenBy.length > 0) {
      filteredOut.push({ ...e, hiddenBy });
    } else if (!runs) {
      noFit.push({ ...e, shortfallGB: shortfallGB(e, vram) });
    } else if (e.offloadInfo) {
      // Weight offloading always goes to tight fit (never "runs well")
      tight.push(e);
    } else if (e.maxCtxK < TIGHT_FIT_CONTEXT_K) {
      // Less than TIGHT_FIT_CONTEXT_K of context is a tight fit regardless
      tight.push(e);
    } else {
      fits.push(e);
    }
  }

  // Runs well / tight / hidden: by the selected benchmark (descending, nulls
  // last), then by context. Doesn't fit: closest first, i.e. the smallest
  // shortfall, then by the benchmark.
  const scoreKey = sortBy === 'swe-bench' ? 'swe_bench_score' : 'mmlu_score';
  const byQuality = (a, b) => compareScores(a[scoreKey], b[scoreKey]) || b.maxCtxK - a.maxCtxK;
  fits.sort(byQuality);
  tight.sort(byQuality);
  filteredOut.sort(byQuality);
  noFit.sort((a, b) => a.shortfallGB - b.shortfallGB || compareScores(a[scoreKey], b[scoreKey]) || a.weight_gb - b.weight_gb);

  return { fits, tight, noFit, filteredOut };
}

/**
 * How much more memory a model needs than the user has, in GB: its weights
 * plus 1K of KV cache (the least it runs with) minus the VRAM. 0 when the
 * weights fit but there is no room left for context.
 *
 * @param {{ weight_gb: number, kv_per_1k_gb: number }} model
 * @param {number} vram
 * @returns {number}
 */
export function shortfallGB(model, vram) {
  return Math.max(model.weight_gb + model.kv_per_1k_gb - vram, 0);
}

/**
 * "Almost fits" covers models that need at most this many times the user's
 * memory; the rest of the doesn't-fit list sits behind "show all".
 */
export const ALMOST_FITS_FACTOR = 2;

/**
 * Split grouped doesn't-fit models (closest first, as bucketModels sorts
 * them) into those within ALMOST_FITS_FACTOR × the user's memory and the rest.
 * A model's need is its smallest variant's weights plus 1K of KV cache.
 *
 * @param {Array<{ variants: Array }>} groups  groupByBestStatus().noFit
 * @param {number} vram
 * @returns {{ near: Array, far: Array }}
 */
export function splitAlmostFits(groups, vram) {
  const near = [];
  const far = [];
  for (const g of groups) {
    const need = Math.min(...g.variants.map((v) => v.weight_gb + v.kv_per_1k_gb));
    (need <= vram * ALMOST_FITS_FACTOR ? near : far).push(g);
  }
  return { near, far };
}

/**
 * Group an array of enriched model entries by base model name.
 * Variants of the same model (different quantizations) are collapsed
 * into a single group with shared metadata shown once.
 *
 * Preserves the order of first appearance (i.e. the sorted order from
 * bucketModels). Variants within each group are sorted by weight_gb
 * ascending (smallest / most quantized first).
 *
 * @param {Array} models  Enriched model entries (output of bucketModels bucket)
 * @returns {Array<{ name: string, params_b: number, tier: object, mmlu_score: number, swe_bench_score: number|null, features: string[], variants: Array }>}
 */
export function groupVariants(models) {
  const groups = [];
  const seen = new Map();

  for (const m of models) {
    if (seen.has(m.name)) {
      seen.get(m.name).variants.push(m);
    } else {
      const group = {
        name: m.name,
        params_b: m.params_b,
        tier: m.tier,
        mmlu_score: m.mmlu_score,
        swe_bench_score: m.swe_bench_score ?? null,
        features: m.features ?? [],
        variants: [m],
      };
      groups.push(group);
      seen.set(m.name, group);
    }
  }

  // Sort variants within each group by weight ascending (smallest quant first)
  for (const g of groups) {
    g.variants.sort((a, b) => a.weight_gb - b.weight_gb);
  }

  return groups;
}

/**
 * VRAM needed to hold a model's weights plus KV cache for a given context.
 * The context is capped at the model's trained max_context_k.
 *
 * @param {{ weight_gb: number, kv_per_1k_gb: number, max_context_k: number }} model
 * @param {number} contextK  Context length in K tokens
 * @returns {number} VRAM in GB
 */
export function calcVramForContext(model, contextK) {
  return model.weight_gb + calcKvGB(model, contextK);
}

/**
 * Expand a GPU into its memory configurations, smallest first.
 * Single-config GPUs return one entry with memIdx null; GPUs with
 * vram_options (Apple Silicon, Strix Halo) return one per option, keeping
 * the original index so it can be used as the `mem` URL param.
 *
 * `bandwidth` is the effective figure for speed estimates (see
 * effectiveBandwidth); `peakBandwidth` is the quoted spec, for display.
 *
 * @param {{ vram_gb?: number, bandwidth_gbps?: number, vram_options?: Array<{ vram_gb: number, bandwidth_gbps: number }> }} gpu
 * @returns {Array<{ vram: number, bandwidth: number|null, peakBandwidth: number|null, memIdx: number|null }>}
 */
export function gpuConfigs(gpu) {
  if (!gpu.vram_options) {
    return [{ vram: gpu.vram_gb, bandwidth: effectiveBandwidth(gpu), peakBandwidth: gpu.bandwidth_gbps ?? null, memIdx: null }];
  }
  return gpu.vram_options
    .map((o, memIdx) => ({ vram: o.vram_gb, bandwidth: effectiveBandwidth(gpu, o), peakBandwidth: o.bandwidth_gbps ?? null, memIdx }))
    .sort((a, b) => a.vram - b.vram);
}

/** Pick the variant with the largest weights (highest-precision quantization). */
function largestVariant(list) {
  return list.reduce((best, v) => (best == null || v.weight_gb > best.weight_gb ? v : best), null);
}

/**
 * Pick the top N distinct models from a bucket of enriched entries by a
 * benchmark score. Models without a score are skipped. For each model the
 * highest-precision variant in the bucket is returned.
 *
 * @param {Array} entries  Enriched entries (e.g. bucketModels().fits)
 * @param {'mmlu_score'|'swe_bench_score'} scoreKey
 * @param {number} n  Maximum number of models to return
 * @returns {Array} Enriched entries, one per model name, best score first
 */
export function topModelsByScore(entries, scoreKey, n = 3) {
  const byName = new Map();
  for (const e of entries) {
    if (e[scoreKey] == null) continue;
    byName.set(e.name, largestVariant([byName.get(e.name), e].filter(Boolean)));
  }
  return [...byName.values()]
    .sort((a, b) => b[scoreKey] - a[scoreKey] || a.name.localeCompare(b.name))
    .slice(0, n);
}

/**
 * Find the best way to run one model (all its quantization variants) on
 * given hardware: the highest-precision variant that runs well, otherwise
 * the highest-precision variant that is a tight fit.
 *
 * @param {Array} variants  Model objects sharing a name
 * @param {number} vram
 * @param {number|null} bandwidth
 * @returns {{ status: 'fits'|'tight', variant: object }|null} null if no variant fits
 */
export function bestVariantFor(variants, vram, bandwidth) {
  const { fits, tight } = bucketModels(variants, vram, bandwidth, null, null);
  if (fits.length > 0) return { status: 'fits', variant: largestVariant(fits) };
  if (tight.length > 0) return { status: 'tight', variant: largestVariant(tight) };
  return null;
}

/**
 * List the GPUs that can run a model. For GPUs with several memory
 * configurations, the smallest configuration that runs it well is used
 * (falling back to the smallest tight fit).
 *
 * @param {Array} variants  Model objects sharing a name
 * @param {Array} gpus  GPU objects from gpus.json
 * @returns {Array<{ gpu: object, config: object, status: 'fits'|'tight', variant: object }>}
 *   In gpus.json order; GPUs that can't run any variant are omitted.
 */
export function gpusForModel(variants, gpus) {
  const out = [];
  for (const gpu of gpus) {
    let tightMatch = null;
    let match = null;
    for (const config of gpuConfigs(gpu)) {
      const best = bestVariantFor(variants, config.vram, config.bandwidth);
      if (best?.status === 'fits') { match = { gpu, config, ...best }; break; }
      if (best && !tightMatch) tightMatch = { gpu, config, ...best };
    }
    match ??= tightMatch;
    if (match) out.push(match);
  }
  return out;
}

/**
 * Group bucketModels() output so each model appears exactly once, under the
 * best status any of its variants reaches: fits > tight > filteredOut > noFit.
 * (A model that runs but is hidden by a filter ranks above one that doesn't
 * fit, so it is listed as hidden rather than as almost fitting.)
 *
 * A model listed under "fits" keeps its fitting variants in `variants`; its
 * variants from worse buckets move to `otherVariants`, each tagged with its
 * own `status`, so the UI can still show them (dimmed) on the same card.
 * Group order follows the sorted order of each bucket.
 *
 * @param {{ fits: Array, tight: Array, noFit: Array, filteredOut?: Array }} results
 * @returns {{ fits: Array, tight: Array, filteredOut: Array, noFit: Array }} groupVariants()-style
 *   groups, each with an extra `otherVariants` array (smallest weights first)
 */
export function groupByBestStatus({ fits, tight, noFit, filteredOut = [] }) {
  const buckets = { fits, tight, filteredOut, noFit };
  const best = new Map();
  for (const [status, list] of Object.entries(buckets)) {
    for (const e of list) if (!best.has(e.name)) best.set(e.name, status);
  }

  const others = new Map();
  for (const [status, list] of Object.entries(buckets)) {
    for (const e of list) {
      if (best.get(e.name) === status) continue;
      if (!others.has(e.name)) others.set(e.name, []);
      others.get(e.name).push({ ...e, status });
    }
  }

  const grouped = {};
  for (const [status, list] of Object.entries(buckets)) {
    grouped[status] = groupVariants(list.filter((e) => best.get(e.name) === status)).map((g) => ({
      ...g,
      otherVariants: (others.get(g.name) ?? []).sort((a, b) => a.weight_gb - b.weight_gb),
    }));
  }
  return grouped;
}

/**
 * Summarise bucketModels() output for the results overview.
 *
 * Counts are of models, not configurations: each model gets one status, the
 * best any of its variants reaches (see groupByBestStatus), so they add up
 * to `total`, the number of distinct models, and match the grouped result
 * lists. `runs` is fits + tight. Highlights come from the "runs well" bucket.
 *
 * @param {{ fits: Array, tight: Array, noFit: Array, filteredOut?: Array }} results
 * @returns {{
 *   counts: { fits: number, tight: number, noFit: number, filteredOut: number },
 *   runs: number,
 *   total: number,
 *   bestGeneral: object|null,
 *   bestCoding: object|null,
 *   largest: object|null,
 *   fastest: object|null,
 * }} Highlights are enriched entries (highest-precision variant of the model)
 */
export function summarizeResults({ fits, tight, noFit, filteredOut = [] }) {
  const grouped = groupByBestStatus({ fits, tight, noFit, filteredOut });
  const counts = {
    fits: grouped.fits.length,
    tight: grouped.tight.length,
    noFit: grouped.noFit.length,
    filteredOut: grouped.filteredOut.length,
  };
  const total = counts.fits + counts.tight + counts.noFit + counts.filteredOut;

  // One entry per model: its highest-precision variant that runs well
  const fitsByModel = groupVariants(fits).map((g) => largestVariant(g.variants));
  const pickMax = (list, key) =>
    list.reduce((top, e) => (top == null || e[key] > top[key] || (e[key] === top[key] && (e.mmlu_score ?? 0) > (top.mmlu_score ?? 0)) ? e : top), null);

  return {
    counts,
    runs: counts.fits + counts.tight,
    total,
    bestGeneral: topModelsByScore(fits, 'mmlu_score', 1)[0] ?? null,
    bestCoding: topModelsByScore(fits, 'swe_bench_score', 1)[0] ?? null,
    largest: pickMax(fitsByModel, 'params_b'),
    // Fastest variant of any model of at least "Good" quality, so a tiny model doesn't win by default
    fastest: pickMax(fits.filter((e) => e.tokPerSec != null && e.mmlu_score >= GOOD_QUALITY_MMLU), 'tokPerSec'),
  };
}

/**
 * Speed (tok/s) at which the top pick counts as comfortable to use: about
 * reading speed for a chat, with room for a reasoning model's thinking.
 */
export const TOP_PICK_MIN_TOK_PER_SEC = 20;

/** When nothing reaches TOP_PICK_MIN_TOK_PER_SEC, the fastest of this many best-scoring models wins. */
export const TOP_PICK_FALLBACK_POOL = 3;

/**
 * Quality comparator for the top pick, best first. mmlu_score mixes MMLU-Pro
 * with original MMLU, which runs 10-20 points higher (see mmlu_kind in
 * models.json), so only MMLU-Pro scores are ranked against each other; rows
 * with original MMLU, an unknown source, or no score come after them, in
 * score order. With scoreKey 'swe_bench_score' (coding), SWE-bench Verified
 * leads and the MMLU ordering breaks ties.
 */
function compareQuality(a, b, scoreKey) {
  if (scoreKey === 'swe_bench_score') {
    const swe = compareScores(a.swe_bench_score ?? null, b.swe_bench_score ?? null);
    if (swe) return swe;
  }
  const proA = a.mmlu_kind === 'pro' && a.mmlu_score != null;
  const proB = b.mmlu_kind === 'pro' && b.mmlu_score != null;
  if (proA !== proB) return proA ? -1 : 1;
  return compareScores(a.mmlu_score ?? null, b.mmlu_score ?? null);
}

/**
 * The one model to suggest first for the hardware: "balanced score + speed".
 *
 * Candidates are the models that run well (results.fits). For each model the
 * variant to run is the one with the most context, ties to the larger
 * (higher-precision) file; when speed is known, among variants reaching
 * TOP_PICK_MIN_TOK_PER_SEC if any do.
 *
 * - Speed known (a GPU with bandwidth): among models reaching 20 tok/s, the
 *   best quality (compareQuality), ties to the faster. If none reaches it,
 *   the fastest of the 3 best-quality models.
 * - Speed unknown (manual VRAM): the best quality, ties to more context.
 *
 * With the November 2026 data: RTX 4060 (8 GB, 272 GB/s) → Qwen3.5 9B Q4_K_M
 * (MMLU-Pro 82.5, 87K, ~41 tok/s); RTX 4090 → Qwen3.6 27B Q4_K_M (86.2, 134K,
 * ~57 tok/s); 12 GB entered by hand → Qwen3.5 9B Q4_K_M (216K, speed unknown).
 *
 * @param {{ fits: Array }} results  bucketModels() output
 * @param {{ bandwidthKnown?: boolean, sortBy?: 'mmlu'|'swe-bench' }} [options]
 * @returns {{ entry: object, reason: 'fast'|'fastest-of-best'|'best' }|null}
 *   entry is the enriched variant to run; null when nothing runs well
 */
export function topPick({ fits }, { bandwidthKnown = false, sortBy = 'mmlu' } = {}) {
  const scoreKey = sortBy === 'swe-bench' ? 'swe_bench_score' : 'mmlu_score';
  const quick = (v) => v.tokPerSec != null && v.tokPerSec >= TOP_PICK_MIN_TOK_PER_SEC;

  const candidates = groupVariants(fits).map((g) => {
    let pool = g.variants;
    if (bandwidthKnown && pool.some(quick)) pool = pool.filter(quick);
    return pool.reduce((best, v) => (best == null || v.maxCtxK > best.maxCtxK || (v.maxCtxK === best.maxCtxK && v.weight_gb > best.weight_gb) ? v : best), null);
  });
  if (candidates.length === 0) return null;

  const byQuality = (a, b) => compareQuality(a, b, scoreKey);
  if (!bandwidthKnown) {
    const [entry] = [...candidates].sort((a, b) => byQuality(a, b) || b.maxCtxK - a.maxCtxK);
    return { entry, reason: 'best' };
  }

  const fast = candidates.filter(quick);
  if (fast.length > 0) {
    const [entry] = fast.sort((a, b) => byQuality(a, b) || b.tokPerSec - a.tokPerSec);
    return { entry, reason: 'fast' };
  }
  const best = [...candidates].sort(byQuality).slice(0, TOP_PICK_FALLBACK_POOL);
  const [entry] = best.sort((a, b) => (b.tokPerSec ?? 0) - (a.tokPerSec ?? 0) || byQuality(a, b));
  return { entry, reason: 'fastest-of-best' };
}

/** GPUs we can suggest buying: discrete, with a known launch MSRP (Apple Silicon isn't sold as a GPU). */
export function isBuyableGpu(gpu) {
  return gpu.manufacturer !== 'Apple' && gpu.msrp_usd != null && gpu.vram_gb != null;
}

/**
 * The cheapest GPUs (by launch MSRP) that run a model well at its smallest
 * quantization, i.e. in bucketModels' "fits" bucket, with at least TIGHT_FIT_CONTEXT_K context.
 *
 * @param {Array} variants  All quantization variants of one model
 * @param {Array} gpus  GPU objects from gpus.json
 * @param {{ limit?: number, minVramExclusive?: number }} [options]
 *   minVramExclusive: only GPUs with more VRAM than this (to suggest upgrades)
 * @returns {Array<{ gpu: object, quantization: string, tokPerSec: number|null, maxCtxK: number }>}
 *   cheapest first; speed and context are for the smallest quantization
 */
export function cheapestGpusFor(variants, gpus, { limit = 3, minVramExclusive = 0 } = {}) {
  if (variants.length === 0) return [];
  const smallest = variants.reduce((a, b) => (b.weight_gb < a.weight_gb ? b : a));
  const out = [];
  for (const gpu of gpus) {
    if (!isBuyableGpu(gpu) || gpu.vram_gb <= minVramExclusive) continue;
    const { fits } = bucketModels([smallest], gpu.vram_gb, effectiveBandwidth(gpu), null, null);
    if (fits.length > 0) {
      out.push({ gpu, quantization: smallest.quantization, tokPerSec: fits[0].tokPerSec, maxCtxK: fits[0].maxCtxK });
    }
  }
  return out
    .sort((a, b) => a.gpu.msrp_usd - b.gpu.msrp_usd || b.gpu.vram_gb - a.gpu.vram_gb || b.gpu.bandwidth_gbps - a.gpu.bandwidth_gbps)
    .slice(0, limit);
}

/** An upgrade must add at least this much VRAM to be worth suggesting (8 GB → 10 GB isn't). */
export const MIN_UPGRADE_VRAM_GB = 4;

/**
 * Upgrade options for a GPU: the cheapest buyable GPU at each of the next VRAM
 * tiers, at least MIN_UPGRADE_VRAM_GB above its largest memory option (ties:
 * more bandwidth). A tier is skipped when a GPU with even more VRAM costs the
 * same or less, since that one is the better buy.
 *
 * @param {object} gpu  The current GPU
 * @param {Array} gpus  GPU objects from gpus.json
 * @param {number} limit
 * @returns {Array<object>} GPUs, smallest VRAM first
 */
export function upgradeOptionsFor(gpu, gpus, limit = 2) {
  const current = Math.max(...gpuConfigs(gpu).map((c) => c.vram));
  const candidates = gpus.filter((g) => isBuyableGpu(g) && g.vram_gb >= current + MIN_UPGRADE_VRAM_GB);

  const cheapestPerTier = new Map();
  for (const g of candidates) {
    const best = cheapestPerTier.get(g.vram_gb);
    if (!best || g.msrp_usd < best.msrp_usd || (g.msrp_usd === best.msrp_usd && g.bandwidth_gbps > best.bandwidth_gbps)) {
      cheapestPerTier.set(g.vram_gb, g);
    }
  }

  return [...cheapestPerTier.values()]
    .filter((pick) => !candidates.some((g) => g.vram_gb > pick.vram_gb && g.msrp_usd <= pick.msrp_usd))
    .sort((a, b) => a.vram_gb - b.vram_gb)
    .slice(0, limit);
}

/**
 * What the next GPUs up would add to the visitor's results: upgradeOptionsFor
 * the VRAM they have, each with how many more models would run well under the
 * same filters. Upgrades that add nothing are left out.
 *
 * @param {Array} models
 * @param {Array} gpus  GPU objects from gpus.json
 * @param {{ vram: number, bandwidth?: number|null, systemRamGB?: number|null }} hardware
 *   vram: the total in use now (all GPUs)
 * @param {{ minContextK?: number|null, minTokPerSec?: number|null, requiredFeatures?: string[] }} [filters]
 * @returns {Array<{ gpu: object, runsWell: number, gain: number }>} smallest VRAM first
 */
export function upgradeGainsFor(models, gpus, { vram, bandwidth = null, systemRamGB = null }, { minContextK = null, minTokPerSec = null, requiredFeatures = [] } = {}) {
  if (vram == null) return [];
  const countFits = (v, bw) =>
    summarizeResults(bucketModels(models, v, bw, minContextK, minTokPerSec, requiredFeatures, 'mmlu', systemRamGB)).counts.fits;
  const now = countFits(vram, bandwidth);
  return upgradeOptionsFor({ vram_gb: vram }, gpus)
    .map((gpu) => {
      // Speed unknown now (VRAM entered by hand): don't hold the upgrade to a speed filter either
      const runsWell = countFits(gpu.vram_gb, bandwidth == null ? null : effectiveBandwidth(gpu));
      return { gpu, runsWell, gain: runsWell - now };
    })
    .filter((u) => u.gain > 0);
}
