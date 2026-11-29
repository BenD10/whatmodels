import { describe, it, expect } from 'vitest';
import { activeFilterCount, hardwareQuery, hardwareShortName, hardwareSummary } from './hardware.js';
import gpus from './data/gpus.json';

const gpu = (id) => gpus.find((g) => g.id === id);

describe('hardwareSummary', () => {
  it('names a discrete GPU with its memory', () => {
    expect(hardwareSummary({ gpu: gpu('rtx-4060'), vram: 8 })).toBe('RTX 4060 8 GB');
  });

  it("doesn't repeat memory the name already has, and adds system RAM", () => {
    expect(hardwareSummary({ gpu: gpu('rtx-5060-ti-16gb'), vram: 16, systemRamGB: 24 })).toBe('RTX 5060 Ti 16GB + 24 GB RAM');
  });

  it('uses the chosen size of a unified-memory chip', () => {
    expect(hardwareSummary({ gpu: gpu('m4-max'), memGb: 64, vram: 64 })).toBe('M4 Max 64 GB');
  });

  it('shows several GPUs and their total', () => {
    expect(hardwareSummary({ gpu: gpu('rtx-3090'), vram: 48, quantity: 2 })).toBe('2× RTX 3090 24 GB (48 GB)');
  });

  it('describes VRAM entered by hand', () => {
    expect(hardwareSummary({ vram: 12 })).toBe('12 GB VRAM');
    expect(hardwareSummary({ vram: 24, quantity: 2, systemRamGB: 64 })).toBe('2× 12 GB VRAM (24 GB) + 64 GB RAM');
  });

  it('is null without hardware', () => {
    expect(hardwareSummary({ vram: null })).toBeNull();
  });
});

describe('hardwareShortName', () => {
  it('drops GeForce, and keeps the size for unified memory', () => {
    expect(hardwareShortName({ gpu: gpu('rtx-4060'), vram: 8 })).toBe('RTX 4060');
    expect(hardwareShortName({ gpu: gpu('m4-max'), memGb: 64, vram: 64 })).toBe('M4 Max 64 GB');
    expect(hardwareShortName({ vram: 12 })).toBe('12 GB');
  });
});

describe('hardwareQuery', () => {
  it('links a GPU by id, with the memory size for unified memory', () => {
    expect(hardwareQuery({ gpu: gpu('rtx-4060') })).toBe('?gpu=rtx-4060');
    const m4 = gpu('m4-max');
    const idx = m4.vram_options.findIndex((o) => o.vram_gb === 64);
    expect(hardwareQuery({ gpu: m4, memIdx: idx })).toBe('?gpu=m4-max&mem=64');
    expect(hardwareQuery({ gpu: m4, memIdx: String(idx) })).toBe('?gpu=m4-max&mem=64');
  });

  it('is empty for a unified-memory chip without a size', () => {
    expect(hardwareQuery({ gpu: gpu('m4-max'), memIdx: '' })).toBe('');
  });

  it('carries VRAM entered by hand', () => {
    expect(hardwareQuery({ manualVram: '12' })).toBe('?vram=12');
    expect(hardwareQuery({ manualVram: 10.5 })).toBe('?vram=10.5');
    expect(hardwareQuery({ manualVram: '' })).toBe('');
    expect(hardwareQuery({})).toBe('');
  });
});

describe('activeFilterCount', () => {
  it('is 0 with nothing set', () => {
    expect(activeFilterCount({})).toBe(0);
  });

  it('counts each setting once', () => {
    expect(activeFilterCount({ minContextK: 32, minTokPerSec: 20, requiredFeatures: ['vision', 'tool_use'], systemRamGB: 32, quantity: 2 })).toBe(5);
  });

  it("doesn't count a speed minimum that can't apply (manual VRAM)", () => {
    expect(activeFilterCount({ minTokPerSec: 20, speedApplies: false })).toBe(0);
  });
});
