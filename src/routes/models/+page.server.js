import models from '$lib/data/models.json';
import releases from '$lib/data/releases.json';
import { modelIndexData } from '$lib/server/pageData.js';

// Only each model's name, slug and minimum VRAM reach the page, not models.json;
// and only the newest release's date, title and model names, not releases.json
export function load() {
  const { date, title, models_added } = releases[0];
  return { ...modelIndexData(models), latestRelease: { date, title, models: models_added } };
}
