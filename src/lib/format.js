/**
 * Display labels for the numbers the site shows: context lengths and speeds.
 * Kept apart from calculations.js so a page or component that only prints
 * "32K" or "~45 tok/s" doesn't ship the fit maths (OgImage and the release
 * notes are on pages that otherwise need none of it). Imports nothing.
 */

/**
 * Format a context value (in K tokens) for display.
 * @param {number} k  Context in K tokens
 * @returns {string}
 */
export function contextLabel(k) {
  if (k >= 1000) return `${(k / 1000).toFixed(0)}M`;
  return `${k}K`;
}

/**
 * Format a tokens/sec value for display.
 * @param {number|null} tps  Tokens per second, or null
 * @returns {string|null}
 */
export function tokLabel(tps) {
  if (tps == null) return null;
  return `~${tps} tok/s`;
}
