import 'server-only';
import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { nextCookies } from 'better-auth/next-js';
import { authAccounts, authSessions, authUsers, authVerifications } from '@trialguard/db';
import { getDb } from './server';

/**
 * Dashboard login: Better Auth (MIT, self-hosted), email + password, users stored in our own
 * Postgres (`auth_*` tables from migration 0002) — no third-party identity processor.
 * Single-owner organisations in the MVP; teams and SSO come later (docs/10, deferred screens).
 */
function create() {
  return betterAuth({
    database: drizzleAdapter(getDb(), {
      provider: 'pg',
      schema: { user: authUsers, session: authSessions, account: authAccounts, verification: authVerifications },
    }),
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL,
    emailAndPassword: { enabled: true, minPasswordLength: 10, autoSignIn: true },
    session: { expiresIn: 7 * 24 * 3600, updateAge: 24 * 3600 },
    // Better Auth ships an optional telemetry client; the dashboard never reports to third parties.
    telemetry: { enabled: false },
    plugins: [nextCookies()],
  });
}

type Auth = ReturnType<typeof create>;
const g = globalThis as typeof globalThis & { __trialguardAuth?: Auth };

/** Lazy, so importing this module at build time never needs a database. */
export function getAuth(): Auth {
  g.__trialguardAuth ??= create();
  return g.__trialguardAuth;
}
