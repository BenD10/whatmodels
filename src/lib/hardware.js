/**
 * Display helpers for the hardware the home tool is set to: the one-line
 * summary shown instead of the form, the query string model links carry,
 * and the count on the mobile "Filters (n)" button; and reading that query
 * back on a model page. Pure functions, light enough for any page.
 *
 * The query, as the tool writes it: `gpu` (a gpus.json id), `mem` (a unified
 * chip's memory in GB, or a legacy option index), `qty` (1-8 identical GPUs),
 * and `vram` (GB, typed in by hand; no bandwidth, so no speed).
 */

import { gpuShortName, toolQuery } from './site.js';

/** GPU name with its memory, unless the name already says it: "RTX 4060 8 GB", "RTX 5060 Ti 16GB". */
function gpuWithMemory(gpu, memGb) {
  const name = gpuShortName(gpu);
  if (memGb == null || /\d\s?GB\b/i.test(name)) return name;
  return `${name} ${memGb} GB`;
}

/**
 * One line naming the hardware, e.g. "RTX 5060 Ti 16GB + 24 GB RAM",
 * "M4 Max 64 GB", "2× RTX 3090 24 GB (48 GB)", "12 GB VRAM".
 *
 * @param {{ gpu?: object|null, memGb?: number|null, vram: number|null, quantity?: number, systemRamGB?: number|null }} hw
 *   gpu: the gpus.json entry (null for VRAM entered by hand); memGb: the GPU's
 *   own memory (the chosen option for unified-memory chips); vram: the total
 *   the results use (memGb × quantity)
 * @returns {string|null} null when no hardware is set
 */
export function hardwareSummary({ gpu = null, memGb = null, vram, quantity = 1, systemRamGB = null }) {
  if (vram == null) return null;
  let text;
  if (gpu) {
    const one = gpuWithMemory(gpu, memGb ?? gpu.vram_gb ?? null);
    text = quantity > 1 ? `${quantity}× ${one} (${vram} GB)` : one;
  } else {
    text = quantity > 1 ? `${quantity}× ${vram / quantity} GB VRAM (${vram} GB)` : `${vram} GB VRAM`;
  }
  if (systemRamGB != null) text += ` + ${systemRamGB} GB RAM`;
  return text;
}

/**
 * Short name for the top pick's heading: "RTX 4060", "M4 Max 64 GB", "12 GB".
 * @param {{ gpu?: object|null, memGb?: number|null, vram: number }} hw
 */
export function hardwareShortName({ gpu = null, memGb = null, vram }) {
  if (!gpu) return `${vram} GB`;
  return gpu.vram_options ? gpuWithMemory(gpu, memGb) : gpuShortName(gpu);
}

/**
 * Query string a model link from the tool carries, so the model page can
 * show how the model runs on this hardware: "?gpu=rtx-4060",
 * "?gpu=m4-max&mem=64" or "?vram=12". Empty when no hardware is set.
 *
 * @param {{ gpu?: object|null, memIdx?: number|string|null, manualVram?: number|string|null }} hw
 * @returns {string}
 */
export function hardwareQuery({ gpu = null, memIdx = null, manualVram = null }) {
  if (gpu) {
    // A unified-memory chip without a chosen size isn't hardware yet
    if (gpu.vram_options && (memIdx == null || memIdx === '')) return '';
    return toolQuery(gpu, memIdx === '' ? null : memIdx);
  }
  const v = Number(manualVram);
  return manualVram != null && manualVram !== '' && v > 0 ? `?${new URLSearchParams({ vram: String(v) })}` : '';
}

/**
 * How many settings the mobile "Filters (n)" button stands for: minimum
 * context, minimum speed (only when it applies, i.e. the speed is known),
 * required features (one, however many are ticked), system RAM and a GPU
 * count above one.
 *
 * @param {{ minContextK?: number|null, minTokPerSec?: number|null, speedApplies?: boolean, requiredFeatures?: string[], systemRamGB?: number|null, quantity?: number }} f
 * @returns {number}
 */
export function activeFilterCount({ minContextK = null, minTokPerSec = null, speedApplies = true, requiredFeatures = [], systemRamGB = null, quantity = 1 }) {
  return [
    minContextK != null,
    minTokPerSec != null && speedApplies,
    requiredFeatures.length > 0,
    systemRamGB != null,
    quantity > 1,
  ].filter(Boolean).length;
}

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
