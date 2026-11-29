import gpus from '$lib/data/gpus.json';
import models from '$lib/data/models.json';
import { primerPageData } from '$lib/server/pageData.js';

// The dataset section quotes row counts only; the dataset itself is /data/*.json
export function load() {
  return primerPageData(models, gpus);
}
