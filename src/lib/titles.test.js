import { describe, it, expect } from 'vitest';
import models from './data/models.json';
import gpus from './data/gpus.json';
import { modelPages } from './server/pages.js';
import {
  HOME_HEADING,
  MAX_DESCRIPTION_CHARS,
  MAX_TITLE_CHARS,
  PRIMER_DESCRIPTION,
  PRIMER_HEADING,
  gpusIndexDescription,
  gpusIndexHeading,
  homeDescription,
  homeTitle,
  modelPageHeading,
  modelPageTitle,
  modelsIndexDescription,
  modelsIndexHeading,
  withSiteName,
} from './titles.js';

const counts = { modelCount: modelPages(models).length, gpuCount: gpus.length };

describe('withSiteName', () => {
  it('appends the brand after a bar', () => {
    expect(withSiteName('Heading')).toBe('Heading | What Models?');
  });
});

describe('home title and description', () => {
  it('leads with the question searchers type, then the brand', () => {
    // "what ai model can i run" / "what model can i run on my gpu" / "what can i run"
    expect(homeTitle()).toBe('What AI models can I run on my GPU? VRAM, context and speed | What Models?');
    expect(HOME_HEADING.length).toBeLessThanOrEqual(MAX_TITLE_CHARS);
  });

  it('gives the counts and the outputs, within the snippet limit', () => {
    // 64 + 18 + 79 + 30 = 147 chars
    expect(homeDescription({ modelCount: 107, gpuCount: 132 })).toBe(
      'Pick from 132 GPUs and Macs to see which of 107 local LLMs run well or are a tight fit, with context and tokens/sec. Free, updated every two weeks.'
    );
  });

  it('uses the real counts and stays within the limit', () => {
    const d = homeDescription(counts);
    expect(d).toContain(`${counts.gpuCount} GPUs`);
    expect(d).toContain(`${counts.modelCount} local LLMs`);
    expect(d.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
  });

  it('drops the closing words rather than pass the limit with huge counts', () => {
    const d = homeDescription({ modelCount: 123456789012, gpuCount: 123456789012 });
    expect(d.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
    expect(d.endsWith('Free.')).toBe(true);
  });
});

describe('index and primer pages', () => {
  it('/models says "VRAM requirements" with the model count', () => {
    expect(modelsIndexHeading(107)).toBe('Local LLM VRAM requirements: 107 models compared');
    expect(modelsIndexDescription(107)).toBe(
      'How much VRAM each of 107 local LLMs needs: file size at Q4_K_M and Q8_0, max context, and which GPUs run it well. Free, updated every two weeks.'
    );
  });

  it('/gpus says "best local LLMs for your GPU" with the GPU count', () => {
    expect(gpusIndexHeading(132)).toBe('Best local LLMs for your GPU: 132 graphics cards and chips');
    expect(gpusIndexDescription(132)).toContain('among 132 and see which local LLMs run well');
  });

  it('every heading and description fits, at today\'s counts and at four-digit ones', () => {
    for (const n of [counts.modelCount, counts.gpuCount, 9999]) {
      for (const h of [modelsIndexHeading(n), gpusIndexHeading(n)]) expect(h.length, h).toBeLessThanOrEqual(MAX_TITLE_CHARS);
      for (const d of [modelsIndexDescription(n), gpusIndexDescription(n)]) expect(d.length, d).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
    }
    expect(PRIMER_HEADING.length).toBeLessThanOrEqual(MAX_TITLE_CHARS);
    expect(PRIMER_DESCRIPTION.length).toBeLessThanOrEqual(MAX_DESCRIPTION_CHARS);
  });
});

describe('modelPageHeading', () => {
  it('uses the full searchers\' wording for short names', () => {
    // "Qwen3.8 27B" (11) + 54 = 65 chars
    expect(modelPageHeading('Qwen3.8 27B')).toBe('Qwen3.8 27B GPU and VRAM requirements: size and which GPUs run it');
  });

  it('shortens the tail when the full wording would pass the limit', () => {
    // 13 + 54 = 67 > 65; 13 + 50 = 63
    expect(modelPageHeading('GLM 5.3 Flash')).toBe('GLM 5.3 Flash GPU and VRAM requirements: size, GPUs that run it');
  });

  it('keeps "and size" for longer names', () => {
    // 25 + 50 = 75 > 65; 25 + 35 = 60
    expect(modelPageHeading('Nemotron 3.5 Bolt 74B A9B')).toBe('Nemotron 3.5 Bolt 74B A9B GPU and VRAM requirements and size');
  });

  it('falls back to "<name> GPU and VRAM requirements", then "<name> VRAM requirements"', () => {
    // 31 + 35 = 66 > 65; 31 + 26 = 57
    expect(modelPageHeading('Nemotron 3.5 Super VL 120B A12B')).toBe('Nemotron 3.5 Super VL 120B A12B GPU and VRAM requirements');
    // 40 + 26 = 66 > 65
    expect(modelPageHeading('An Extraordinarily Long Model Name 1000B')).toBe('An Extraordinarily Long Model Name 1000B VRAM requirements');
  });

  it('always names the model and says "VRAM requirements", within the limit, for every catalogue model', () => {
    for (const name of new Set(models.map((m) => m.name))) {
      const heading = modelPageHeading(name);
      expect(heading.startsWith(`${name} `)).toBe(true);
      expect(heading).toContain('VRAM requirements');
      expect(heading.length, heading).toBeLessThanOrEqual(MAX_TITLE_CHARS);
    }
  });
});

describe('modelPageTitle', () => {
  it('appends the site name to the heading', () => {
    expect(modelPageTitle('Qwen3.8 27B')).toBe('Qwen3.8 27B GPU and VRAM requirements: size and which GPUs run it | What Models?');
  });
});
