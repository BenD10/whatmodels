/**
 * Lightweight PostHog event helpers.
 * Safe to call during SSR / dev (no-ops when posthog isn't loaded).
 */

import { debounce } from './debounce.js';

/** Quiet period after the last keystroke or spinner click before an input is tracked. */
export const INPUT_TRACK_DELAY_MS = 800;

function capture(event, properties) {
  if (typeof window !== 'undefined' && window.posthog) {
    window.posthog.capture(event, properties);
  }
}

export function trackGpuSelected(gpuName, vramGb, bandwidthGbps) {
  capture('gpu_selected', {
    gpu_name: gpuName,
    vram_gb: vramGb,
    bandwidth_gbps: bandwidthGbps,
  });
}

export function trackManualVram(vramGb) {
  capture('manual_vram_entered', { vram_gb: vramGb });
}

export function trackFilterChanged(filterName, value) {
  capture('filter_changed', { filter_name: filterName, value });
}

/** A "What will you use it for?" chip picked on the home tool: general, coding, images or agents. */
export function trackUseCaseSelected(useCase) {
  capture('use_case_selected', { use_case: useCase });
}

/**
 * Wrap a tracking call for a free-form input (number or text field) so that a
 * burst of keystrokes or spinner clicks sends one event with the final value.
 *
 * - `update(value)`: the input's current value; sent after `delayMs` of quiet.
 *   `null` (empty or invalid input) cancels any pending send.
 * - `flush()`: send the pending value now (call on blur and on unmount).
 * - A value equal to the last one sent (or to `initial`) is not sent again.
 */
export function createInputTracker(send, { delayMs = INPUT_TRACK_DELAY_MS, initial } = {}) {
  let lastSent = initial ?? null;
  const sendIfChanged = debounce((value) => {
    if (value === lastSent) return;
    lastSent = value;
    send(value);
  }, delayMs);

  return {
    update(value) {
      if (value == null) sendIfChanged.cancel();
      else sendIfChanged(value);
    },
    flush: sendIfChanged.flush,
    cancel: sendIfChanged.cancel,
  };
}

// Events that should fire at most once per page view. Cleared on every
// client-side navigation by resetPageView() (called from +layout.svelte).
const firedThisPageView = new Set();

export function resetPageView() {
  firedThisPageView.clear();
}

export function trackNotifyFormViewed(vramTier, pageType) {
  if (firedThisPageView.has('notify_form_viewed')) return;
  firedThisPageView.add('notify_form_viewed');
  capture('notify_form_viewed', { vram_tier: vramTier, page_type: pageType });
}

export function trackNotifyFormSubmitted(vramTier, pageType) {
  capture('notify_form_submitted', { vram_tier: vramTier, page_type: pageType });
}

export function trackAffiliateClick(gpuId, pageType, placement, marketplace) {
  capture('affiliate_click', { gpu_id: gpuId, page_type: pageType, placement, marketplace });
}

/**
 * A run command copied. `tool` is 'ollama' or 'llama.cpp'; `pageType` says
 * where ('model' or 'home'), so copies made in the tool can be told apart from
 * copies made on model pages; `placement` narrows it down on home
 * ('top_pick' or 'result_row').
 */
export function trackRunCommandCopied(modelId, tool, pageType, placement) {
  const props = { model_id: modelId, tool, page_type: pageType };
  if (placement) props.placement = placement;
  capture('run_command_copied', props);
}

/** Device class for analytics: the site's mobile breakpoint (600px), as in the CSS. */
export function deviceClass() {
  if (typeof window === 'undefined' || !window.matchMedia) return null;
  return window.matchMedia('(max-width: 600px)').matches ? 'mobile' : 'desktop';
}

/**
 * The home tool's answer was on screen: fired once per page view, the first
 * time the results (top pick or first group) are at least half visible.
 * Measures how many visits get as far as seeing an answer.
 *
 * @param {{ vramGb: number, gpuId: string|null, fromUrl: boolean, fitsCount: number, device: string|null }} p
 *   gpuId is null for manually entered VRAM; fromUrl is true when the hardware
 *   came in with the page's URL (a shared link) and wasn't changed since.
 */
export function trackResultsSeen({ vramGb, gpuId, fromUrl, fitsCount, device }) {
  if (firedThisPageView.has('results_seen')) return;
  firedThisPageView.add('results_seen');
  capture('results_seen', {
    vram_gb: vramGb,
    gpu_id: gpuId ?? null,
    hardware: gpuId ? 'gpu' : 'manual',
    from_url: fromUrl,
    fits_count: fitsCount,
    device,
  });
}
