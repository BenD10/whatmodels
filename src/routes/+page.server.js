import gpus from '$lib/data/gpus.json';
import models from '$lib/data/models.json';
import { homePageData } from '$lib/server/pageData.js';

// Counts for the title and description, worked out at prerender
export function load() {
  return homePageData(models, gpus);
}
