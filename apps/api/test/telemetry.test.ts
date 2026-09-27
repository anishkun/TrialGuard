import { metrics } from '@opentelemetry/api';
import { AggregationTemporality, InMemoryMetricExporter, MeterProvider, PeriodicExportingMetricReader } from '@opentelemetry/sdk-metrics';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHROME_MAC, createHarness, type Harness } from './harness.ts';

// NFR-6.3: an evaluation emits request latency, per-step enrichment latency and an outcome count.
// Its own file, so the meter provider is registered before any instrument is created.
const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3_600_000 });
let h: Harness;

beforeAll(async () => {
  metrics.setGlobalMeterProvider(new MeterProvider({ readers: [reader] }));
  h = await createHarness();
});
afterAll(async () => h.close());

describe('metrics from an evaluation', () => {
  it('records latency by route template, each enrichment step, and the outcome', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/signups/evaluate',
      headers: { authorization: `Bearer ${h.org.live.secretKey}` },
      payload: { email: 'dana@acme-corp.com', ip: '11.7.7.7', user_agent: CHROME_MAC },
    });
    expect(res.statusCode).toBe(200);
    await h.app.inject({ method: 'GET', url: `/v1/signups/${res.json().signup_id}`, headers: { authorization: `Bearer ${h.org.live.secretKey}` } });

    await reader.forceFlush();
    const all = exporter.getMetrics().flatMap((r) => r.scopeMetrics.flatMap((s) => s.metrics));
    const points = (name: string) =>
      all.filter((m) => m.descriptor.name === name).flatMap((m) => m.dataPoints as { attributes: Record<string, unknown>; value: unknown }[]);

    const routes = points('tg.http.server.duration').map((p) => `${p.attributes.method} ${p.attributes.route} ${p.attributes.status}`);
    expect(routes).toEqual(expect.arrayContaining(['POST /v1/signups/evaluate 200', 'GET /v1/signups/:signup_id 200']));
    expect(routes.join()).not.toContain('sg_'); // templates, never ids

    const steps = points('tg.enrichment.duration').map((p) => p.attributes.step);
    expect(steps).toEqual(expect.arrayContaining(['mx', 'domain_age', 'ip_intel', 'linkage', 'velocity']));
    expect(points('tg.evaluations')).toMatchObject([{ attributes: { mode: 'live', outcome: 'allow', dry_run: false }, value: 1 }]);
  });
});
