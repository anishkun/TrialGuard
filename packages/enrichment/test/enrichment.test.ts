import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  classifyAsn,
  DnsMxResolver,
  EmailClassifier,
  fingerprintComposite,
  geoTzMismatch,
  ipClassOf,
  IpRangeSet,
  isHeadless,
  LayeredIpIntel,
  loadReferenceData,
  LocalIpIntel,
  MemoryCache,
  RdapClient,
  refreshReferenceData,
  uaPlatformMismatch,
  type IpIntel,
} from '../src/index.ts';

describe('IpRangeSet', () => {
  const set = IpRangeSet.from(['# comment', '10.0.0.0/8', '192.168.1.0/24', '192.168.2.0/24', '203.0.113.7', '2001:db8::/32', 'garbage']);

  it('matches v4 and v6 ranges and single hosts', () => {
    expect(set.has('10.255.255.255')).toBe(true);
    expect(set.has('11.0.0.0')).toBe(false);
    expect(set.has('192.168.2.200')).toBe(true);
    expect(set.has('203.0.113.7')).toBe(true);
    expect(set.has('203.0.113.8')).toBe(false);
    expect(set.has('2001:db8:1::1')).toBe(true);
    expect(set.has('2001:db9::1')).toBe(false);
    expect(set.has('::ffff:10.1.2.3')).toBe(true);
    expect(set.has('nope')).toBe(false);
  });

  it('merges adjacent ranges', () => {
    // 192.168.1.0/24 and 192.168.2.0/24 are adjacent → one interval.
    expect(set.size).toBe(4);
  });

  it('handles non-aligned CIDRs by aligning to the network', () => {
    expect(IpRangeSet.from(['10.1.2.3/16']).has('10.1.200.1')).toBe(true);
  });

  // Guards against an accidental linear scan (≈ 5·10⁸ comparisons, i.e. seconds), not a benchmark:
  // binary search does this in tens of ms locally, and shared CI runners are several times slower.
  // Relative, not absolute: CI runners share CPU with every other package's tests, so a wall-clock
  // budget flakes. With 100x more ranges, binary search costs ~1.7x more per lookup; a scan, ~100x.
  it('is fast on large sets (binary search, not a scan)', { timeout: 60_000 }, () => {
    const ranges = (n: number) => IpRangeSet.from(Array.from({ length: n }, (_, i) => `${(i >> 8) & 255}.${i & 255}.${i % 7}.0/24`));
    const time = (set: IpRangeSet) => {
      const start = performance.now();
      for (let round = 0; round < 3; round++) for (let i = 0; i < 10_000; i++) set.has(`${i & 255}.${(i >> 3) & 255}.3.9`);
      return performance.now() - start;
    };
    const small = ranges(500);
    const big = ranges(50_000);
    time(small); // warm up the JIT on the same code path
    expect(time(big) / time(small)).toBeLessThan(10);
  });
});

describe('EmailClassifier', () => {
  const c = new EmailClassifier(new Set(['mailinator.com', 'tempmail.io', 'legit-small.org']), new Set(['gmail.com']), new Set(['legit-small.org']));

  it('classifies free, disposable (incl. subdomains) and other', () => {
    expect(c.classify('gmail.com')).toEqual({ disposable: false, freeProvider: true });
    expect(c.classify('mailinator.com')).toEqual({ disposable: true, freeProvider: false });
    expect(c.classify('x.mailinator.com').disposable).toBe(true);
    expect(c.classify('acme-corp.com')).toEqual({ disposable: false, freeProvider: false });
  });

  it('respects the internal false-positive allow-list', () => {
    expect(c.classify('legit-small.org').disposable).toBe(false);
  });
});

describe('DnsMxResolver', () => {
  it('returns true/false and caches', async () => {
    let calls = 0;
    const r = new DnsMxResolver(new MemoryCache(), 100, async (d) => {
      calls++;
      if (d === 'nomx.test') throw Object.assign(new Error('no data'), { code: 'ENODATA' });
      return [{ exchange: 'mx', priority: 1 }];
    });
    expect(await r.hasMx('acme.test')).toBe(true);
    expect(await r.hasMx('acme.test')).toBe(true);
    expect(await r.hasMx('nomx.test')).toBe(false);
    expect(calls).toBe(2);
  });

  it('returns null (unknown) on timeout or server failure and does not cache it', async () => {
    const slow = new DnsMxResolver(new MemoryCache(), 20, () => new Promise((res) => setTimeout(() => res([1]), 200)));
    expect(await slow.hasMx('slow.test')).toBeNull();
    const broken = new DnsMxResolver(new MemoryCache(), 100, async () => {
      throw Object.assign(new Error('servfail'), { code: 'ESERVFAIL' });
    });
    expect(await broken.hasMx('broken.test')).toBeNull();
  });
});

