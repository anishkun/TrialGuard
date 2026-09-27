import { z } from 'zod';

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  /** Postgres login role in `tg_app` (same as the API). */
  DATABASE_URL: z.string().optional(),
  /** Required to run as a queue worker; the CLI can run single jobs without it. */
  VALKEY_URL: z.string().optional(),
  TG_DATA_DIR: z.string().default('data'),
  /** Publish refreshed reference data here for the API tasks. */
  TG_REFERENCE_BUCKET: z.string().optional(),
  IPINFO_TOKEN: z.string().optional(),
  /** Concurrent RDAP lookups (registries rate-limit). */
  RDAP_CONCURRENCY: z.coerce.number().int().min(1).max(32).default(4),
  /** Stripe secret key. Unset: usage is not reported (self-hosted, design partners). */
  STRIPE_SECRET_KEY: z.string().optional(),
  /** `event_name` of the Stripe billing meter the overage prices are attached to. */
  STRIPE_METER_EVENT: z.string().default('trialguard_evaluations'),
});

export type WorkerConfig = z.infer<typeof Env>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const parsed = Env.safeParse(source);
  if (!parsed.success) throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

/** When each job runs (docs/09-data-sources.md §9.8 refresh cadence). */
export const SCHEDULES = [
  { id: 'refresh-tor', everyMs: 3600_000, job: { name: 'refresh-reference', data: { datasets: ['tor'], mmdb: false } } },
  {
    id: 'refresh-lists',
    everyMs: 24 * 3600_000,
    job: { name: 'refresh-reference', data: { datasets: ['disposable', 'vpn', 'datacenter'], mmdb: true } },
  },
  { id: 'purge-raw', everyMs: 15 * 60_000, job: { name: 'purge-raw', data: {} } },
  // Completed days only, so hourly just bounds how late a day is reported after midnight UTC.
  { id: 'report-usage', everyMs: 3600_000, job: { name: 'report-usage', data: {} } },
] as const;
