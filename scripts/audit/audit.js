// Pure helpers for check-audit.js: decide which `npm audit --json` advisories
// fail the build, given an allowlist of reviewed, non-applicable advisories.

export const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical'];

/** The GHSA id at the end of an advisory URL, or the URL itself. */
export function advisoryId(url) {
  const m = /GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}/i.exec(url ?? '');
  return m ? m[0] : url;
}

/**
 * Every advisory in an `npm audit --json` report, once each. A package that is
 * only vulnerable through a dependency lists that dependency's name in `via`,
 * not an advisory object, so only the objects count.
 * @param {object} report  Parsed `npm audit --json` output
 * @returns {Array<{ id: string, package: string, title: string, severity: string, url: string, range: string }>}
 */
export function collectAdvisories(report) {
  const byId = new Map();
  for (const vuln of Object.values(report?.vulnerabilities ?? {})) {
    for (const via of vuln.via ?? []) {
      if (typeof via !== 'object' || via === null) continue;
      const id = advisoryId(via.url);
      if (!byId.has(id)) {
        byId.set(id, { id, package: via.name, title: via.title, severity: via.severity, url: via.url, range: via.range });
      }
    }
  }
  return [...byId.values()];
}

/**
 * Split advisories at or above `level` into failures and allowed ones, and find
 * allowlist entries that are expired or no longer match anything.
 * @param {Array} advisories  From collectAdvisories()
 * @param {Array<{ id: string, expires: string }>} allowlist
 * @param {{ level?: string, today?: string }} [opts]  today as YYYY-MM-DD
 */
export function evaluate(advisories, allowlist, { level = 'high', today = new Date().toISOString().slice(0, 10) } = {}) {
  const min = SEVERITIES.indexOf(level);
  const entries = new Map(allowlist.map((e) => [e.id, e]));
  const failures = [];
  const allowed = [];
  for (const a of advisories) {
    if (SEVERITIES.indexOf(a.severity) < min) continue;
    const entry = entries.get(a.id);
    if (!entry) failures.push({ ...a, why: 'not on the allowlist' });
    else if (entry.expires < today) failures.push({ ...a, why: `allowlist entry expired on ${entry.expires}` });
    else allowed.push({ ...a, entry });
  }
  const present = new Set(advisories.map((a) => a.id));
  const stale = allowlist.filter((e) => !present.has(e.id));
  return { failures, allowed, stale };
}
