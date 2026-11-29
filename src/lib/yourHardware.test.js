import { describe, it, expect } from 'vitest';
import { fitOnHardware } from './yourHardware.js';
import { hardwareParams, hardwareToolQuery } from './hardware.js';
import { bestVariantFor, calcMultiGpuResources, gpuConfigs } from './calculations.js';
import { modelPages } from './server/pages.js';
import gpusData from './data/gpus.json';
import modelsData from './data/models.json';

const p = (q) => hardwareParams(new URLSearchParams(q));

// A 9 GB model at Q8_0 and 5 GB at Q4_K_M, 0.125 GB of KV cache per 1K tokens
const model = {
  name: 'Demo 8B',
  features: [],
  variants: [
    { id: 'demo-q4', quantization: 'Q4_K_M', weight_gb: 5, kv_per_1k_gb: 0.125, max_context_k: 128 },
    { id: 'demo-q8', quantization: 'Q8_0', weight_gb: 9, kv_per_1k_gb: 0.125, max_context_k: 128 },
  ],
};
const card = { id: 'card-12', name: 'GeForce Card 12', manufacturer: 'NVIDIA', vram_gb: 12, bandwidth_gbps: 500 };
const tiny = { id: 'card-6', name: 'Card 6', manufacturer: 'NVIDIA', vram_gb: 6, bandwidth_gbps: 300 };
const chip = { id: 'chip', name: 'Chip', manufacturer: 'Apple', vram_options: [{ vram_gb: 8, bandwidth_gbps: 100 }, { vram_gb: 16, bandwidth_gbps: 200 }] };
const gpus = [card, tiny, chip];

describe('hardwareParams', () => {
  it('reads the GPU, memory size and count the tool puts in its links', () => {
    expect(p('gpu=rtx-4090')).toEqual({ gpuId: 'rtx-4090', mem: null, qty: 1 });
    expect(p('gpu=m4-max&mem=128&qty=2')).toEqual({ gpuId: 'm4-max', mem: '128', qty: 2 });
    // The GPU wins over manual VRAM, as in the tool
    expect(p('gpu=rtx-4090&vram=8')).toEqual({ gpuId: 'rtx-4090', mem: null, qty: 1 });
  });

  it('reads manual VRAM, and ignores bad values', () => {
    expect(p('vram=16')).toEqual({ vram: 16 });
    expect(p('vram=0')).toBeNull();
    expect(p('vram=abc')).toBeNull();
    expect(p('vram=5000')).toBeNull();
    expect(p('')).toBeNull();
    expect(p('gpu=x&qty=9').qty).toBe(1);
  });
});

describe('hardwareToolQuery', () => {
  it('opens the tool on the same hardware', () => {
    expect(hardwareToolQuery({ gpuId: 'm4-max', mem: '128', qty: 1 })).toBe('?gpu=m4-max&mem=128');
    expect(hardwareToolQuery({ gpuId: 'rtx-3090', mem: null, qty: 2 })).toBe('?gpu=rtx-3090&qty=2');
    expect(hardwareToolQuery({ vram: 16 })).toBe('?vram=16');
  });
});

describe('fitOnHardware', () => {
  it('runs well: the highest-precision quantization that fits with 32K+', () => {
    // 12 GB: Q8_0 leaves 3 GB / 0.125 = 24K (tight); Q4_K_M leaves 7 / 0.125 = 56K, runs well
    const r = fitOnHardware(model, p('gpu=card-12'), gpus);
    expect(r).toMatchObject({ label: 'Card 12', vram: 12, status: 'fits', quantization: 'Q4_K_M', maxCtxK: 56 });
    expect(r.tokPerSec).toBeGreaterThan(0);
  });

  it('is a tight fit under 32K of context', () => {
    // 6 GB: Q4_K_M leaves 1 / 0.125 = 8K
    expect(fitOnHardware(model, p('gpu=card-6'), gpus)).toMatchObject({ status: 'tight', quantization: 'Q4_K_M', maxCtxK: 8 });
  });

  it("doesn't fit, with the memory the smallest quantization needs at 32K", () => {
    // 4 GB < 5 GB weights; needs 5 + 32 × 0.125 = 9 GB
    expect(fitOnHardware(model, p('vram=4'), gpus)).toEqual({ label: '4 GB of VRAM', vram: 4, status: 'noFit', needGb: 9 });
  });

  it('has no speed for manual VRAM', () => {
    expect(fitOnHardware(model, p('vram=24'), gpus)).toMatchObject({ status: 'fits', quantization: 'Q8_0', tokPerSec: null });
  });

  it('uses the given memory option of a unified chip, else the smallest that runs it well', () => {
    // 8 GB: Q4_K_M leaves 3 / 0.125 = 24K, tight; 16 GB: Q8_0 leaves 7 / 0.125 = 56K
    expect(fitOnHardware(model, p('gpu=chip&mem=8'), gpus)).toMatchObject({ vram: 8, status: 'tight' });
    expect(fitOnHardware(model, p('gpu=chip'), gpus)).toMatchObject({ label: 'Chip (16 GB)', vram: 16, status: 'fits', quantization: 'Q8_0' });
    // Legacy option index
    expect(fitOnHardware(model, p('gpu=chip&mem=1'), gpus)).toMatchObject({ vram: 16 });
  });

  it('pools memory across identical GPUs', () => {
    // 2 × 6 GB = 12 GB, as on one 12 GB card
    expect(fitOnHardware(model, p('gpu=card-6&qty=2'), gpus)).toMatchObject({ label: '2× Card 6', vram: 12, status: 'fits', maxCtxK: 56 });
  });

  it('gives up on unknown GPUs and no hardware', () => {
    expect(fitOnHardware(model, p('gpu=nope'), gpus)).toBeNull();
    expect(fitOnHardware(model, null, gpus)).toBeNull();
  });

  it('agrees with bestVariantFor on real data', () => {
    const qwen = modelPages(modelsData).find((m) => m.slug === 'qwen3-5-27b');
    for (const gpu of gpusData.slice(0, 40)) {
      const c = gpuConfigs(gpu).at(-1);
      const r = fitOnHardware(qwen, p(`gpu=${gpu.id}&mem=${c.vram}`), gpusData);
      const best = bestVariantFor(qwen.variants, ...Object.values(calcMultiGpuResources(c.vram, c.bandwidth, 1)));
      expect(r.status, gpu.id).toBe(best?.status ?? 'noFit');
      if (best) expect(r.quantization).toBe(best.variant.quantization);
    }
  });
});
