import { randomBytes } from 'node:crypto';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { LocalKeyProvider } from '@trialguard/crypto';
import type { Db } from '@trialguard/db';
import { asOwner, createPgliteDb } from '@trialguard/db/pglite';
import { DATASETS, loadReferenceData, type MxResolver } from '@trialguard/enrichment';
import { type AppDeps, buildApp } from '../src/app.ts';
import { MemoryKv, type Plan, type ProvisionedOrganisation, provisionOrganisation, Tenancy } from '@trialguard/core';

export interface Harness {
  app: FastifyInstance;
  db: Db;
  org: ProvisionedOrganisation;
  other: ProvisionedOrganisation;
  kv: MemoryKv;
  tenancy: Tenancy;
  clock: { now: number };
  close: () => Promise<void>;
}

/**
 * The whole API in-process: real Postgres (PGlite, RLS enforced), in-memory Valkey, small
 * reference lists, fake DNS. A controllable clock drives token expiry and trial ends.
 */
export async function createHarness(
  opts: { plan?: Plan; realClock?: boolean } & Pick<AppDeps, 'rateLimits' | 'rateLimitRedis'> = {},
): Promise<Harness> {
  const clock = { now: Date.parse('2026-09-23T10:00:00Z') };
  const now = opts.realClock ? () => Date.now() : () => clock.now;
  const { db, owner, close } = await createPgliteDb();
  const kms = new LocalKeyProvider(randomBytes(32));
  const [org, other] = await asOwner(owner, async () => [
    await provisionOrganisation(db, kms, { name: 'Acme', plan: opts.plan ?? 'growth' }),
    await provisionOrganisation(db, kms, { name: 'Other Co', plan: 'growth' }),
  ]);

  const dir = await mkdtemp(join(tmpdir(), 'tg-api-'));
  await writeFile(join(dir, DATASETS.disposable.file), 'tempmail.io\nmailinator.com\n');
  await writeFile(join(dir, DATASETS.tor.file), '185.220.101.1\n');
  await writeFile(join(dir, DATASETS.vpn.file), '198.51.100.0/24\n');
  await writeFile(join(dir, DATASETS.datacenter.file), '203.0.113.0/24\n');
  const reference = await loadReferenceData(dir);

  const mx: MxResolver = { hasMx: async (d) => !d.startsWith('nomx.') };
  // Known registration ages; anything else is "not looked up yet", as on a cold RDAP cache.
  const ages: Record<string, number> = { 'acme-corp.com': 4000, 'bigcorp.com': 9000, 'fresh-domain.xyz': 3 };
  const kv = new MemoryKv(now);
  const tenancy = new Tenancy(db, kms, 0);
  const app = await buildApp({
    db,
    kv,
    tenancy,
    reference: () => reference,
    ipIntel: () => reference.ip,
    mx,
    domainAge: { cachedAgeDays: async (d) => ages[d] },
    now: () => new Date(now()),
    rateLimits: opts.rateLimits,
    rateLimitRedis: opts.rateLimitRedis,
  });
  await app.ready();
  return { app, db, org, other, kv, tenancy, clock, close: async () => (await app.close(), await close()) };
}

export const CHROME_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';

/**
 * What the browser SDK would send for one browser profile. The canvas hash is derived from the
 * device id so each simulated browser has its own fingerprint (identical fingerprints across
 * "people" would be the identical-corporate-laptop collision, which is real but not what most
 * tests are about).
 */
export function sdkSignals(deviceId: string, overrides: Record<string, unknown> = {}) {
  return {
    sdk_version: '0.1.0',
    device_id: deviceId,
    fingerprint_components: {
      canvas: { value: { geometry: `g-${deviceId.slice(0, 8)}`, text: 't1' } },
      webGlBasics: { value: { vendor: 'Google Inc. (Apple)', renderer: 'ANGLE (Apple, M2)' } },
      audio: { value: 124.04 },
      fonts: { value: ['Arial', 'Helvetica'] },
      timezone: { value: 'America/New_York' },
      languages: { value: [['en-US']] },
      platform: { value: 'MacIntel' },
      hardwareConcurrency: { value: 8 },
    },
    automation_markers: { webdriver: false, plugins_length: 5, languages_length: 1, bot_detected: false },
    storage_available: true,
    ...overrides,
  };
}
