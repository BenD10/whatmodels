import { error } from '@sveltejs/kit';
import { VRAM_TIERS, parseTierSlug, tierSlug } from '$lib/pages.js';
import { tierTarget } from '$lib/redirects.js';

// The VRAM-tier pages were folded into the tool (?vram=N); each old URL is a
// stub that sends people there. No client JS: the stub only redirects.
export const csr = false;

export function entries() {
  return VRAM_TIERS.map((size) => ({ size: tierSlug(size) }));
}

export function load({ params }) {
  const size = parseTierSlug(params.size);
  if (size == null) error(404, 'VRAM tier not found');
  return { to: tierTarget(size), label: `the tool, with ${size} GB of VRAM entered` };
}
