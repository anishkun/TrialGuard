import { sql } from 'drizzle-orm';
import { rowsOf } from '@trialguard/core';
import type { Db } from '@trialguard/db';
import { refreshReferenceData, RdapClient, type DatasetName, type RefreshOutcome } from '@trialguard/enrichment';

/**
 * The worker's jobs as plain functions with their dependencies passed in: unit-testable, runnable
 * from the CLI without Valkey, and wrapped by BullMQ in worker.ts for scheduling and retries.
 */

export interface Logger {
  info: (obj: object, msg: string) => void;
  warn: (obj: object, msg: string) => void;
}

// --- Reference data ------------------------------------------------------------------------------

export interface RefreshDeps {
  dir: string;
  /** Publish to S3 for the API tasks (production). */
  upload?: (dir: string) => Promise<string[]>;
  ipinfoToken?: string;
  fetch?: typeof fetch;
  log: Logger;
}

/**
 * Refresh datasets and publish them. A dataset that fails to download fails the job, so BullMQ
 * retries it; a dataset *rejected* by the sanity bounds (§9.9) is a signal for a human, not
 * something a retry fixes, so it only warns. Either way the previous copy stays in service.
 */
export async function refreshReference(deps: RefreshDeps, data: { datasets?: string[]; mmdb?: boolean }): Promise<RefreshOutcome[]> {
  const outcomes = await refreshReferenceData({
    dir: deps.dir,
    datasets: data.datasets as DatasetName[] | undefined,
    ipinfoToken: deps.ipinfoToken,
    mmdb: data.mmdb,
    fetch: deps.fetch,
  });
  for (const o of outcomes) {
    const level = o.status === 'failed' || o.status === 'rejected' ? 'warn' : 'info';
    deps.log[level]({ dataset: o.dataset, status: o.status, count: o.count, previous: o.previous, detail: o.detail }, 'reference dataset');
  }
  if (deps.upload && outcomes.some((o) => o.status === 'updated')) {
    const files = await deps.upload(deps.dir);
    deps.log.info({ files }, 'reference data published');
  }
  const failed = outcomes.filter((o) => o.status === 'failed');
  if (failed.length) throw new Error(`reference refresh failed: ${failed.map((f) => `${f.dataset} (${f.detail})`).join('; ')}`);
  return outcomes;
}

// --- Retention -----------------------------------------------------------------------------------

/**
 * Null raw email / IP / UA past their retention date, across tenants, in batches (FR-8.2), via
 * the narrow SECURITY DEFINER function from migration 0002. Stops after `maxBatches` so one run
 * never holds the database for long; the next scheduled run continues.
 */
export async function purgeRaw(db: Db, opts: { batch?: number; maxBatches?: number; log: Logger }): Promise<number> {
  const batch = opts.batch ?? 1000;
  let total = 0;
  for (let i = 0; i < (opts.maxBatches ?? 50); i++) {
    const [row] = rowsOf<{ n: number }>(await db.execute(sql`select tg_purge_expired_raw(${batch}) as n`));
    const n = Number(row?.n ?? 0);
    total += n;
    if (n < batch) break;
  }
  if (total) opts.log.info({ purged: total }, 'raw PII purged past retention');
  return total;
}

// --- Domain age ----------------------------------------------------------------------------------

/** Look up one domain and cache it where the API reads (`c:rdap:<domain>` in Valkey). */
export async function rdapLookup(rdap: RdapClient, domain: string): Promise<string | null> {
  const registered = await rdap.lookup(domain);
  return registered ? registered.toISOString() : null;
}
