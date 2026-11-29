import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createInputTracker, INPUT_TRACK_DELAY_MS, deviceClass, resetPageView, trackResultsSeen, trackRunCommandCopied, trackUseCaseSelected } from './analytics.js';

describe('trackRunCommandCopied', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('captures run_command_copied with the model id, tool and page type', () => {
    const capture = vi.fn();
    vi.stubGlobal('window', { posthog: { capture } });
    trackRunCommandCopied('qwen3.5-27b-q4', 'ollama', 'model');
    expect(capture.mock.calls).toEqual([['run_command_copied', { model_id: 'qwen3.5-27b-q4', tool: 'ollama', page_type: 'model' }]]);
  });

  it('adds the placement when given (copies from the home tool)', () => {
    const capture = vi.fn();
    vi.stubGlobal('window', { posthog: { capture } });
    trackRunCommandCopied('qwen3.5-9b-q4', 'llama.cpp', 'home', 'top_pick');
    expect(capture.mock.calls).toEqual([
      ['run_command_copied', { model_id: 'qwen3.5-9b-q4', tool: 'llama.cpp', page_type: 'home', placement: 'top_pick' }],
    ]);
  });

  it('is a no-op when PostHog is not loaded', () => {
    vi.stubGlobal('window', {});
    expect(() => trackRunCommandCopied('qwen3.5-27b-q4', 'llama.cpp')).not.toThrow();
  });
});

describe('trackResultsSeen', () => {
  beforeEach(() => resetPageView());
  afterEach(() => vi.unstubAllGlobals());

  const seen = { vramGb: 8, gpuId: 'rtx-4060', fromUrl: true, fitsCount: 42, device: 'mobile' };

  it('captures results_seen with the hardware, fit count and device', () => {
    const capture = vi.fn();
    vi.stubGlobal('window', { posthog: { capture } });
    trackResultsSeen(seen);
    expect(capture.mock.calls).toEqual([
      ['results_seen', { vram_gb: 8, gpu_id: 'rtx-4060', hardware: 'gpu', from_url: true, fits_count: 42, device: 'mobile' }],
    ]);
  });

  it('marks manually entered VRAM', () => {
    const capture = vi.fn();
    vi.stubGlobal('window', { posthog: { capture } });
    trackResultsSeen({ ...seen, gpuId: null, fromUrl: false });
    expect(capture.mock.calls[0][1]).toMatchObject({ gpu_id: null, hardware: 'manual', from_url: false });
  });

  it('fires once per page view', () => {
    const capture = vi.fn();
    vi.stubGlobal('window', { posthog: { capture } });
    trackResultsSeen(seen);
    trackResultsSeen({ ...seen, vramGb: 24 });
    expect(capture).toHaveBeenCalledTimes(1);
    resetPageView();
    trackResultsSeen({ ...seen, vramGb: 24 });
    expect(capture).toHaveBeenCalledTimes(2);
  });
});

describe('deviceClass', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('uses the 600px mobile breakpoint', () => {
    const matchMedia = vi.fn((q) => ({ matches: q === '(max-width: 600px)' }));
    vi.stubGlobal('window', { matchMedia });
    expect(deviceClass()).toBe('mobile');
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    expect(deviceClass()).toBe('desktop');
  });

  it('is null during SSR', () => {
    vi.stubGlobal('window', undefined);
    expect(deviceClass()).toBe(null);
  });
});

describe('createInputTracker', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('uses an 800 ms quiet period by default', () => {
    expect(INPUT_TRACK_DELAY_MS).toBe(800);
  });

  it('sends one event with the final value of a typing burst', () => {
    const send = vi.fn();
    const t = createInputTracker(send);
    // Typing "24.5": 2 → 24 → 24 (the "." alone doesn't change the number) → 24.5
    for (const v of [2, 24, 24, 24.5]) {
      t.update(v);
      vi.advanceTimersByTime(150);
    }
    expect(send).not.toHaveBeenCalled();
    vi.advanceTimersByTime(INPUT_TRACK_DELAY_MS);
    expect(send.mock.calls).toEqual([[24.5]]);
  });

  it('coalesces spinner clicks into one event', () => {
    const send = vi.fn();
    const t = createInputTracker(send, { initial: 1 });
    for (const v of [2, 3, 4]) {
      t.update(v);
      vi.advanceTimersByTime(300);
    }
    vi.advanceTimersByTime(INPUT_TRACK_DELAY_MS);
    expect(send.mock.calls).toEqual([[4]]);
  });

  it('skips a value equal to the last one sent', () => {
    const send = vi.fn();
    const t = createInputTracker(send);
    t.update(24);
    vi.advanceTimersByTime(INPUT_TRACK_DELAY_MS);
    // Edit away and back within one burst: the final value is unchanged
    t.update(245);
    t.update(24);
    vi.advanceTimersByTime(INPUT_TRACK_DELAY_MS);
    expect(send.mock.calls).toEqual([[24]]);
  });

  it('skips a value equal to the initial one', () => {
    const send = vi.fn();
    const t = createInputTracker(send, { initial: 1 });
    t.update(2);
    t.update(1);
    vi.advanceTimersByTime(INPUT_TRACK_DELAY_MS);
    expect(send).not.toHaveBeenCalled();
  });

  it('null cancels the pending send', () => {
    const send = vi.fn();
    const t = createInputTracker(send);
    t.update(8);
    t.update(null);
    vi.advanceTimersByTime(INPUT_TRACK_DELAY_MS);
    t.flush();
    expect(send).not.toHaveBeenCalled();
  });

  it('flush sends the pending value at once, and only once', () => {
    const send = vi.fn();
    const t = createInputTracker(send);
    t.update(16);
    t.flush();
    expect(send.mock.calls).toEqual([[16]]);
    vi.advanceTimersByTime(INPUT_TRACK_DELAY_MS);
    t.flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('flush with nothing pending sends nothing', () => {
    const send = vi.fn();
    createInputTracker(send).flush();
    expect(send).not.toHaveBeenCalled();
  });
});

describe('trackUseCaseSelected', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('captures use_case_selected with the chip', () => {
    const capture = vi.fn();
    vi.stubGlobal('window', { posthog: { capture } });
    trackUseCaseSelected('coding');
    expect(capture.mock.calls).toEqual([['use_case_selected', { use_case: 'coding' }]]);
  });
});
