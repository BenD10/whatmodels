import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { afterNextPaint, whenIdle } from './schedule.js';

describe('afterNextPaint', () => {
  let frames;
  beforeEach(() => {
    vi.useFakeTimers();
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (cb) => frames.push(cb));
    vi.stubGlobal('cancelAnimationFrame', (id) => { frames[id - 1] = null; });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const paint = () => frames.splice(0).forEach((cb) => cb?.());

  it('runs in a task after the next frame, not before it', () => {
    const fn = vi.fn();
    afterNextPaint(fn);
    vi.runAllTimers();
    expect(fn).not.toHaveBeenCalled();
    paint();
    expect(fn).not.toHaveBeenCalled(); // not inside the frame either
    vi.runAllTimers();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('cancel before the frame or before the task drops it', () => {
    const a = vi.fn();
    const b = vi.fn();
    const cancelA = afterNextPaint(a);
    const cancelB = afterNextPaint(b);
    cancelA();
    paint();
    cancelB();
    vi.runAllTimers();
    expect(a).not.toHaveBeenCalled();
    expect(b).not.toHaveBeenCalled();
  });

  it('falls back to a plain task without requestAnimationFrame (SSR, tests)', () => {
    vi.stubGlobal('requestAnimationFrame', undefined);
    const fn = vi.fn();
    afterNextPaint(fn);
    vi.runAllTimers();
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('whenIdle', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('uses requestIdleCallback with the timeout when there is one', () => {
    const ric = vi.fn(() => 7);
    const cic = vi.fn();
    vi.stubGlobal('requestIdleCallback', ric);
    vi.stubGlobal('cancelIdleCallback', cic);
    const fn = () => {};
    const cancel = whenIdle(fn, 500);
    expect(ric).toHaveBeenCalledWith(fn, { timeout: 500 });
    cancel();
    expect(cic).toHaveBeenCalledWith(7);
  });

  it('falls back to a short timer, which cancel stops', () => {
    vi.stubGlobal('requestIdleCallback', undefined);
    const fn = vi.fn();
    whenIdle(fn);
    vi.runAllTimers();
    expect(fn).toHaveBeenCalledTimes(1);
    const other = vi.fn();
    whenIdle(other)();
    vi.runAllTimers();
    expect(other).not.toHaveBeenCalled();
  });
});
