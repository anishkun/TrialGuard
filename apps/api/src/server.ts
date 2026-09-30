import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { LocalKeyProvider, type KeyProvider } from '@trialguard/crypto';
import { connectPostgres, type Db } from '@trialguard/db';
import { DATASETS, DnsMxResolver, LayeredIpIntel, loadReferenceData, RdapClient, type ReferenceData } from '@trialguard/enrichment';
import { observeReferenceData, startTelemetry } from '@trialguard/telemetry';
import { buildApp } from './app.ts';
import { shedder } from './shedding.ts';
import { loadConfig } from './config.ts';
import { Queue } from 'bullmq';
import {
  type Kv,
  keyProviderFromEnv,
  KvCache,
  MemoryKv,
  provisionOrganisation,
  QUEUES,
  queueConnection,
  rdapScheduler,
  type RdapJob,
  Tenancy,
  ValkeyKv,
} from '@trialguard/core';

const config = loadConfig();
const log = (msg: string) => console.log(`[trialguard] ${msg}`);
const telemetry = await startTelemetry({ service: 'api' });

// --- Key-encryption key --------------------------------------------------------------------
async function keyProvider(): Promise<KeyProvider> {
  const configured = await keyProviderFromEnv();
  if (configured) return configured;
  // Dev only (production is rejected by config): keep a generated key next to the PGlite data so
  // wrapped tenant secrets survive restarts.
  if (!config.PGLITE_DIR) return new LocalKeyProvider(randomBytes(32));
  const file = join(resolve(config.PGLITE_DIR), '..', 'dev-master.key');
  const existing = await readFile(file, 'utf8').catch(() => null);
  if (existing) return new LocalKeyProvider(Buffer.from(existing.trim(), 'base64'));
  const key = randomBytes(32);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, key.toString('base64'), { mode: 0o600 });
  return new LocalKeyProvider(key);
}

// --- Database ------------------------------------------------------------------------------
async function database(kms: KeyProvider): Promise<{ db: Db; close: () => Promise<void> }> {
  if (config.DATABASE_URL) return connectPostgres(config.DATABASE_URL);

  const { createPgliteDb, asOwner } = await import('@trialguard/db/pglite');
  const { db, owner, close } = await createPgliteDb(config.PGLITE_DIR ? resolve(config.PGLITE_DIR) : undefined);
  log(`database: PGlite ${config.PGLITE_DIR ? `at ${config.PGLITE_DIR}` : '(in-memory, lost on restart)'} — development only`);
  await asOwner(owner, async () => {
    const [{ n }] = (await owner.query<{ n: number }>('select count(*)::int as n from organisations')).rows as [{ n: number }];
    if (n > 0) return;
    const org = await provisionOrganisation(db, kms, { name: 'Local development', plan: 'growth' });
    log('provisioned a development organisation (Growth plan). Keys are shown once:');
    log(`  test secret key:      ${org.test.secretKey}`);
    log(`  test publishable key: ${org.test.publishableKey}`);
    log(`  live secret key:      ${org.live.secretKey}`);
    log(`  live publishable key: ${org.live.publishableKey}`);
  });
  return { db, close };
}

// --- Reference data, hot-reloaded without downtime (NFR-6.4) --------------------------------
// In production the worker publishes to S3 and every task syncs from it (§15.2).
async function syncReference(): Promise<void> {
  if (!config.TG_REFERENCE_BUCKET) return;
  const { syncReferenceFromS3 } = await import('@trialguard/enrichment/s3');
  const changed = await syncReferenceFromS3(resolve(config.TG_DATA_DIR), config.TG_REFERENCE_BUCKET);
  if (changed.length) log(`reference data synced from S3: ${changed.join(', ')}`);
}
await syncReference().catch((err) => console.error('[trialguard] initial reference sync failed; using local copy', err));
let reference: ReferenceData = await loadReferenceData(resolve(config.TG_DATA_DIR));
observeReferenceData(() => ({
  datasets: Object.values(DATASETS).map((d) => ({ name: d.file, updatedAt: reference.manifest[d.file]?.updatedAt ?? null })),
  stale: reference.stale,
}));
log(`reference data: ${JSON.stringify(reference.counts)}${reference.stale.length ? ` — stale/missing: ${reference.stale.join(', ')} (run tg-refresh-data)` : ''}`);
const reload = setInterval(async () => {
  try {
    await syncReference();
    const next = await loadReferenceData(resolve(config.TG_DATA_DIR));
    if (JSON.stringify(next.manifest) !== JSON.stringify(reference.manifest)) {
      reference = next;
      log(`reference data reloaded: ${JSON.stringify(next.counts)}`);
    }
  } catch (err) {
    console.error('[trialguard] reference reload failed; keeping previous data', err);
  }
}, config.REFERENCE_RELOAD_SECONDS * 1000);
reload.unref();

const kms = await keyProvider();
const { db, close } = await database(kms);
const kv: Kv = config.VALKEY_URL ? new ValkeyKv(config.VALKEY_URL) : new MemoryKv();
if (!config.VALKEY_URL) log('kv: in-process store — single instance, development only');
const cache = new KvCache(kv);

const app = await buildApp({
  db,
  kv,
  tenancy: new Tenancy(db, kms),
  reference: () => reference,
  // The paid VPN/proxy vendor (§9.1 bake-off) plugs in as the second argument.
  ipIntel: () => new LayeredIpIntel(reference.ip, null, cache),
  mx: new DnsMxResolver(cache),
  // With Valkey, RDAP misses go to the worker's queue; without it (dev), they run in-process.
  domainAge: new RdapClient({
    cache,
    ...(config.VALKEY_URL && { schedule: rdapScheduler(new Queue<RdapJob>(QUEUES.rdap, { connection: queueConnection(config.VALKEY_URL) })) }),
  }),
  trustProxy: config.TRUST_PROXY,
  ...((config.SHED_MAX_INFLIGHT > 0 || config.SHED_EVENT_LOOP_LAG_MS > 0) && {
    shedder: shedder({ maxInflight: config.SHED_MAX_INFLIGHT || Infinity, targetLagMs: config.SHED_EVENT_LOOP_LAG_MS }),
  }),
  rateLimits: { evaluatePerMinute: config.RATE_LIMIT_EVALUATE_PER_MINUTE, clientTokensPerIpPerMinute: config.RATE_LIMIT_CLIENT_TOKENS_PER_IP_PER_MINUTE },
  ...(kv instanceof ValkeyKv && { rateLimitRedis: kv.redis }),
  logger: {
    level: config.LOG_LEVEL,
    // Never log request bodies or auth headers: they carry PII and keys.
    redact: ['req.headers.authorization', 'req.headers.cookie'],
    ...(config.NODE_ENV === 'development' && { transport: { target: 'pino-pretty', options: { singleLine: true } } }),
  },
});

await db.execute(sql`select 1`);
await app.listen({ host: config.HOST, port: config.PORT });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, async () => {
    log(`${signal}: draining`);
    await app.close();
    await kv.close();
    await close();
    await telemetry.shutdown();
    process.exit(0);
  });
}
