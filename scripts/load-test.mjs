#!/usr/bin/env node
/**
 * Load test for `POST /v1/signups/evaluate` (NFR-1.4: 100 evaluations/s per tenant; NFR-1.1:
 * p95 < 300 ms, p99 < 800 ms). No dependencies, so it runs anywhere Node 22 does.
 *
 *   TG_API=https://api.staging.example TG_SK=tg_sk_test_… node scripts/load-test.mjs
 *
 * Open model: requests are sent on a fixed schedule whether or not earlier ones have answered, and
 * latency is measured from when a request was *due*, so a slow server can't hide its queueing
 * (coordinated omission). Each key in TG_SK (comma-separated) is one tenant, driven at RATE.
 *
 * Environment:
 *   TG_API      API base URL (default http://127.0.0.1:8080; `localhost` can cost ~200 ms per
 *               new connection where it resolves to IPv6 first and the API listens on IPv4)
 *   TG_SK       test secret key(s), comma-separated for several tenants
 *   RATE        evaluations per second per tenant (default 100)
 *   DURATION    measured seconds (default 60)
 *   WARMUP      unmeasured seconds first, at the same rate (default 10)
 *   TIMEOUT_MS  per-request client timeout (default 5000)
 *   JSON=1      print the result as JSON (for CI)
 *
 * Signups are realistic enough to exercise the real work: mostly unique people on free and company
 * domains, from many IPs, with about 1 in 10 returning with an earlier device cookie so linkage
 * finds matches. Use a test key: every request stores a signup.
 */
import { randomUUID } from 'node:crypto';

const API = (process.env.TG_API ?? 'http://127.0.0.1:8080').replace(/\/+$/, '');
const KEYS = (process.env.TG_SK ?? '').split(',').map((k) => k.trim()).filter(Boolean);
const RATE = Number(process.env.RATE ?? 100);
const DURATION = Number(process.env.DURATION ?? 60);
const WARMUP = Number(process.env.WARMUP ?? 10);
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 5000);

if (KEYS.length === 0) throw new Error('Set TG_SK to one or more test secret keys');
if (KEYS.some((k) => !k.startsWith('tg_sk_test_'))) throw new Error('Use test keys: the load test stores every signup');

// A fixed pool of domains, so MX and domain-age lookups warm up as they would in production.
const FREE = ['gmail.com', 'outlook.com', 'yahoo.com', 'icloud.com', 'proton.me'];
const COMPANY = ['github.com', 'stripe.com', 'shopify.com', 'atlassian.com', 'cloudflare.com', 'mozilla.org', 'gitlab.com', 'notion.so'];
const UAS = [
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36',
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  'Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0',
];
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const octet = () => 1 + Math.floor(Math.random() * 223);

function signup(tenant) {
  const returning = tenant.devices.length > 0 && Math.random() < 0.1;
  const domain = Math.random() < 0.7 ? pick(FREE) : pick(COMPANY);
  return {
    email: `load.${randomUUID().slice(0, 12)}@${domain}`,
    ip: `${octet()}.${octet()}.${octet()}.${octet()}`,
    user_agent: pick(UAS),
    ...(returning && { device_id_cookie: pick(tenant.devices) }),
    metadata: { source: 'load-test' },
  };
}

async function evaluate(tenant, due, measured) {
  const started = performance.now();
  let status = 'error';
  try {
    const res = await fetch(`${API}/v1/signups/evaluate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${tenant.key}`, 'content-type': 'application/json' },
      body: JSON.stringify(signup(tenant)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = String(res.status);
    const body = await res.json().catch(() => null);
    if (res.ok && body?.device_id && tenant.devices.length < 5000) tenant.devices.push(body.device_id);
  } catch (err) {
    status = err?.name === 'TimeoutError' ? 'timeout' : `network_error:${err?.cause?.code ?? err?.cause?.message ?? err?.message}`;
  }
  if (!measured) return;
  const done = performance.now();
  tenant.latencies.push(done - due);
  tenant.service.push(done - started);
  tenant.statuses[status] = (tenant.statuses[status] ?? 0) + 1;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

async function run() {
  const tenants = KEYS.map((key) => ({ key, devices: [], latencies: [], service: [], statuses: {} }));
  const interval = 1000 / RATE;
  const total = Math.round((WARMUP + DURATION) * RATE);
  const warmupCount = Math.round(WARMUP * RATE);
  const t0 = performance.now() + 50;
  const inflight = new Set();
  let maxInflight = 0;

  if (!process.env.JSON) console.error(`load test: ${KEYS.length} tenant(s) × ${RATE}/s against ${API}, ${WARMUP}s warm-up then ${DURATION}s measured`);
  for (let i = 0; i < total; i++) {
    const due = t0 + i * interval;
    const wait = due - performance.now();
    if (wait > 1) await new Promise((r) => setTimeout(r, wait));
    for (const tenant of tenants) {
      const p = evaluate(tenant, due, i >= warmupCount).finally(() => inflight.delete(p));
      inflight.add(p);
    }
    maxInflight = Math.max(maxInflight, inflight.size);
  }
  const lastSent = performance.now();
  await Promise.all(inflight);
  const scheduleSlipMs = lastSent - (t0 + (total - 1) * interval);

  const results = tenants.map((t, n) => {
    const sorted = [...t.latencies].sort((a, b) => a - b);
    const ok = t.statuses['200'] ?? 0;
    const count = t.latencies.length;
    const round = (v) => (v === null ? null : Math.round(v * 10) / 10);
    return {
      tenant: n + 1,
      requests: count,
      ok,
      statuses: t.statuses,
      error_rate: count ? (count - ok) / count : 1,
      latency_ms: { p50: round(percentile(sorted, 50)), p90: round(percentile(sorted, 90)), p95: round(percentile(sorted, 95)), p99: round(percentile(sorted, 99)), max: round(sorted.at(-1) ?? null) },
    };
  });
  const checks = results.flatMap((r) => [
    { name: `tenant ${r.tenant}: every request answered 200 (errors < 0.1%)`, pass: r.error_rate < 0.001 },
    { name: `tenant ${r.tenant}: p95 < 300 ms (NFR-1.1)`, pass: r.latency_ms.p95 !== null && r.latency_ms.p95 < 300 },
    { name: `tenant ${r.tenant}: p99 < 800 ms (NFR-1.1)`, pass: r.latency_ms.p99 !== null && r.latency_ms.p99 < 800 },
  ]);
  // If the generator itself fell behind, the rate wasn't offered and the run proves nothing.
  checks.push({ name: `offered ${RATE}/s per tenant on schedule (generator slip ${Math.round(scheduleSlipMs)} ms)`, pass: scheduleSlipMs < 1000 });
  const summary = { api: API, rate_per_tenant: RATE, duration_s: DURATION, tenants: results, max_inflight: maxInflight, checks, pass: checks.every((c) => c.pass) };

  if (process.env.JSON) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    for (const r of results) {
      console.log(`tenant ${r.tenant}: ${r.requests} requests, ${r.ok} ok, statuses ${JSON.stringify(r.statuses)}`);
      console.log(`  latency ms  p50 ${r.latency_ms.p50}  p90 ${r.latency_ms.p90}  p95 ${r.latency_ms.p95}  p99 ${r.latency_ms.p99}  max ${r.latency_ms.max}`);
    }
    console.log(`max in flight: ${maxInflight}`);
    for (const c of checks) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.name}`);
  }
  process.exitCode = summary.pass ? 0 : 1;
}

await run();
