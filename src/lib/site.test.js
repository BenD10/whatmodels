import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// What a page imports, it ships. Code that only runs at prerender lives in
// $lib/server, which SvelteKit refuses to bundle for the browser. These checks
// cover the rest: site.js and format.js are imported by the root layout and
// most components, so they import nothing; and pages that need no fit maths
// (or load it on demand) don't import calculations.js, which would put it in
// their first download.
const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const imports = (source) => [...source.matchAll(/^\s*import\b[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]);

describe('modules every page loads stay light', () => {
  it.each([['./site.js'], ['./format.js']])('%s imports nothing', (path) => {
    expect(imports(read(path))).toEqual([]);
  });

  it.each([
    ['../routes/+layout.svelte'],
    ['../routes/models/+page.svelte'],
    ['../routes/primer/+page.svelte'],
    ['../routes/gpus/+page.svelte'],
    ['../routes/privacy/+page.svelte'],
    ['./components/OgImage.svelte'],
    ['./og.js'],
    ['./hardware.js'],
    ['./titles.js'],
    ['./dataset.js'],
    // Loads the fit maths (yourHardware.js) only when a link names hardware
    ['../routes/model/[slug]/+page.svelte'],
  ])('%s does not import calculations.js', (path) => {
    expect(imports(read(path)).filter((p) => /\/calculations\.js$/.test(p))).toEqual([]);
  });
});
