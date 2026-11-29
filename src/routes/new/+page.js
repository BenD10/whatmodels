import { RELEASE_NOTES_PATH } from '$lib/pages.js';

// "What's new" moved to the release notes on /models; /new/ is a stub to them.
// Still written as new/index.html (served at /new/), beside the new/<date> stubs.
export const trailingSlash = 'always';
export const csr = false;

export function load() {
  return { to: RELEASE_NOTES_PATH, label: 'the release notes on the Models page' };
}
