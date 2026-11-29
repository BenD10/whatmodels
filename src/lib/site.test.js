import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// site.js is imported by the root layout, so whatever it imports ships on every
// page. These checks keep the fit maths (and the data files) out of it, and
// keep the pages that only need site helpers from pulling them in again.
const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const imports = (source) => [...source.matchAll(/^\s*import\b[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1]);

describe('pages that need no fit maths stay light', () => {
  it.each([['./site.js'], ['./format.js']])('%s imports nothing: no calculations, no page facts, no data', (path) => {
    expect(imports(read(path))).toEqual([]);
  });

  it.each([
    ['../routes/+layout.svelte'],
    ['../routes/models/+page.svelte'],
    ['../routes/primer/+page.svelte'],
    ['../routes/gpus/+page.svelte'],
    ['../routes/privacy/+page.svelte'],
    ['./components/OgImage.svelte'],
  ])('%s imports none of calculations.js, pages.js, releases.js', (path) => {
    const heavy = imports(read(path)).filter((p) => /\/(calculations|pages|releases)\.js$/.test(p));
    expect(heavy).toEqual([]);
  });
});