describe('IP intelligence', () => {
  const local = new LocalIpIntel({
    tor: new Set(['185.220.101.1']),
    vpn: IpRangeSet.from(['198.51.100.0/24']),
    datacenter: IpRangeSet.from(['198.51.100.0/24', '203.0.113.0/24']),
  });

  it('classifies from open data without an MMDB', async () => {
    expect(await local.lookup('185.220.101.1')).toMatchObject({ tor: true, asn: null, country: null });
    const vpn = await local.lookup('198.51.100.9');
    expect(vpn).toMatchObject({ vpnProxy: true, datacenter: false });
    expect(ipClassOf(vpn)).toBe('vpn');
    const dc = await local.lookup('203.0.113.5');
    expect(dc).toMatchObject({ datacenter: true, asnClass: 'hosting' });
    expect(ipClassOf(await local.lookup('192.0.2.1'))).toBe('unknown');
  });

  it('classifies ASN names for the shared-network modifier', () => {
    expect(classifyAsn('T-Mobile USA, Inc.')).toBe('mobile_carrier');
    expect(classifyAsn('Massachusetts Institute of Technology University')).toBe('education');
    expect(classifyAsn('Hetzner Online GmbH')).toBe('hosting');
    expect(classifyAsn('Comcast Cable Communications, LLC')).toBe('isp');
    expect(classifyAsn(null)).toBe('unknown');
  });

  it('layers the vendor on top, caches it, and degrades to open data on vendor failure', async () => {
    let vendorCalls = 0;
    const vendorAnswer: IpIntel = { asn: 9009, asnOrg: 'M247', asnClass: 'hosting', country: 'NL', tor: false, datacenter: false, vpnProxy: true };
    const vendor = { lookup: async () => (vendorCalls++, vendorAnswer) };
    const layered = new LayeredIpIntel(local, vendor, new MemoryCache());
    expect(await layered.lookup('192.0.2.50')).toMatchObject({ vpnProxy: true, country: 'NL', asn: 9009 });
    await layered.lookup('192.0.2.50');
    expect(vendorCalls).toBe(1);

    const failing = new LayeredIpIntel(local, { lookup: () => new Promise(() => {}) }, new MemoryCache(), 20);
    expect(await failing.lookup('185.220.101.1')).toMatchObject({ tor: true, vpnProxy: false });
  });
});

describe('device signals', () => {
  const components = {
    canvas: { value: { winding: true, geometry: 'abc', text: 'def' }, duration: 5 },
    webGlBasics: { value: { vendor: 'Google Inc. (Apple)', renderer: 'ANGLE (Apple, M2)' } },
    audio: { value: 124.04 },
    fonts: { value: ['Arial', 'Helvetica'] },
    timezone: { value: 'Europe/Berlin' },
    languages: { value: [['de-DE']] },
    platform: { value: 'MacIntel' },
    hardwareConcurrency: { value: 8 },
    screenResolution: { value: [1512, 982] },
  };

  it('fingerprint composite ignores volatile components and key order', () => {
    const a = fingerprintComposite(components)!;
    expect(a).toMatch(/^fp1:[\w-]{43}$/);
    expect(fingerprintComposite({ ...components, screenResolution: { value: [2560, 1440] } })).toBe(a);
    const reordered = Object.fromEntries(Object.entries(components).reverse());
    expect(fingerprintComposite(reordered)).toBe(a);
    expect(fingerprintComposite({ ...components, audio: { value: 99 } })).not.toBe(a);
  });

  it('refuses a composite from too few components', () => {
    expect(fingerprintComposite({ timezone: 'UTC', platform: 'Win32' })).toBeNull();
  });

  it('detects headless from UA, markers or software renderers', () => {
    expect(isHeadless({ userAgent: 'Mozilla/5.0 HeadlessChrome/128.0' })).toBe(true);
    expect(isHeadless({ userAgent: 'Mozilla/5.0 Chrome/128.0', markers: { webdriver: true } })).toBe(true);
    expect(isHeadless({ userAgent: 'Mozilla/5.0 Chrome/128.0', markers: {}, webglRenderer: 'Google SwiftShader' })).toBe(true);
    expect(isHeadless({ userAgent: 'Mozilla/5.0 Chrome/128.0', markers: { webdriver: false } })).toBe(false);
    expect(isHeadless({})).toBeNull();
  });

  it('flags UA/platform mismatch but tolerates Android/Linux and iPadOS/Mac', () => {
    const win = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/128.0 Safari/537.36';
    const android = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/128.0 Mobile Safari/537.36';
    expect(uaPlatformMismatch(win, 'Win32')).toBe(false);
    expect(uaPlatformMismatch(win, 'MacIntel')).toBe(true);
    expect(uaPlatformMismatch(android, 'Linux armv8l')).toBe(false);
    expect(uaPlatformMismatch(win, null)).toBeNull();
  });

  it('checks IP country against browser timezone', () => {
    expect(geoTzMismatch('DE', 'Europe/Berlin')).toBe(false);
    expect(geoTzMismatch('US', 'Europe/Berlin')).toBe(true);
    expect(geoTzMismatch('US', 'UTC')).toBeNull();
    expect(geoTzMismatch(null, 'Europe/Berlin')).toBeNull();
  });
});

