/**
 * "On your GPU" on a model page: the hardware the visitor came from (the
 * tool's own URL params, carried on its model links) and how this model runs
 * on it. Pure functions over the calculations.js maths; the model page calls
 * them in the browser, since prerendered pages can't see the query string.
 *
 * Params, as the tool reads them: `gpu` (a gpus.json id), `mem` (a unified
 * chip's memory in GB, or a legacy option index), `qty` (1-8 identical GPUs),
 * and `vram` (GB, typed in by hand; no bandwidth, so no speed).
 */

import { bestVariantFor, calcMultiGpuResources, calcVramForContext, gpuConfigs, TIGHT_FIT_CONTEXT_K } from './calculations.js';
import { gpuShortName, memOptionIndex } from './pages.js';

/**
 * What the URL asks for, validated like the tool does. `gpu` wins over `vram`.
 * @param {URLSearchParams} params
 * @returns {{ gpuId: string, mem: string|null, qty: number }|{ vram: number }|null}
 */
export function hardwareParams(params) {
  const qtyRaw = Number(params.get('qty') ?? '1');
  const qty = Number.isInteger(qtyRaw) && qtyRaw >= 1 && qtyRaw <= 8 ? qtyRaw : 1;
  const gpuId = params.get('gpu');
  if (gpuId) return { gpuId, mem: params.get('mem'), qty };
  const vram = parseFloat(params.get('vram') ?? '');
  if (Number.isFinite(vram) && vram > 0 && vram <= 1000) return { vram };
  return null;
}

/** Query string that opens the tool on the same hardware. */
export function hardwareToolQuery(hw) {
  const params = new URLSearchParams();
  if (hw.gpuId) {
    params.set('gpu', hw.gpuId);
    if (hw.mem != null && hw.mem !== '') params.set('mem', hw.mem);
    if (hw.qty > 1) params.set('qty', String(hw.qty));
  } else {
    params.set('vram', String(hw.vram));
  }
  return `?${params}`;
}

/**
 * How a model runs on the visitor's hardware.
 *
 * For a unified-memory chip without a `mem` size, it is the smallest memory
 * option that runs the model well (else the smallest it loads on at all), as
 * on the model page's GPU list.
 *
 * @param {object} model  Model page entry: name, features, variants (weight_gb, kv_per_1k_gb, max_context_k, active_weight_gb, quantization)
 * @param {ReturnType<typeof hardwareParams>} hw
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
