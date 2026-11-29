// Advisories that `npm audit` reports at high or critical but that don't apply
// to this site, with the reason and a date after which the check fails again.
// The site is prerendered to static files on GitHub Pages: no Node server, no
// SvelteKit remote functions, no form actions, no cookies set by the app.
//
// Keep entries few and dated. Remove one as soon as the dependency is upgraded
// past the advisory (check-audit.js prints a note when an entry is stale).

export const allowlist = [
  {
    id: 'GHSA-3r8g-jcqq-3p5j',
    package: '@sveltejs/kit',
    reason:
      'DoS while parsing form data from a remote functions `form`: server-side only. The site is fully ' +
      'prerendered (adapter-static) and defines no remote functions. Fixed only in kit 3.1.1+; ' +
      'the SvelteKit 3 migration (T8) removes this entry.',
    expires: '2027-01-31',
  },
];
