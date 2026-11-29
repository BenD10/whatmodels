#!/usr/bin/env node
// `npm audit`, gated at high, with a dated allowlist for advisories that don't
// apply to a static site (see allowlist.js):
//
//   node scripts/audit/check-audit.js             # exit 1 on any high/critical advisory not allowlisted
//   node scripts/audit/check-audit.js --level=moderate
//
// `npm run audit:check` runs it; CI runs it in the "npm audit" job.

import { execFileSync } from 'node:child_process';
import { allowlist } from './allowlist.js';
import { collectAdvisories, evaluate } from './audit.js';

const level = process.argv.find((a) => a.startsWith('--level='))?.split('=')[1] ?? 'high';

let raw;
try {
  raw = execFileSync('npm', ['audit', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
} catch (err) {
  // npm audit exits non-zero whenever it finds anything; the JSON is still on stdout
  raw = err.stdout;
}
if (!raw) {
  console.error('npm audit produced no output');
  process.exit(2);
}

const advisories = collectAdvisories(JSON.parse(raw));
const { failures, allowed, stale } = evaluate(advisories, allowlist, { level });

for (const a of allowed) console.log(`allowed  ${a.severity.padEnd(8)} ${a.id} ${a.package}: ${a.title} (until ${a.entry.expires})`);
for (const e of stale) console.log(`note: allowlist entry ${e.id} (${e.package}) no longer matches any advisory; delete it from scripts/audit/allowlist.js`);
for (const a of failures) console.error(`FAIL     ${a.severity.padEnd(8)} ${a.id} ${a.package}: ${a.title} (${a.why}) ${a.url}`);

const below = advisories.length - allowed.length - failures.length;
console.log(`${advisories.length} advisories: ${failures.length} failing, ${allowed.length} allowlisted, ${below} below ${level}`);
process.exit(failures.length > 0 ? 1 : 0);
