import { describe, it, expect } from 'vitest';
import { contextLabel, tokLabel } from './format.js';

// ---------------------------------------------------------------------------
// contextLabel
// ---------------------------------------------------------------------------

describe('contextLabel', () => {
  it('formats small values as K', () => {
    expect(contextLabel(4)).toBe('4K');
    expect(contextLabel(32)).toBe('32K');
    expect(contextLabel(128)).toBe('128K');
  });

  it('formats values >= 1000 as M', () => {
    expect(contextLabel(1000)).toBe('1M');
    expect(contextLabel(2000)).toBe('2M');
  });

  it('formats 0 correctly', () => {
    expect(contextLabel(0)).toBe('0K');
  });
});

// ---------------------------------------------------------------------------
// tokLabel
// ---------------------------------------------------------------------------

describe('tokLabel', () => {
  it('returns null for null input', () => {
    expect(tokLabel(null)).toBeNull();
  });

  it('formats a value with ~ prefix and tok/s suffix', () => {
    expect(tokLabel(50)).toBe('~50 tok/s');
    expect(tokLabel(120)).toBe('~120 tok/s');
  });
});
