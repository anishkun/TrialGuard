/**
 * Typed view of migrations/*.sql for Drizzle queries. The SQL files are the source of truth
 * (they carry the RLS policies); test/db.test.ts round-trips every table to catch drift.
 */
import { boolean, customType, date, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp } from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => 'bytea',
  fromDriver: (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v)),
});

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

export const organisations = pgTable('organisations', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const tenants = pgTable('tenants', {
  id: text('id').primaryKey(),
  orgId: text('org_id').notNull(),
  mode: text('mode', { enum: ['live', 'test'] }).notNull(),
  plan: text('plan', { enum: ['free', 'starter', 'growth', 'scale'] }).notNull().default('free'),
  saltWrapped: bytea('salt_wrapped').notNull(),
  dekWrapped: bytea('dek_wrapped').notNull(),
  tokenSecretWrapped: bytea('token_secret_wrapped').notNull(),
  settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
  evaluationsThisPeriod: integer('evaluations_this_period').notNull().default(0),
  periodResetAt: ts('period_reset_at').notNull(),
  tokenSecretRotatedAt: ts('token_secret_rotated_at'),
  /** When the browser script first fetched a client token (migration 0004, onboarding checklist). */
  firstClientTokenAt: ts('first_client_token_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
});

export const apiKeys = pgTable('api_keys', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  kind: text('kind', { enum: ['secret', 'publishable'] }).notNull(),
  sha256: text('sha256').notNull().unique(),
  last4: text('last4').notNull(),
  /** Full key for publishable keys (public by design); null for secret keys. */
  display: text('display'),
  createdAt: ts('created_at').notNull().defaultNow(),
  /** Revoked from this instant; may be in the future (grace period after a roll). */
  revokedAt: ts('revoked_at'),
});

export type SignupStatusValue = 'trial_active' | 'trial_expired' | 'converted_to_paid' | 'confirmed_abuse' | 'confirmed_legit';
export type ActionValue = 'allow' | 'verify' | 'restrict';

export const signups = pgTable(
  'signups',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    status: text('status').$type<SignupStatusValue>().notNull().default('trial_active'),
    trialEndsAt: ts('trial_ends_at').notNull(),
    score: smallint('score').notNull(),
    action: text('action').$type<ActionValue>().notNull(),
    recommendedAction: text('recommended_action').$type<ActionValue>().notNull(),
    shadowMode: boolean('shadow_mode').notNull(),
    reasons: jsonb('reasons').$type<unknown[]>().notNull(),
    linkedSignups: jsonb('linked_signups').$type<unknown[]>().notNull(),
    signals: jsonb('signals').$type<Record<string, unknown>>().notNull(),
    rulesetVersion: text('ruleset_version').notNull(),
    emailEnc: bytea('email_enc'),
    ipEnc: bytea('ip_enc'),
    uaEnc: bytea('ua_enc'),
    rawPurgeAt: ts('raw_purge_at').notNull(),
    externalUserId: text('external_user_id'),
    metadata: jsonb('metadata').$type<Record<string, string>>().notNull().default({}),
    ja4Hash: text('ja4_hash'),
    idempotencyKey: text('idempotency_key'),
    requestHash: text('request_hash'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('signups_tenant_created').on(t.tenantId, t.createdAt)],
);

export const signupIdentifiers = pgTable(
  'signup_identifiers',
  {
    tenantId: text('tenant_id').notNull(),
    kind: text('kind').notNull(),
    hash: bytea('hash').notNull(),
    signupId: text('signup_id').notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.hash, t.kind, t.signupId] })],
);

export const feedback = pgTable('feedback', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  signupId: text('signup_id').notNull(),
  outcome: text('outcome').notNull(),
  note: text('note'),
  source: text('source', { enum: ['api', 'dashboard', 'automated'] }).notNull(),
  recordedAt: ts('recorded_at').notNull().defaultNow(),
});

export const securityEvents = pgTable('security_events', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  kind: text('kind').notNull(),
  detail: jsonb('detail').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: ts('created_at').notNull().defaultNow(),
});

// --- Dashboard login (Better Auth's model, mapped onto our table names) ---------------------------

export const authUsers = pgTable('auth_users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const authSessions = pgTable('auth_sessions', {
  id: text('id').primaryKey(),
  expiresAt: ts('expires_at').notNull(),
  token: text('token').notNull().unique(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id').notNull(),
});

export const authAccounts = pgTable('auth_accounts', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id').notNull(),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: ts('access_token_expires_at'),
  refreshTokenExpiresAt: ts('refresh_token_expires_at'),
  scope: text('scope'),
  password: text('password'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const authVerifications = pgTable('auth_verifications', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: ts('expires_at').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const orgMembers = pgTable(
  'org_members',
  {
    orgId: text('org_id').notNull(),
    userId: text('user_id').notNull(),
    role: text('role', { enum: ['owner', 'admin', 'member'] }).notNull().default('owner'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.userId] })],
);

// --- Billing (migration 0003) --------------------------------------------------------------------

export const billingCustomers = pgTable('billing_customers', {
  orgId: text('org_id').primaryKey(),
  stripeCustomerId: text('stripe_customer_id').notNull().unique(),
  stripeSubscriptionId: text('stripe_subscription_id'),
  subscriptionStatus: text('subscription_status'),
  subscribedAt: ts('subscribed_at'),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

export const usageDaily = pgTable(
  'usage_daily',
  {
    tenantId: text('tenant_id').notNull(),
    /** UTC day, `YYYY-MM-DD`. */
    day: date('day', { mode: 'string' }).notNull(),
    evaluations: integer('evaluations').notNull().default(0),
    reportedAt: ts('reported_at'),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.day] })],
);

export const schema = {
  organisations,
  tenants,
  apiKeys,
  signups,
  signupIdentifiers,
  feedback,
  securityEvents,
  authUsers,
  authSessions,
  authAccounts,
  authVerifications,
  orgMembers,
  billingCustomers,
  usageDaily,
};
