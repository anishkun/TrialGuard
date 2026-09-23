import { randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { encryptField, LocalKeyProvider } from '@trialguard/crypto';
import { KvCache, provisionOrganisation, QUEUES, queueConnection, rdapScheduler, type RdapJob, ValkeyKv } from '@trialguard/core';
import { signups, withTenant } from '@trialguard/db';
import { createPgliteDb } from '@trialguard/db/pglite';
import { MemoryCache, RdapClient } from '@trialguard/enrichment';
import { purgeRaw, rdapLookup, refreshReference, type Logger } from '../src/jobs/index.ts';
import { SCHEDULES } from '../src/config.ts';

const log = (): Logger & { entries: { level: string; obj: object; msg: string }[] } => {
  const entries: { level: string; obj: object; msg: string }[] = [];
  return {
    entries,
    info: (obj, msg) => entries.push({ level: 'info', obj, msg }),
    warn: (obj, msg) => entries.push({ level: 'warn', obj, msg }),
  };
};

function upstream(bodies: Record<string, string | null>): typeof fetch {
  return (async (url: string | URL | Request) => {
    const key = Object.keys(bodies).find((k) => String(url).includes(k));
    const body = key ? bodies[key] : undefined;
    return body === undefined || body === null ? new Response('down', { status: 503 }) : new Response(body);
  }) as typeof fetch;
}

describe('refresh-reference job', () => {
  it('refreshes, publishes when something changed, and not when nothing did', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tg-wk-'));
    const upload = vi.fn(async () => ['tor-exits.txt']);
    const l = log();
    const deps = { dir, upload, log: l, fetch: upstream({ torbulkexitlist: '185.220.101.1\n' }) };
    const first = await refreshReference(deps, { datasets: ['tor'], mmdb: false });
    expect(first).toMatchObject([{ dataset: 'tor', status: 'updated', count: 1 }]);
    expect(upload).toHaveBeenCalledTimes(1);

    await refreshReference(deps, { datasets: ['tor'], mmdb: false });
    expect(upload).toHaveBeenCalledTimes(1); // unchanged → nothing to publish
  });

  it('a failed download fails the job (BullMQ retries) and keeps the previous copy', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tg-wk-'));
    const deps = { dir, log: log(), fetch: upstream({ torbulkexitlist: null }) };
    await expect(refreshReference(deps, { datasets: ['tor'] })).rejects.toThrow(/tor/);
  });

  it('a suspicious shrink only warns (a retry would not fix it)', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tg-wk-'));
    const many = Array.from({ length: 100 }, (_, i) => `10.0.0.${i}`).join('\n');
    await refreshReference({ dir, log: log(), fetch: upstream({ torbulkexitlist: many }) }, { datasets: ['tor'] });
    const l = log();
    const out = await refreshReference({ dir, log: l, fetch: upstream({ torbulkexitlist: '10.0.0.1\n' }) }, { datasets: ['tor'] });
    expect(out[0]).toMatchObject({ status: 'rejected', previous: 100, count: 1 });
    expect(l.entries.some((e) => e.level === 'warn')).toBe(true);
  });
});

describe('purge-raw job', () => {
  it('purges expired raw PII across tenants in batches and reports the total', async () => {
    const { db, close } = await createPgliteDb(undefined, 'tg_control');
    const kms = new LocalKeyProvider(randomBytes(32));
    const orgs = await Promise.all([provisionOrganisation(db, kms, { name: 'A' }), provisionOrganisation(db, kms, { name: 'B' })]);
    const dek = randomBytes(32);
    let n = 0;
    for (const org of orgs) {
      await withTenant(db, org.live.tenantId, async (tx) => {
        for (let i = 0; i < 5; i++) {
          await tx.insert(signups).values({
            id: `sg_${n++}`,
            tenantId: org.live.tenantId,
            trialEndsAt: new Date(),
            score: 10,
            action: 'allow',
            recommendedAction: 'allow',
            shadowMode: true,
            reasons: [],
            linkedSignups: [],
            signals: {},
            rulesetVersion: '2026-09-23.1',
            emailEnc: encryptField('a@b.co', dek),
            rawPurgeAt: new Date(Date.now() - 1000),
          });
        }
      });
    }
    const l = log();
    expect(await purgeRaw(db, { batch: 3, log: l })).toBe(10); // 3 + 3 + 3 + 1 across four batches
    expect(l.entries).toEqual([{ level: 'info', obj: { purged: 10 }, msg: 'raw PII purged past retention' }]);
    const [row] = await withTenant(db, orgs[0]!.live.tenantId, (tx) => tx.select().from(signups).where(eq(signups.id, 'sg_0')));
    expect(row!.emailEnc).toBeNull();
    expect(await purgeRaw(db, { log: log() })).toBe(0);
    await close();
  });
});

