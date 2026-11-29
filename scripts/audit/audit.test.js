import { describe, expect, it } from 'vitest';
import { advisoryId, collectAdvisories, evaluate } from './audit.js';
import { allowlist } from './allowlist.js';

const report = {
  vulnerabilities: {
    '@sveltejs/kit': {
      via: [
        'cookie',
        { name: '@sveltejs/kit', title: 'DoS in remote form', severity: 'high', url: 'https://github.com/advisories/GHSA-3r8g-jcqq-3p5j', range: '<=3.1.0' },
        { name: '@sveltejs/kit', title: 'query.batch collision', severity: 'moderate', url: 'https://github.com/advisories/GHSA-6cf5-gc4q-fm3x', range: '<=3.1.0' },
      ],
    },
    // Vulnerable only through kit: lists the same advisory again, by object
    '@sveltejs/adapter-static': { via: ['@sveltejs/kit'] },
    cookie: { via: [{ name: 'cookie', title: 'out of bounds characters', severity: 'low', url: 'https://github.com/advisories/GHSA-pxg6-pf52-xh8x' }] },
  },
};

describe('advisoryId', () => {
  it('takes the GHSA id from an advisory URL', () => {
    expect(advisoryId('https://github.com/advisories/GHSA-3r8g-jcqq-3p5j')).toBe('GHSA-3r8g-jcqq-3p5j');
  });
});

describe('collectAdvisories', () => {
  it('lists each advisory object once and skips by-name references', () => {
    expect(collectAdvisories(report).map((a) => a.id)).toEqual(['GHSA-3r8g-jcqq-3p5j', 'GHSA-6cf5-gc4q-fm3x', 'GHSA-pxg6-pf52-xh8x']);
  });

  it('handles an empty report', () => {
    expect(collectAdvisories({})).toEqual([]);
  });
});

describe('evaluate', () => {
  const advisories = collectAdvisories(report);
  const list = [{ id: 'GHSA-3r8g-jcqq-3p5j', expires: '2027-01-31' }];

  it('allows a listed high advisory and ignores anything below the level', () => {
    const r = evaluate(advisories, list, { today: '2026-11-29' });
    expect(r.failures).toEqual([]);
    expect(r.allowed.map((a) => a.id)).toEqual(['GHSA-3r8g-jcqq-3p5j']);
  });

  it('fails a high advisory that is not listed', () => {
    const r = evaluate(advisories, [], { today: '2026-11-29' });
    expect(r.failures.map((a) => a.why)).toEqual(['not on the allowlist']);
  });

  it('fails a listed advisory once its entry has expired', () => {
    const r = evaluate(advisories, list, { today: '2027-02-01' });
    expect(r.failures[0].why).toBe('allowlist entry expired on 2027-01-31');
  });

  it('applies a lower level when asked', () => {
    const r = evaluate(advisories, list, { level: 'moderate', today: '2026-11-29' });
    expect(r.failures.map((a) => a.id)).toEqual(['GHSA-6cf5-gc4q-fm3x']);
  });

  it('reports entries that no longer match an advisory', () => {
    const r = evaluate([], list, { today: '2026-11-29' });
    expect(r.stale.map((e) => e.id)).toEqual(['GHSA-3r8g-jcqq-3p5j']);
  });
});

describe('allowlist', () => {
  it('gives every entry an id, package, reason and ISO expiry date', () => {
    for (const e of allowlist) {
      expect(e.id).toMatch(/^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/);
      expect(e.package).toBeTruthy();
      expect(e.reason.length).toBeGreaterThan(40);
      expect(e.expires).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });
});
