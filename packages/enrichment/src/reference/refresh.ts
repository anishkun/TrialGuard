import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DATASETS, ipinfoLiteUrl, MMDB_FILE, type DatasetName } from './sources.ts';

export interface Manifest {
  [file: string]: { updatedAt: string; count: number; sources: string[] };
}

export interface RefreshOutcome {
  dataset: string;
  status: 'updated' | 'unchanged' | 'rejected' | 'failed';
  count?: number;
  previous?: number;
  detail?: string;
}

export interface RefreshOptions {
  dir: string;
  datasets?: DatasetName[];
  /** Replace even if the sanity checks fail (operator override). */
  force?: boolean;
  ipinfoToken?: string;
  /** Also download the ASN/country MMDB (needs `ipinfoToken`). Default: only when refreshing everything. */
  mmdb?: boolean;
  fetch?: typeof fetch;
  now?: () => Date;
}

const MAX_SHRINK = 0.05;
const MAX_GROWTH = 0.25;

/**
 * Download, merge and atomically replace reference datasets (docs/09-data-sources.md §9.9).
 * A dataset whose merged size shrinks by > 5 % or grows by > 25 % versus the previous copy is
 * **not** replaced — that usually means an upstream broke — unless `force` is set.
 * One failing source fails its dataset; the previous copy stays in service.
 */
export async function refreshReferenceData(opts: RefreshOptions): Promise<RefreshOutcome[]> {
  const doFetch = opts.fetch ?? fetch;
  const now = opts.now ?? (() => new Date());
  await mkdir(opts.dir, { recursive: true });
  const manifest = await readManifest(opts.dir);
  const outcomes: RefreshOutcome[] = [];

  for (const name of opts.datasets ?? (Object.keys(DATASETS) as DatasetName[])) {
    const ds = DATASETS[name];
    try {
      const merged = new Set<string>();
      for (const src of ds.sources) {
        for (const item of src.parse(await fetchText(doFetch, src.url, src.name))) merged.add(item);
      }
      const previous = manifest[ds.file]?.count;
      const count = merged.size;
      if (previous !== undefined && !opts.force) {
        if (count < previous * (1 - MAX_SHRINK) || count > previous * (1 + MAX_GROWTH)) {
          outcomes.push({ dataset: name, status: 'rejected', count, previous, detail: 'size change outside sanity bounds' });
          continue;
        }
      }
      const body = [...merged].sort().join('\n') + '\n';
      const path = join(opts.dir, ds.file);
      const existing = await readFile(path, 'utf8').catch(() => null);
      await atomicWrite(path, body);
      manifest[ds.file] = { updatedAt: now().toISOString(), count, sources: ds.sources.map((s) => s.name) };
      outcomes.push({ dataset: name, status: existing === body ? 'unchanged' : 'updated', count, previous });
    } catch (err) {
      outcomes.push({ dataset: name, status: 'failed', detail: (err as Error).message });
    }
  }

  if (opts.ipinfoToken && (opts.mmdb ?? (!opts.datasets || opts.datasets.length === 0))) {
    try {
      const res = await doFetch(ipinfoLiteUrl(opts.ipinfoToken), { signal: AbortSignal.timeout(300_000) });
      if (!res.ok) throw new Error(`ipinfo-lite: HTTP ${res.status}`);
      await atomicWrite(join(opts.dir, MMDB_FILE), Buffer.from(await res.arrayBuffer()));
      manifest[MMDB_FILE] = { updatedAt: now().toISOString(), count: 1, sources: ['ipinfo-lite'] };
      outcomes.push({ dataset: 'mmdb', status: 'updated' });
    } catch (err) {
      outcomes.push({ dataset: 'mmdb', status: 'failed', detail: (err as Error).message });
    }
  }

  await atomicWrite(join(opts.dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return outcomes;
}

export async function readManifest(dir: string): Promise<Manifest> {
  try {
    return JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8')) as Manifest;
  } catch {
    return {};
  }
}

/** One retry: upstreams are GitHub raw files and public JSON, and transient failures are common. */
async function fetchText(doFetch: typeof fetch, url: string, name: string): Promise<string> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await doFetch(url, { signal: AbortSignal.timeout(180_000) });
      if (res.ok) return await res.text();
      lastError = new Error(`${name}: HTTP ${res.status}`);
      if (res.status < 500) break;
    } catch (err) {
      lastError = new Error(`${name}: ${(err as Error).message}`);
    }
  }
  throw lastError;
}

/** Write to a temp file and rename, so readers never see a half-written list. */
async function atomicWrite(path: string, data: string | Buffer): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}
