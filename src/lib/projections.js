/**
 * Slimmed copies of the model rows, for code that ships them to the browser.
 *
 * The result lists (ModelResults and the pages around it) only read the
 * fields the fit, context and speed maths need plus what the cards show, so
 * the home tool's JS bundle and the GPU and VRAM pages' inline data carry
 * those and nothing else: no notes, Hugging Face repos or IDs. The projection
 * runs at build time (the `virtual:result-models` module in vite.config.js and
 * the landing pages' server loads), so models.json stays the only copy of the
 * data. projections.test.js checks that every field the calculations and the
 * result components read is kept.
 *
 * Plain module with no `$lib` imports: vite.config.js loads it directly.
 */

/** Model fields the result lists read; see projections.test.js. */
export const RESULT_MODEL_FIELDS = [
  'name',
  'params_b',
  'quantization',
  'weight_gb',
  'active_weight_gb', // MoE only, absent on dense rows
  'kv_per_1k_gb',
  'max_context_k',
  'layers', // weight offloading (home tool, with system RAM)
  'features',
  'mmlu_score',
  'swe_bench_score',
];

/**
 * A copy of `row` with only `fields`, in that order. Fields the row doesn't
 * have stay absent (not null), so the copy reads exactly like the original.
 * @param {object} row
 * @param {string[]} fields
 * @returns {object}
 */
export function pickFields(row, fields) {
  const out = {};
  for (const f of fields) if (f in row) out[f] = row[f];
  return out;
}

/**
 * models.json rows cut down to RESULT_MODEL_FIELDS.
 * @param {Array} models
 * @returns {Array}
 */
export function resultModels(models) {
  return models.map((m) => pickFields(m, RESULT_MODEL_FIELDS));
}
