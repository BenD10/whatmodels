import { error } from '@sveltejs/kit';
import releases from '$lib/data/releases.json';
import { releaseDateLabel } from '$lib/server/releases.js';
import { releasePath } from '$lib/site.js';

// Each release's page moved to its #<date> anchor in the release notes on
// /models; the old URL is a stub to it.
export const csr = false;

export function entries() {
  return releases.map((r) => ({ date: r.date }));
}

export function load({ params }) {
  const release = releases.find((r) => r.date === params.date);
  if (!release) error(404, 'Release not found');
  return { to: releasePath(release.date), label: `the ${releaseDateLabel(release.date)} release notes on the Models page` };
}
