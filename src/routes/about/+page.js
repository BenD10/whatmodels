import { PRIMER_ABOUT_PATH } from '$lib/redirects.js';

// The About page lives in the primer (#about); /about is a stub to it.
export const csr = false;

export function load() {
  return { to: PRIMER_ABOUT_PATH, label: 'the About section of How it works' };
}
