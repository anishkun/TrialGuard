import { metrics } from '@opentelemetry/api';
import { AggregationTemporality, InMemoryMetricExporter, MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import type { ErrorEvent } from '@sentry/node';
import { beforeAll, describe, expect, it } from 'vitest';
import { instruments, observeReferenceData, scrubBreadcrumb, scrubEvent, scrubText, startTelemetry, timeStep } from '../src/index.ts';

describe('scrubbing before anything reaches the error tracker', () => {
  it('replaces emails, IPs, API keys and client tokens in free text', () => {
    expect(scrubText('lookup failed for alice+trial2@gmail.com from 203.0.113.42 / 2001:db8::1 with tg_sk_live_abc123 and tgct_v1.aa.bb')).toBe(
      'lookup failed for [email] from [ip] / [ip] with [key] and [token]',
    );
    expect(scrubText('::1 and fe80::1ff:fe23:4567:890a at 10:15:30 in Foo::bar')).toBe('[ip] and [ip] at 10:15:30 in Foo::bar');
  });

  it('drops the request body, headers, cookies, query string and user; scrubs messages and extras', () => {
    const event = {
      type: undefined,
      message: 'bad input bob@acme.test',
      user: { ip_address: '198.51.100.7', email: 'bob@acme.test' },
      request: {
        method: 'POST',
        url: 'https://api.test/v1/signups/evaluate?email=bob@acme.test',
        data: '{"email":"bob@acme.test"}',
        headers: { authorization: 'Bearer tg_sk_live_x' },
        cookies: { tg_did: 'x' },
      },
      exception: { values: [{ type: 'Error', value: 'no MX for bob@acme.test', stacktrace: { frames: [{ function: 'f', vars: { email: 'bob@acme.test' }, context_line: "send('bob@acme.test')", pre_context: ['x'], post_context: ['y'] }] } }] },
      extra: { ip: '10.0.0.1' },
      breadcrumbs: [
        { category: 'http', data: { url: 'https://rdap.test/?q=acme.test' } },
        { category: 'console', message: 'scoring carol@x.io', data: { arg: 'carol@x.io' } },
      ],
    } as unknown as ErrorEvent;
    const out = scrubEvent(event);
    expect(out.user).toBeUndefined();
    expect(out.request).toEqual({ method: 'POST', url: 'https://api.test/v1/signups/evaluate' });
    expect(out.message).toBe('bad input [email]');
    expect(out.exception!.values![0]!.value).toBe('no MX for [email]');
    expect(out.exception!.values![0]!.stacktrace!.frames![0]).toEqual({ function: 'f' });
    expect(out.extra).toEqual({ ip: '[ip]' });
    expect(out.breadcrumbs).toEqual([{ category: 'console', message: 'scoring [email]' }]);
    expect(JSON.stringify(out)).not.toMatch(/acme\.test|198\.51|tg_sk/);
  });

  it('drops HTTP breadcrumbs entirely', () => {
    expect(scrubBreadcrumb({ category: 'fetch', data: { url: 'https://x' } })).toBeNull();
  });
});

describe('instruments', () => {
  const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
  const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3_600_000 });
  const collect = async () => {
    await reader.forceFlush();
    const all = exporter.getMetrics().flatMap((r) => r.scopeMetrics.flatMap((s) => s.metrics));
    exporter.reset();
    return (name: string) =>
      all.filter((m) => m.descriptor.name === name).flatMap((m) => m.dataPoints as { attributes: Record<string, unknown>; value: unknown }[]);
  };

  beforeAll(() => {
    // Registered before the first instrument is created, as startTelemetry() is in the services.
    metrics.setGlobalMeterProvider(new MeterProvider({ readers: [reader] }));
  });

  it('timeStep records a latency sample per step, and an error only when the step throws', async () => {
    expect(await timeStep('mx', async () => true)).toBe(true);
    await expect(timeStep('rdap', async () => Promise.reject(new Error('registry down')))).rejects.toThrow('registry down');
    const get = await collect();
    const steps = get('tg.enrichment.duration').map((p) => p.attributes.step).sort();
    expect(steps).toEqual(['mx', 'rdap']);
    expect(get('tg.enrichment.errors')).toMatchObject([{ attributes: { step: 'rdap' }, value: 1 }]);
  });

  it('reference-data gauges report age and staleness per dataset at collection time', async () => {
    const updatedAt = new Date(Date.now() - 3600_000).toISOString();
    observeReferenceData(() => ({
      datasets: [
        { name: 'tor-exits.txt', updatedAt },
        { name: 'vpn-ranges.txt', updatedAt: null },
      ],
      stale: ['vpn-ranges.txt'],
    }));
    const get = await collect();
    const age = get('tg.reference.age');
    expect(age).toHaveLength(1);
    expect(age[0]!.value as number).toBeGreaterThanOrEqual(3599);
    expect(Object.fromEntries(get('tg.reference.stale').map((p) => [p.attributes.dataset, p.value]))).toEqual({ 'tor-exits.txt': 0, 'vpn-ranges.txt': 1 });
  });

  it('counters are available to the services', async () => {
    instruments().cacheLookups.add(1, { cache: 'mx', result: 'hit' });
    const get = await collect();
    expect(get('tg.cache.lookups')).toMatchObject([{ attributes: { cache: 'mx', result: 'hit' }, value: 1 }]);
  });
});

describe('startTelemetry', () => {
  it('starts nothing without configuration', async () => {
    const t = await startTelemetry({ service: 'test', env: {} });
    await t.shutdown();
  });
});
