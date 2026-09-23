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
    /** Base64 32-byte key-encryption key (dev / self-hosted). Production uses KMS. */
    TG_MASTER_KEY: z.string().optional(),
    TRUST_PROXY: z
      .enum(['true', 'false'])
      .default('false')
      .transform((v) => v === 'true'),
    REFERENCE_RELOAD_SECONDS: z.coerce.number().int().min(30).default(300),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV !== 'production') return;
    for (const key of ['DATABASE_URL', 'VALKEY_URL', 'TG_MASTER_KEY'] as const) {
      if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required in production` });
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
