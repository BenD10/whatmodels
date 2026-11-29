/**
 * "On your GPU" on a model page: how this model runs on the hardware the
 * visitor came from (hardwareParams() in hardware.js reads it from the URL).
 * A pure function over the calculations.js maths. The model page imports this
 * module only when the link names hardware, so the maths isn't in its first
 * download.
 */

import { bestVariantFor, calcMultiGpuResources, calcVramForContext, gpuConfigs, TIGHT_FIT_CONTEXT_K } from './calculations.js';
import { gpuShortName, memOptionIndex } from './site.js';

/**
 * How a model runs on the visitor's hardware.
 *
 * For a unified-memory chip without a `mem` size, it is the smallest memory
 * option that runs the model well (else the smallest it loads on at all), as
 * on the model page's GPU list.
 *
 * @param {object} model  Model page entry: name, features, variants (weight_gb, kv_per_1k_gb, max_context_k, active_weight_gb, quantization)
 * @param {ReturnType<typeof import('./hardware.js').hardwareParams>} hw
 * @param {Array|null} gpus  gpus.json rows (the dataset file's shape works too); needed only for `gpu`
 * @returns {null|{ label: string, vram: number, status: 'fits'|'tight'|'noFit', quantization?: string, maxCtxK?: number, tokPerSec?: number|null, needGb?: number }}
 *   null when the GPU id is unknown. needGb (noFit only): the smallest
 *   quantization at TIGHT_FIT_CONTEXT_K (or its whole context, if shorter).
 */
export function fitOnHardware(model, hw, gpus) {
  if (!hw) return null;
  const variants = model.variants.map((v) => ({ ...v, name: model.name, features: model.features ?? [] }));

  let configs;
  let label;
  let unified = false;
  if (hw.gpuId) {
    const gpu = gpus?.find((g) => g.id === hw.gpuId);
    if (!gpu) return null;
    const all = gpuConfigs(gpu);
    const idx = memOptionIndex(gpu, hw.mem);
    configs = idx != null ? all.filter((c) => c.memIdx === idx) : all;
    unified = gpu.vram_options != null;
    label = `${hw.qty > 1 ? `${hw.qty}× ` : ''}${gpuShortName(gpu)}`;
    configs = configs.map((c) => ({ ...c, ...calcMultiGpuResources(c.vram, c.bandwidth, hw.qty) }));
  } else {
    configs = [{ vram: hw.vram, bandwidth: null }];
    label = `${hw.vram} GB of VRAM`;
  }

  // Smallest memory first: the first config that runs it well, else the first tight fit
  let tight = null;
  for (const c of configs) {
    const best = bestVariantFor(variants, c.vram, c.bandwidth);
    // A unified chip says which memory size the answer is for
    const result = best && { label: unified ? `${label} (${c.vram} GB)` : label, vram: c.vram, status: best.status, quantization: best.variant.quantization, maxCtxK: best.variant.maxCtxK, tokPerSec: best.variant.tokPerSec ?? null };
    if (best?.status === 'fits') return result;
    if (best && !tight) tight = result;
  }
  if (tight) return tight;

  const smallest = variants.reduce((a, b) => (b.weight_gb < a.weight_gb ? b : a));
  const vram = configs.at(-1).vram;
  return {
    label: unified ? `${label} (${vram} GB)` : label,
    vram,
    status: 'noFit',
    needGb: calcVramForContext(smallest, Math.min(TIGHT_FIT_CONTEXT_K, smallest.max_context_k)),
  };
}
