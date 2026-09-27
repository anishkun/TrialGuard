// Fails if any production dependency carries a licence excluded by docs/15-architecture.md §15.13.
// Input: `pnpm licenses list --prod --json` on stdin.
const FORBIDDEN = /AGPL|SSPL|BUSL|BSL|Commons-Clause|Elastic-2/i;
let input = '';
for await (const chunk of process.stdin) input += chunk;
const byLicence = JSON.parse(input);
const bad = Object.entries(byLicence).filter(([licence]) => FORBIDDEN.test(licence));
const unknown = byLicence.Unknown ?? [];
for (const [licence, pkgs] of bad) for (const p of pkgs) console.error(`forbidden licence ${licence}: ${p.name}@${p.versions?.join(',')}`);
for (const p of unknown) console.error(`unknown licence: ${p.name} — review manually`);
if (bad.length) process.exit(1);
console.log(`licence check ok (${Object.keys(byLicence).length} licence types)`);
