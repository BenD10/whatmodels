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
 * The home tool's rows: RESULT_MODEL_FIELDS plus what its top pick and run
 * commands need. Kept out of the GPU and VRAM pages' inline data, which show
 * neither (about 2.5 KiB gzipped of HTML on each).
 */
export const HOME_MODEL_FIELDS = [
  ...RESULT_MODEL_FIELDS,
  'mmlu_kind', // which MMLU the score is; the top pick ranks MMLU-Pro only
  'id', // run_command_copied's model_id (only where rowId() can't derive it)
  'gguf_repo', // run commands (runCommands.js)
  'gguf_shards',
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

/** Row id suffix per quantization; keep in step with slugify_model_id in scripts/models/model_script_utils.py. */
const ID_SUFFIX = { Q8_0: 'q8', Q4_K_M: 'q4', Q4_K_S: 'q4ks', fp16: 'fp16' };

/**
 * The id add_model.py gives a row: ("Qwen3.8 27B", "Q4_K_M") → "qwen3.8-27b-q4".
 * @param {string} name
 * @param {string} quantization
 * @returns {string}
 */
export function modelRowId(name, quantization) {
  const slug = name
    .toLowerCase()
    .replace(/\+/g, ' plus ')
    .replace(/[^a-z0-9.]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .replace(/\.(?![0-9])/g, ''); // dots only inside version numbers
  const suffix = ID_SUFFIX[quantization];
  return suffix ? `${slug}-${suffix}` : slug;
}

/** A home row's models.json id, stored or derived (see homeModels). */
export function rowId(row) {
  return row.id ?? modelRowId(row.name, row.quantization);
}

/**
 * models.json rows cut down to HOME_MODEL_FIELDS (virtual:result-models),
 * leaving out what can be read back for free, to keep the home JS small:
 * `id` when it is the one modelRowId() derives (all but a few legacy rows;
 * read it with rowId()), and `gguf_shards` when it is 1 or null (runCommands
 * treats a missing count as one file).
 * @param {Array} models
 * @returns {Array}
 */
export function homeModels(models) {
  return models.map((m) => {
    const row = pickFields(m, HOME_MODEL_FIELDS);
    if (row.id === modelRowId(m.name, m.quantization)) delete row.id;
    if (row.gguf_shards == null || row.gguf_shards === 1) delete row.gguf_shards;
    return row;
  });
}

/**
 * Pack rows column by column for the home bundle: { keys, cols } where
 * cols[i][r] is row r's keys[i] (null when absent). Gzips about 12% smaller
 * than an array of objects. unpackColumns() reverses it exactly.
 * @param {Array<object>} rows
 * @returns {{ keys: string[], cols: Array<Array> }}
 */
export function packColumns(rows) {
  const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  // A null that is really in the data is kept apart from an absent field
  const absent = keys.filter((k) => rows.some((r) => !(k in r)));
  for (const k of absent) {
    if (rows.some((r) => k in r && r[k] === null)) throw new Error(`packColumns: ${k} is both absent and null`);
  }
  return { keys, absent, cols: keys.map((k) => rows.map((r) => (k in r ? r[k] : null))) };
}

/**
 * Rows back from packColumns(): fields listed in `absent` are left out
 * where the column holds null, as they were in the original rows.
 * @param {{ keys: string[], absent: string[], cols: Array<Array> }} packed
 * @returns {Array<object>}
 */
export function unpackColumns({ keys, absent, cols }) {
  return cols[0].map((_, r) => {
    const row = {};
    keys.forEach((k, i) => {
      const v = cols[i][r];
      if (v !== null || !absent.includes(k)) row[k] = v;
    });
    return row;
  });
}
