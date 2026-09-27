import { resolve } from 'node:path';
import { KvCache, ValkeyKv } from '@trialguard/core';
import { connectPostgres, type Db } from '@trialguard/db';
import { MemoryCache, RdapClient } from '@trialguard/enrichment';
import type { WorkerConfig } from './config.ts';
import type { Logger, RefreshDeps, UsageMeter } from './jobs/index.ts';

/** Wires job dependencies from configuration; shared by the queue worker and the CLI. */
export interface Runtime {
  refresh: RefreshDeps;
  rdap: RdapClient;
  db: () => Db;
  /** `null` when Stripe is not configured. */
  meter: UsageMeter | null;
  close: () => Promise<void>;
}

function stripeMeter(secretKey: string, eventName: string): UsageMeter {
  let stripe: import('stripe').Stripe | undefined;
  return {
    async report(e) {
      stripe ??= new (await import('stripe')).default(secretKey);
      await stripe.billing.meterEvents.create({
        event_name: eventName,
        identifier: e.identifier,
        timestamp: Math.floor(e.timestamp.getTime() / 1000),
        payload: { stripe_customer_id: e.customerId, value: String(e.value) },
      });
    },
  };
}

export function createRuntime(config: WorkerConfig, log: Logger): Runtime {
  let pg: { db: Db; close: () => Promise<void> } | null = null;
  const kv = config.VALKEY_URL ? new ValkeyKv(config.VALKEY_URL) : null;
  const dir = resolve(config.TG_DATA_DIR);
  const bucket = config.TG_REFERENCE_BUCKET;

  return {
    refresh: {
      dir,
      ipinfoToken: config.IPINFO_TOKEN,
      log,
      ...(bucket && {
        upload: async (d: string) => {
          const { uploadReferenceData } = await import('@trialguard/enrichment/s3');
          return uploadReferenceData(d, bucket);
        },
      }),
    },
    // Results land in the same Valkey cache keys the API reads (`c:rdap:<domain>`).
    rdap: new RdapClient({ cache: kv ? new KvCache(kv) : new MemoryCache(), concurrency: config.RDAP_CONCURRENCY }),
    db: () => {
      if (!config.DATABASE_URL) throw new Error('DATABASE_URL is required for database jobs');
      pg ??= connectPostgres(config.DATABASE_URL, { max: 2 });
      return pg.db;
    },
    meter: config.STRIPE_SECRET_KEY ? stripeMeter(config.STRIPE_SECRET_KEY, config.STRIPE_METER_EVENT) : null,
    close: async () => {
      await pg?.close();
      await kv?.close();
    },
  };
}
