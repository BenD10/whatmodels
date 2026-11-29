import { error } from '@sveltejs/kit';
import allModels from '$lib/data/models.json';
import gpus from '$lib/data/gpus.json';
import { modelPages } from '$lib/server/pages.js';
import { modelPageData } from '$lib/server/pageData.js';

const pages = modelPages(allModels);

export function entries() {
  return pages.map((p) => ({ slug: p.slug }));
}

// A server load, so the page gets its slice of the data inlined in its HTML
// instead of models.json and gpus.json in its JS
export function load({ params }) {
  const model = pages.find((p) => p.slug === params.slug);
  if (!model) error(404, 'Model not found');
  return modelPageData(model, gpus);
}
