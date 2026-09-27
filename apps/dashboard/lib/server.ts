import 'server-only';
import { keyProviderFromEnv, Tenancy } from '@trialguard/core';
import type { KeyProvider } from '@trialguard/crypto';
import { connectPostgres, type Db } from '@trialguard/db';
import Stripe from 'stripe';
import { billingConfig, type StripeApi } from './billing';

/**
 * Server-side singletons. The dashboard connects as `tg_control` (migration 0002): everything the
 * API role can do, under the same row-level security, plus creating organisations and keys.
 *
 * Tests inject a database and key provider through `globalThis` so the API and dashboard can share
 * one in-process Postgres (PGlite) without a network.
 */
interface Injected {
  __trialguardDb?: Db;
  __trialguardKms?: KeyProvider;
  __trialguardTenancy?: Tenancy;
  __trialguardStripe?: StripeApi | null;
}
const g = globalThis as typeof globalThis & Injected;

export function getDb(): Db {
  if (g.__trialguardDb) return g.__trialguardDb;
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required (a login role in tg_control)');
  g.__trialguardDb = connectPostgres(url, { max: 5 }).db;
  return g.__trialguardDb;
}

export async function getKms(): Promise<KeyProvider> {
  if (g.__trialguardKms) return g.__trialguardKms;
  const kms = await keyProviderFromEnv();
  if (!kms) throw new Error('TG_KMS_KEY_ID or TG_MASTER_KEY is required: the dashboard decrypts tenant data with the same key as the API');
  g.__trialguardKms = kms;
  return kms;
}

/** Tenant contexts (salt, data key, settings), cached briefly like in the API. */
export async function getTenancy(): Promise<Tenancy> {
  g.__trialguardTenancy ??= new Tenancy(getDb(), await getKms(), 30_000);
  return g.__trialguardTenancy;
}

/** Stripe client, or `null` when billing is not configured. Tests inject a fake. */
export function getStripe(): StripeApi | null {
  if (g.__trialguardStripe !== undefined) return g.__trialguardStripe;
  const cfg = billingConfig();
  g.__trialguardStripe = cfg ? (new Stripe(cfg.secretKey) as unknown as StripeApi) : null;
  return g.__trialguardStripe;
}
