import { describe, it, expect } from 'vitest';
import {
  LONG_CONTEXT_K, USE_CASES, useCaseDefaults, parseUseCase, parseExplicitSort,
  useParam, sortParam, explicitSortFor, resolveFilters,
} from './useCases.js';

const q = (s) => new URLSearchParams(s);

describe('use case defaults', () => {
  it('has the four chips in order', () => {
    expect(USE_CASES.map((u) => u.id)).toEqual(['general', 'coding', 'images', 'agents']);
  });

  it('Coding and Agents ask for 128K (ADR 0007)', () => {
    expect(LONG_CONTEXT_K).toBe(128);
    expect(useCaseDefaults('coding')).toMatchObject({ sortBy: 'swe-bench', minContextK: 128, features: [] });
    expect(useCaseDefaults('agents')).toMatchObject({ sortBy: 'swe-bench', minContextK: 128, features: ['tool_use'] });
    expect(useCaseDefaults('images')).toMatchObject({ sortBy: 'mmlu', minContextK: null, features: ['vision'] });
  });

  it('falls back to General for unknown ids', () => {
    expect(useCaseDefaults('nope').id).toBe('general');
    expect(useCaseDefaults(null).id).toBe('general');
  });
});

describe('URL parsing', () => {
  it('reads use=, anything else is General', () => {
    expect(parseUseCase(q('use=coding'))).toBe('coding');
    expect(parseUseCase(q('use=agents'))).toBe('agents');
    expect(parseUseCase(q('use=images'))).toBe('images');
    expect(parseUseCase(q('use=general'))).toBe('general');
    expect(parseUseCase(q('use=CODING'))).toBe('general');
    expect(parseUseCase(q(''))).toBe('general');
  });

  it('reads an explicit sort, including the legacy agentic=1', () => {
    expect(parseExplicitSort(q('sort=swe-bench'))).toBe('swe-bench');
    expect(parseExplicitSort(q('sort=mmlu'))).toBe('mmlu');
    expect(parseExplicitSort(q('agentic=1'))).toBe('swe-bench');
    expect(parseExplicitSort(q('sort=bogus'))).toBeNull();
    expect(parseExplicitSort(q(''))).toBeNull();
  });
});

describe('URL writing', () => {
  it('leaves General out of the URL', () => {
    expect(useParam('general')).toBeNull();
    expect(useParam('coding')).toBe('coding');
  });

  it('writes sort= only when it differs from the chip', () => {
    expect(sortParam('general', null)).toBeNull();
    expect(sortParam('general', 'mmlu')).toBeNull();
    expect(sortParam('general', 'swe-bench')).toBe('swe-bench');
    expect(sortParam('coding', 'swe-bench')).toBeNull();
    expect(sortParam('coding', 'mmlu')).toBe('mmlu');
  });

  it('keeps an explicit ranking only when it differs from the chip', () => {
    expect(explicitSortFor('coding', 'swe-bench')).toBeNull();
    expect(explicitSortFor('coding', 'mmlu')).toBe('mmlu');
    expect(explicitSortFor('general', 'swe-bench')).toBe('swe-bench');
  });

  it('round-trips through the parser', () => {
    for (const u of USE_CASES) {
      for (const s of [null, 'mmlu', 'swe-bench']) {
        const p = new URLSearchParams();
        if (useParam(u.id)) p.set('use', useParam(u.id));
        if (sortParam(u.id, s)) p.set('sort', sortParam(u.id, s));
        const back = resolveFilters({ useCase: parseUseCase(p), sortBy: parseExplicitSort(p) });
        expect(back.sortBy).toBe(s ?? u.sortBy);
      }
    }
  });
});

describe('resolveFilters: the stricter one wins', () => {
  it('General with nothing set is the tool as before', () => {
    expect(resolveFilters({})).toEqual({ sortBy: 'mmlu', minContextK: null, minTokPerSec: null, requiredFeatures: [] });
  });

  it('old sort= and feat= links resolve exactly as before (no use= is General)', () => {
    expect(resolveFilters({ sortBy: 'swe-bench' })).toEqual({ sortBy: 'swe-bench', minContextK: null, minTokPerSec: null, requiredFeatures: [] });
    expect(resolveFilters({ requiredFeatures: ['vision', 'tool_use'], minContextK: 64, minTokPerSec: 20 }))
      .toEqual({ sortBy: 'mmlu', minContextK: 64, minTokPerSec: 20, requiredFeatures: ['vision', 'tool_use'] });
  });

  it('Coding: SWE-bench and at least 128K', () => {
    expect(resolveFilters({ useCase: 'coding' })).toEqual({ sortBy: 'swe-bench', minContextK: 128, minTokPerSec: null, requiredFeatures: [] });
  });

  it('a lower explicit context does not loosen the chip; a higher one wins', () => {
    // max(128, 64) = 128; max(128, 200) = 200
    expect(resolveFilters({ useCase: 'coding', minContextK: 64 }).minContextK).toBe(128);
    expect(resolveFilters({ useCase: 'agents', minContextK: 200 }).minContextK).toBe(200);
    expect(resolveFilters({ useCase: 'images', minContextK: 32 }).minContextK).toBe(32);
  });

  it('features add up, without duplicates', () => {
    expect(resolveFilters({ useCase: 'images', requiredFeatures: ['tool_use'] }).requiredFeatures).toEqual(['vision', 'tool_use']);
    expect(resolveFilters({ useCase: 'agents', requiredFeatures: ['tool_use'] }).requiredFeatures).toEqual(['tool_use']);
  });

  it('an explicit ranking beats the chip', () => {
    expect(resolveFilters({ useCase: 'coding', sortBy: 'mmlu' }).sortBy).toBe('mmlu');
    expect(resolveFilters({ useCase: 'images', sortBy: 'swe-bench' }).sortBy).toBe('swe-bench');
  });

  it('speed passes through', () => {
    expect(resolveFilters({ useCase: 'coding', minTokPerSec: 30 }).minTokPerSec).toBe(30);
  });

  it('does not mutate its input', () => {
    const feats = ['tool_use'];
    resolveFilters({ useCase: 'images', requiredFeatures: feats });
    expect(feats).toEqual(['tool_use']);
  });
});
