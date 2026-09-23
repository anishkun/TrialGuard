import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { sql } from 'drizzle-orm';
import { LocalKeyProvider, type KeyProvider } from '@trialguard/crypto';
import { connectPostgres, type Db } from '@trialguard/db';
import { DnsMxResolver, LayeredIpIntel, loadReferenceData, RdapClient, type ReferenceData } from '@trialguard/enrichment';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { KvCache, MemoryKv, ValkeyKv, type Kv } from './kv.ts';
import { provisionOrganisation } from './provision.ts';
import { Tenancy } from './tenancy.ts';

const config = loadConfig();
const log = (msg: string) => console.log(`[trialguard] ${msg}`);

// --- Key-encryption key --------------------------------------------------------------------
async function keyProvider(): Promise<KeyProvider> {
  if (config.TG_MASTER_KEY) return new LocalKeyProvider(Buffer.from(config.TG_MASTER_KEY, 'base64'));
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
let reference: ReferenceData = await loadReferenceData(resolve(config.TG_DATA_DIR));
log(`reference data: ${JSON.stringify(reference.counts)}${reference.stale.length ? ` — stale/missing: ${reference.stale.join(', ')} (run tg-refresh-data)` : ''}`);
const reload = setInterval(async () => {
  try {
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
  // In-process background lookups for now; moves to the BullMQ worker with the rest of §15.10.
  domainAge: new RdapClient({ cache }),
  trustProxy: config.TRUST_PROXY,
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
    process.exit(0);
  });
}
