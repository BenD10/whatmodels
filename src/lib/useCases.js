/**
 * "What will you use it for?": the home tool's use-case chips, and how a chip
 * combines with the filters a visitor sets by hand. Pure functions; imports
 * nothing, so the home page pays only for this file.
 *
 * URL: `use=coding|images|agents` (absent = general). The explicit filters keep
 * their own params as before: `sort`, `ctx`, `speed`, `feat`.
 *
 * Merge rule, chip defaults + explicit filters ("the stricter one wins"):
 *   - context: the larger of the chip's minimum and the visitor's `ctx`;
 *   - features: the chip's features plus the visitor's `feat` (union);
 *   - speed: the visitor's `speed` only (no chip sets one);
 *   - ranking: the visitor's `sort` (a legacy link, or the "Ranked by" control)
 *     if set, otherwise the chip's.
 * So a filter set by hand is never ignored and never loosens a chip, results
 * only shrink by something the summary line names, and an old `sort=` / `feat=`
 * link (no `use=`, so General: no defaults) resolves exactly as it did.
 * Picking a chip clears an explicit ranking, so the chip decides the order.
 */

/** @typedef {'general'|'coding'|'images'|'agents'} UseCase */

/** Coding and agent work want long context (ADR 0007). */
export const LONG_CONTEXT_K = 128;

/** Each chip's defaults. General is the tool as it was: MMLU, no minimum, no feature. */
export const USE_CASES = [
  { id: 'general', label: 'General', sortBy: 'mmlu', minContextK: null, features: [] },
  { id: 'coding', label: 'Coding', sortBy: 'swe-bench', minContextK: LONG_CONTEXT_K, features: [] },
  { id: 'images', label: 'Images', sortBy: 'mmlu', minContextK: null, features: ['vision'] },
  { id: 'agents', label: 'Agents', sortBy: 'swe-bench', minContextK: LONG_CONTEXT_K, features: ['tool_use'] },
];

const SORTS = ['mmlu', 'swe-bench'];

/** @param {string|null|undefined} id @returns {typeof USE_CASES[number]} */
export function useCaseDefaults(id) {
  return USE_CASES.find((u) => u.id === id) ?? USE_CASES[0];
}

/**
 * The use case a URL asks for: `use=`, validated; anything else is General.
 * @param {URLSearchParams} params
 * @returns {UseCase}
 */
export function parseUseCase(params) {
  const raw = params.get('use');
  return USE_CASES.some((u) => u.id === raw) ? /** @type {UseCase} */ (raw) : 'general';
}

/**
 * An explicit ranking from the URL: `sort=swe-bench|mmlu`, or the legacy
 * `agentic=1` (SWE-bench). null when the link doesn't set one.
 * @param {URLSearchParams} params
 * @returns {'mmlu'|'swe-bench'|null}
 */
export function parseExplicitSort(params) {
  const raw = params.get('sort');
  if (SORTS.includes(raw)) return /** @type {'mmlu'|'swe-bench'} */ (raw);
  return params.get('agentic') === '1' ? 'swe-bench' : null;
}

/** The `use=` value to write: null for General, so plain links stay plain. */
export function useParam(useCase) {
  return useCaseDefaults(useCase).id === 'general' ? null : useCaseDefaults(useCase).id;
}

/**
 * The `sort=` value to write for an explicit ranking: null when there is none
 * or it matches what the chip ranks by anyway.
 */
export function sortParam(useCase, explicitSort) {
  return explicitSort && explicitSort !== useCaseDefaults(useCase).sortBy ? explicitSort : null;
}

/**
 * The explicit ranking to keep after the visitor picks `sortBy` in the
 * "Ranked by" control: null when it's the chip's own ranking.
 */
export function explicitSortFor(useCase, sortBy) {
  return sortBy === useCaseDefaults(useCase).sortBy ? null : sortBy;
}

/**
 * What the results use: the chip's defaults merged with the explicit filters
 * (see the rule at the top of this file).
 *
 * @param {{ useCase?: string, sortBy?: string|null, minContextK?: number|null, minTokPerSec?: number|null, requiredFeatures?: string[] }} f
 * @returns {{ sortBy: string, minContextK: number|null, minTokPerSec: number|null, requiredFeatures: string[] }}
 */
export function resolveFilters({ useCase = 'general', sortBy = null, minContextK = null, minTokPerSec = null, requiredFeatures = [] }) {
  const d = useCaseDefaults(useCase);
  const ctx = [d.minContextK, minContextK].filter((v) => v != null);
  return {
    sortBy: sortBy ?? d.sortBy,
    minContextK: ctx.length > 0 ? Math.max(...ctx) : null,
    minTokPerSec,
    requiredFeatures: [...new Set([...d.features, ...requiredFeatures])],
  };
}
