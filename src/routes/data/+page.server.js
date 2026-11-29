import gpus from '$lib/data/gpus.json';
import models from '$lib/data/models.json';
import { datasetPageData } from '$lib/server/pageData.js';

// The docs page quotes row counts only; the dataset itself is /data/*.json
export function load() {
  return datasetPageData(models, gpus);
}
