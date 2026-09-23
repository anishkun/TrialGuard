#!/usr/bin/env node
/**
 * Refresh reference data into a directory (default ./data).
 *   pnpm --filter @trialguard/enrichment refresh-data [--dir ./data] [--force] [tor disposable …]
 * Set IPINFO_TOKEN to also download the IPinfo Lite ASN/country database.
 */
import { resolve } from 'node:path';
import { refreshReferenceData } from '../reference/refresh.ts';
import { DATASETS, type DatasetName } from '../reference/sources.ts';

const args = process.argv.slice(2);
const dirIdx = args.indexOf('--dir');
const dir = resolve(dirIdx >= 0 ? args[dirIdx + 1]! : process.env.TG_DATA_DIR ?? 'data');
const force = args.includes('--force');
const datasets = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--dir') as DatasetName[];
for (const d of datasets) {
  if (!(d in DATASETS)) {
    console.error(`unknown dataset "${d}"; expected one of: ${Object.keys(DATASETS).join(', ')}`);
    process.exit(2);
  }
}

const outcomes = await refreshReferenceData({
  dir,
  force,
  datasets: datasets.length ? datasets : undefined,
  ipinfoToken: process.env.IPINFO_TOKEN,
});
for (const o of outcomes) {
  const size = o.count !== undefined ? ` ${o.previous ?? '∅'} → ${o.count}` : '';
  console.log(`${o.status.padEnd(9)} ${o.dataset}${size}${o.detail ? `  (${o.detail})` : ''}`);
}
process.exitCode = outcomes.some((o) => o.status === 'failed' || o.status === 'rejected') ? 1 : 0;