describe('reference data refresh + load', () => {
  function fakeFetch(bodies: Record<string, string>): typeof fetch {
    return (async (url: string | URL | Request) => {
      const u = String(url);
      const key = Object.keys(bodies).find((k) => u.includes(k));
      return key ? new Response(bodies[key]) : new Response('not found', { status: 404 });
    }) as typeof fetch;
  }
  const upstream = {
    'disposable_email_blocklist.conf': 'mailinator.com\ntempmail.io\n',
    'disposable-email-domains/master/domains.txt': 'tempmail.io\nguerrillamail.com\n',
    'mailchecker/master/list.txt': 'yopmail.com\n',
    torbulkexitlist: '185.220.101.1\n',
    'vpn/ipv4.txt': '198.51.100.0/24\n',
    'vpn/ipv6.txt': '',
    'datacenter/ipv4.txt': '203.0.113.0/24\n',
    'datacenter/ipv6.txt': '',
    'ip-ranges.json': JSON.stringify({ prefixes: [{ ip_prefix: '3.4.12.4/32' }], ipv6_prefixes: [] }),
    'cloud.json': JSON.stringify({ prefixes: [{ ipv4Prefix: '34.1.208.0/20' }] }),
  };

  it('merges sources, writes a manifest and loads into working classifiers', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tg-ref-'));
    const outcomes = await refreshReferenceData({ dir, fetch: fakeFetch(upstream) });
    expect(outcomes.map((o) => [o.dataset, o.status])).toEqual([
      ['disposable', 'updated'],
      ['tor', 'updated'],
      ['vpn', 'updated'],
      ['datacenter', 'updated'],
    ]);
    const ref = await loadReferenceData(dir);
    expect(ref.counts).toMatchObject({ disposable: 4, tor: 1, mmdb: false });
    expect(ref.stale).toEqual([]);
    expect(ref.email.classify('yopmail.com').disposable).toBe(true);
    expect(ref.email.classify('gmail.com').freeProvider).toBe(true);
    expect((await ref.ip.lookup('34.1.210.1')).datacenter).toBe(true);
  });

  it('rejects a suspicious shrink and keeps the previous copy; one failing source fails only its dataset', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tg-ref-'));
    await refreshReferenceData({ dir, fetch: fakeFetch(upstream) });
    const broken = { ...upstream, 'disposable_email_blocklist.conf': '', 'disposable-email-domains/master/domains.txt': '' };
    delete (broken as Record<string, string>).torbulkexitlist;
    const outcomes = await refreshReferenceData({ dir, fetch: fakeFetch(broken), datasets: ['disposable', 'tor'] });
    expect(outcomes).toMatchObject([
      { dataset: 'disposable', status: 'rejected', count: 1, previous: 4 },
      { dataset: 'tor', status: 'failed' },
    ]);
    expect((await loadReferenceData(dir)).counts.disposable).toBe(4);
  });

  it('reports missing datasets as stale but still loads', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'tg-ref-'));
    await writeFile(join(dir, 'manifest.json'), '{}');
    const ref = await loadReferenceData(dir);
    expect(ref.stale).toHaveLength(4);
    expect(ref.email.classify('mailinator.com').disposable).toBe(false);
  });
});

