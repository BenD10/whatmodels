import { PRIMER_DATA_PATH } from '$lib/redirects.js';

// The dataset docs moved into the primer (#data); /data/ is a stub to them.
// The dataset files beside it (/data/models.json, /data/gpus.json) are
// unchanged. Still written as data/index.html (served at /data/): a data.html
// beside a data/ directory would be shadowed on GitHub Pages.
export const trailingSlash = 'always';
export const csr = false;

export function load() {
  return { to: PRIMER_DATA_PATH, label: 'the dataset section of How it works' };
}
