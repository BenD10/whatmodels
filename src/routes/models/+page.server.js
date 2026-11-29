import gpus from '$lib/data/gpus.json';
import models from '$lib/data/models.json';
import releases from '$lib/data/releases.json';
import { modelIndexData, releaseNotesData } from '$lib/server/pageData.js';

// Only each model's name, slug and minimum VRAM reach the page, not models.json;
// and the release notes resolved against the data, not releases.json
export function load() {
  return { ...modelIndexData(models), ...releaseNotesData(releases, models, gpus) };
}
