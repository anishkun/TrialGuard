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

// --- Usage metering ------------------------------------------------------------------------------

/** Where overage usage goes: Stripe meter events in production (runtime.ts). */
export interface UsageMeter {
  report(event: { customerId: string; value: number; identifier: string; timestamp: Date }): Promise<void>;
}

interface UsageRow {
  tenant_id: string;
  day: string | Date;
  evaluations: number;
  stripe_customer_id: string;
}

/**
 * Send each completed UTC day of live usage to Stripe as one meter event (docs/15-architecture.md
 * §15.9), for Starter and Growth organisations with a subscription. The overage tiers (the plan's
 * included evaluations, then the per-evaluation price) live on the Stripe price, not here. The
 * event identifier is the tenant and day, so if marking the row fails after Stripe accepted it,
 * the retry is deduplicated by Stripe.
 */
export async function reportUsage(db: Db, meter: UsageMeter | null, opts: { batch?: number; log: Logger }): Promise<number> {
  if (!meter) {
    opts.log.info({}, 'usage reporting skipped: Stripe is not configured');
    return 0;
  }
  const rows = rowsOf<UsageRow>(await db.execute(sql`select * from tg_usage_to_report(${opts.batch ?? 500})`));
  for (const r of rows) {
    const day = typeof r.day === 'string' ? r.day.slice(0, 10) : r.day.toISOString().slice(0, 10);
    if (r.evaluations > 0) {
      await meter.report({
        customerId: r.stripe_customer_id,
        value: r.evaluations,
        identifier: `usage:${r.tenant_id}:${day}`,
        timestamp: new Date(`${day}T23:59:59Z`),
      });
    }
    await db.execute(sql`select tg_mark_usage_reported(${r.tenant_id}, ${day}::date)`);
  }
  if (rows.length) opts.log.info({ days: rows.length }, 'usage reported to Stripe');
  return rows.length;
}