describe('rdap job', () => {
  it('looks up the domain and writes the cache entry the API reads', async () => {
    const cache = new MemoryCache();
    const fakeFetch = (async (url: string | URL | Request) =>
      String(url).includes('iana.org')
        ? new Response(JSON.stringify({ services: [[['com'], ['https://rdap.test/']]] }))
        : new Response(JSON.stringify({ events: [{ eventAction: 'registration', eventDate: '2010-01-01T00:00:00Z' }] }))) as typeof fetch;
    const rdap = new RdapClient({ cache, fetch: fakeFetch });
    expect(await rdapLookup(rdap, 'acme.com')).toBe('2010-01-01T00:00:00.000Z');
    // The API's cache-only read now has an answer.
    expect(await new RdapClient({ cache }).cachedAgeDays('mail.acme.com')).toBeGreaterThan(5000);
  });
});

describe('schedules', () => {
  it('match the refresh cadence of docs/09 §9.8', () => {
    expect(SCHEDULES.map((s) => [s.id, s.everyMs])).toEqual([
      ['refresh-tor', 3600_000],
      ['refresh-lists', 86_400_000],
      ['purge-raw', 900_000],
    ]);
  });
});

// Real BullMQ against Valkey: runs in CI (Valkey service container) or with VALKEY_URL locally.
describe.runIf(!!process.env.VALKEY_URL)('BullMQ end to end (Valkey)', () => {
  it('an RDAP miss in the API is queued once, processed by the worker, and cached for the API', async () => {
    const { Queue, Worker } = await import('bullmq');
    const url = process.env.VALKEY_URL!;
    const queueName = `${QUEUES.rdap}-test-${Date.now()}`;
    const queue = new Queue<RdapJob>(queueName, { connection: queueConnection(url) });
    const kv = new ValkeyKv(url);
    const cache = new KvCache(kv);
    const domain = `e2e-${Date.now()}.com`;

    // API side: three concurrent misses for one domain → one job.
    const api = new RdapClient({ cache, schedule: rdapScheduler(queue) });
    await Promise.all([api.cachedAgeDays(domain), api.cachedAgeDays(`www.${domain}`), api.cachedAgeDays(domain)]);
    await vi.waitFor(async () => expect(await queue.getJobCounts('waiting', 'delayed', 'active')).toMatchObject({ waiting: 1 }));

    // Worker side.
    const fakeFetch = (async (u: string | URL | Request) =>
      String(u).includes('iana.org')
        ? new Response(JSON.stringify({ services: [[['com'], ['https://rdap.test/']]] }))
        : new Response(JSON.stringify({ events: [{ eventAction: 'registration', eventDate: '2015-06-01T00:00:00Z' }] }))) as typeof fetch;
    const worker = new Worker<RdapJob>(queueName, (job) => rdapLookup(new RdapClient({ cache, fetch: fakeFetch }), job.data.domain), {
      connection: queueConnection(url),
    });
    await vi.waitFor(async () => expect(await api.cachedAgeDays(domain)).toBeGreaterThan(3000), { timeout: 10_000 });

    await worker.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await kv.close();
  }, 20_000);
});
