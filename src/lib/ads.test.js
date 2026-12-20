import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { AD_CLIENT, AD_SLOTS, requestAd } from './ads.js';

describe('AD_SLOTS', () => {
  it('holds AdSense slot numbers, or null while a placement is off', () => {
    for (const slot of Object.values(AD_SLOTS)) {
      if (slot !== null) expect(slot).toMatch(/^\d{10}$/);
    }
  });

  it('uses a different ad unit per placement, so AdSense can tell them apart', () => {
    const set = Object.values(AD_SLOTS).filter(Boolean);
    expect(new Set(set).size).toBe(set.length);
  });

  it('has the same publisher ID as the loader in app.html', () => {
    expect(readFileSync('src/app.html', 'utf8')).toContain(`adsbygoogle.js?client=${AD_CLIENT}`);
  });
});

describe('requestAd', () => {
  it('queues one request before AdSense has loaded, and can take it back', () => {
    const win = {};
    const first = requestAd(win);
    requestAd(win);
    expect(win.adsbygoogle).toHaveLength(2);
    first();
    expect(win.adsbygoogle).toHaveLength(1);
    first(); // already gone
    expect(win.adsbygoogle).toHaveLength(1);
  });

  it('hands the request to AdSense once loaded, and survives it throwing', () => {
    const push = vi.fn(() => { throw new Error('No slot size'); });
    const takeBack = requestAd({ adsbygoogle: { push } });
    expect(push).toHaveBeenCalledOnce();
    expect(takeBack).not.toThrow();
  });
});
