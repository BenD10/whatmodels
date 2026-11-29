import { error } from '@sveltejs/kit';
import gpus from '$lib/data/gpus.json';
import models from '$lib/data/models.json';
import { gpuPageData } from '$lib/server/pageData.js';

export function entries() {
  return gpus.map((g) => ({ slug: g.id }));
}

// A server load, so the page gets its slice of the data inlined in its HTML
// instead of models.json and gpus.json in its JS
export function load({ params }) {
  const gpu = gpus.find((g) => g.id === params.slug);
  if (!gpu) error(404, 'GPU not found');
  return gpuPageData(gpu, models, gpus);
}
