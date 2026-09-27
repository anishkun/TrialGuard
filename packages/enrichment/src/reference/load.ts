import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Reader, type Response } from 'maxmind';
import { EmailClassifier } from '../email.ts';
import { IpRangeSet } from '../ip-ranges.ts';
import { LocalIpIntel } from '../ip.ts';
import { parseList } from '../util.ts';
import { readManifest, type Manifest } from './refresh.ts';
import { DATASETS, MMDB_FILE } from './sources.ts';

const CONFIG_DIR = new URL('../../config/', import.meta.url);

export interface ReferenceData {
  email: EmailClassifier;
  ip: LocalIpIntel;
  manifest: Manifest;
  counts: { disposable: number; free: number; tor: number; vpnRanges: number; datacenterRanges: number; mmdb: boolean };
  /** Datasets that are missing or older than 2x their refresh interval (§9.9). */
  stale: string[];
}

/**
 * Load every dataset from `dir` into memory. Missing files load as empty — the service still
 * runs, the dependent rules simply don't fire — and are reported in `stale` for /health.
 */
export async function loadReferenceData(dir: string, now: Date = new Date()): Promise<ReferenceData> {
  const read = (file: string) => readFile(join(dir, file), 'utf8').catch(() => '');
  const [disposable, tor, vpn, datacenter, free, allowlist, manifest, mmdbBuf] = await Promise.all([
    read(DATASETS.disposable.file),
    read(DATASETS.tor.file),
    read(DATASETS.vpn.file),
    read(DATASETS.datacenter.file),
    readFile(new URL('free-email-providers.txt', CONFIG_DIR), 'utf8'),
    readFile(new URL('disposable-allowlist.txt', CONFIG_DIR), 'utf8'),
    readManifest(dir),
    readFile(join(dir, MMDB_FILE)).catch(() => null),
  ]);

  const disposableSet = new Set(parseList(disposable));
  const freeSet = new Set(parseList(free));
  const torSet = new Set(parseList(tor));
  const vpnRanges = IpRangeSet.from(vpn.split('\n'));
  const dcRanges = IpRangeSet.from(datacenter.split('\n'));
  const mmdb = mmdbBuf ? new Reader<Response>(mmdbBuf) : null;

  const stale = Object.values(DATASETS)
    .filter((ds) => {
      const updated = manifest[ds.file]?.updatedAt;
      return !updated || now.getTime() - Date.parse(updated) > 2 * ds.refreshSeconds * 1000;
    })
    .map((ds) => ds.file);

  return {
    email: new EmailClassifier(disposableSet, freeSet, new Set(parseList(allowlist))),
    ip: new LocalIpIntel({ tor: torSet, vpn: vpnRanges, datacenter: dcRanges, mmdb }),
    manifest,
    counts: {
      disposable: disposableSet.size,
      free: freeSet.size,
      tor: torSet.size,
      vpnRanges: vpnRanges.size,
      datacenterRanges: dcRanges.size,
      mmdb: mmdb !== null,
    },
    stale,
  };
}
