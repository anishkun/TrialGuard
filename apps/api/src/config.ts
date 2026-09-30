import { z } from 'zod';

/**
 * Environment. Every external dependency is optional in development so the API runs with zero
 * infrastructure (PGlite + in-memory KV); production requires the real ones.
 */
const Env = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().default(8080),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
    /** Postgres URL for a login role that is a member of `tg_app`. Unset → PGlite (dev only). */
    DATABASE_URL: z.string().optional(),
    /** Where PGlite keeps its data in dev. Unset → in-memory (lost on restart). */
    PGLITE_DIR: z.string().optional(),
    /** Valkey / Redis URL. Unset → in-process store (single instance, dev only). */
    VALKEY_URL: z.string().optional(),
    /** Reference data directory written by `tg-refresh-data`. */
    TG_DATA_DIR: z.string().default('data'),
    /** AWS KMS key id / alias for tenant data keys (production). */
    TG_KMS_KEY_ID: z.string().optional(),
    /** Base64 32-byte key-encryption key (dev / self-hosted), used when TG_KMS_KEY_ID is unset. */
    TG_MASTER_KEY: z.string().optional(),
    /**
     * How many proxy hops to trust for the client IP (used by /v1/client-tokens). Production is
     * CloudFront then the load balancer: 2. Never `true` behind a CDN — trusting every
     * X-Forwarded-For entry would let a client forge the IP its token is bound to.
     */
    TRUST_PROXY: z
      .string()
      .default('false')
      .transform((v, ctx) => {
        if (v === 'false' || v === '0') return false;
        if (v === 'true') return true;
        const n = Number(v);
        if (Number.isInteger(n) && n > 0 && n < 10) return n;
        ctx.addIssue({ code: 'custom', message: 'TRUST_PROXY must be false, true or a hop count' });
        return z.NEVER;
      }),
    /**
     * Per-tenant `evaluate` limit. NFR-1.4 is 100/s per tenant, so the default is twice that:
     * a tenant at the target must never see a 429.
     */
    RATE_LIMIT_EVALUATE_PER_MINUTE: z.coerce.number().int().positive().default(12_000),
    /** Per client IP; the SDK asks for one token per page view. */
    RATE_LIMIT_CLIENT_TOKENS_PER_IP_PER_MINUTE: z.coerce.number().int().positive().default(30),
    /**
     * Load shedding (src/shedding.ts): refuse scoring requests beyond this many in flight per
     * process, and a growing share while the event loop lags by more than SHED_EVENT_LOOP_LAG_MS.
     * 0 turns either signal off.
     */
    SHED_MAX_INFLIGHT: z.coerce.number().int().min(0).default(100),
    SHED_EVENT_LOOP_LAG_MS: z.coerce.number().int().min(0).default(100),
    REFERENCE_RELOAD_SECONDS: z.coerce.number().int().min(30).default(300),
    /** S3 bucket the worker publishes reference data to; API tasks sync from it. Unset → local dir only. */
    TG_REFERENCE_BUCKET: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    for (const key of ['DATABASE_URL', 'VALKEY_URL'] as const) {
      if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required in production` });
    }
    if (!env.TG_KMS_KEY_ID && !env.TG_MASTER_KEY) {
      ctx.addIssue({ code: 'custom', path: ['TG_KMS_KEY_ID'], message: 'TG_KMS_KEY_ID (or TG_MASTER_KEY) is required in production' });
    }
  });

export type Config = z.infer<typeof Env>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const parsed = Env.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
