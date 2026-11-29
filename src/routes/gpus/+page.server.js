import gpus from '$lib/data/gpus.json';
import { gpuIndexData } from '$lib/server/pageData.js';

// Only what the GPU list shows reaches the page, not gpus.json
export function load() {
  return gpuIndexData(gpus);
}