describe('RdapClient', () => {
  const bootstrap = { services: [[['com', 'net'], ['https://rdap.example-registry.test/']], [['uk'], ['https://rdap.nominet.test/']]] };
  function registry(events: Record<string, string | null>) {
    const calls: string[] = [];
    const f = (async (url: string | URL | Request) => {
      const u = String(url);
      calls.push(u);
      if (u.includes('iana.org')) return new Response(JSON.stringify(bootstrap));
      const domain = decodeURIComponent(u.split('/domain/')[1] ?? '');
      const date = events[domain];
      if (date === undefined) return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ events: date ? [{ eventAction: 'registration', eventDate: date }] : [] }));
    }) as typeof fetch;
    return { f, calls };
  }
  const now = () => new Date('2026-09-23T00:00:00Z');

  it('uses the registrable domain from the public suffix list', () => {
    expect(RdapClient.registrable('mail.acme.co.uk')).toBe('acme.co.uk');
    expect(RdapClient.registrable('acme.com')).toBe('acme.com');
    expect(RdapClient.registrable('localhost')).toBeNull();
  });

  it('is cache-only on the hot path: a miss schedules a lookup, the next read has the age', async () => {
    const { f, calls } = registry({ 'acme-corp.com': '2012-05-01T00:00:00Z' });
    const rdap = new RdapClient({ cache: new MemoryCache(), fetch: f, now });
    expect(await rdap.cachedAgeDays('acme-corp.com')).toBeUndefined();
    await rdap.drain();
    expect(await rdap.cachedAgeDays('acme-corp.com')).toBe(Math.floor((now().getTime() - Date.parse('2012-05-01')) / 864e5));
    expect(calls.filter((c) => c.includes('/domain/'))).toHaveLength(1);
  });

  it('dedupes concurrent misses and negative-caches unknown domains', async () => {
    const { f, calls } = registry({});
    const rdap = new RdapClient({ cache: new MemoryCache(), fetch: f, now });
    await Promise.all([rdap.cachedAgeDays('ghost.com'), rdap.cachedAgeDays('ghost.com'), rdap.cachedAgeDays('mail.ghost.com')]);
    await rdap.drain();
    expect(calls.filter((c) => c.includes('/domain/'))).toHaveLength(1);
    expect(await rdap.cachedAgeDays('ghost.com')).toBeNull();
  });

  it('survives a registry outage', async () => {
    const rdap = new RdapClient({ cache: new MemoryCache(), fetch: (async () => { throw new Error('ECONNRESET'); }) as typeof fetch, now });
    expect(await rdap.lookup('acme.com')).toBeNull();
  });
});

describe('reference data via S3', () => {
  /** An in-memory S3 that understands the two commands we use. */
  function fakeS3() {
    const objects = new Map<string, Uint8Array>();
    return {
      objects,
      send: async (cmd: { constructor: { name: string }; input: { Key: string; Body?: Uint8Array | string } }) => {
        if (cmd.constructor.name === 'PutObjectCommand') {
          objects.set(cmd.input.Key, typeof cmd.input.Body === 'string' ? Buffer.from(cmd.input.Body) : cmd.input.Body!);
          return {};
        }
        const body = objects.get(cmd.input.Key);
        if (!body) throw Object.assign(new Error('missing'), { name: 'NoSuchKey' });
        return { Body: { transformToByteArray: async () => body } };
      },
    };
  }

  it('the worker publishes, API tasks sync only what changed, and load it', async () => {
    const { uploadReferenceData, syncReferenceFromS3 } = await import('../src/reference/s3.ts');
    const s3 = fakeS3();
    const worker = await mkdtemp(join(tmpdir(), 'tg-w-'));
    const api = await mkdtemp(join(tmpdir(), 'tg-a-'));
    await writeFile(join(worker, 'disposable-domains.txt'), 'tempmail.io\n');
    await writeFile(join(worker, 'tor-exits.txt'), '185.220.101.1\n');
    await writeFile(join(worker, 'manifest.json'), JSON.stringify({ 'disposable-domains.txt': { updatedAt: 'T1', count: 1, sources: [] }, 'tor-exits.txt': { updatedAt: 'T1', count: 1, sources: [] } }));

    expect(await uploadReferenceData(worker, 'bucket', 'reference/', s3 as never)).toEqual(['disposable-domains.txt', 'tor-exits.txt']);
    expect(await syncReferenceFromS3(api, 'bucket', 'reference/', s3 as never)).toEqual(['disposable-domains.txt', 'tor-exits.txt']);
    expect(await syncReferenceFromS3(api, 'bucket', 'reference/', s3 as never)).toEqual([]); // nothing changed

    const ref = await loadReferenceData(api);
    expect(ref.email.classify('tempmail.io').disposable).toBe(true);
    expect((await ref.ip.lookup('185.220.101.1')).tor).toBe(true);
  });

  it('an empty bucket syncs nothing', async () => {
    const { syncReferenceFromS3 } = await import('../src/reference/s3.ts');
    expect(await syncReferenceFromS3(await mkdtemp(join(tmpdir(), 'tg-a-')), 'bucket', 'reference/', fakeS3() as never)).toEqual([]);
  });
});
