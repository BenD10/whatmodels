import { error } from '@sveltejs/kit';
import gpus from '$lib/data/gpus.json';
import models from '$lib/data/models.json';
import { VRAM_TIERS, parseTierSlug, tierSlug } from '$lib/pages.js';
import { tierPageData } from '$lib/server/pageData.js';

export function entries() {
  return VRAM_TIERS.map((size) => ({ size: tierSlug(size) }));
}

// A server load, so the page gets its slice of the data inlined in its HTML
// instead of models.json and gpus.json in its JS
export function load({ params }) {
  const size = parseTierSlug(params.size);
  if (size == null) error(404, 'VRAM tier not found');
  return tierPageData(size, models, gpus);
}
