import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ValkeyKv } from '@trialguard/core';
import { CHROME_MAC, createHarness, sdkSignals, type Harness } from './harness.ts';

// Two API tasks behind one load balancer must share one limit (next-steps: rate limits across tasks).
// Runs in CI (Valkey service container) or with VALKEY_URL locally.
describe.runIf(!!process.env.VALKEY_URL)('rate limits shared through Valkey', () => {
  let valkey: ValkeyKv;
  let a: Harness;
  let b: Harness;
  const limits = { evaluatePerMinute: 6000, clientTokensPerIpPerMinute: 3 };
  // A fresh IP per run, so reruns within the minute don't see each other's counts.
  const ip = `11.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.9`;

  beforeAll(async () => {
    valkey = new ValkeyKv(process.env.VALKEY_URL!);
    [a, b] = await Promise.all([
      createHarness({ realClock: true, rateLimits: limits, rateLimitRedis: valkey.redis }),
      createHarness({ realClock: true, rateLimits: limits, rateLimitRedis: valkey.redis }),
    ]);
  });
  afterAll(async () => {
    await Promise.all([a?.close(), b?.close()]);
    await valkey?.close();
  });

  const token = (h: Harness) =>
    h.app.inject({
      method: 'POST',
      url: '/v1/client-tokens',
      headers: { authorization: `Bearer ${h.org.live.publishableKey}`, 'user-agent': CHROME_MAC },
      remoteAddress: ip,
      payload: sdkSignals(randomUUID()),
    });

  it('requests on one task count against the limit on another', async () => {
    const statuses = [];
    for (const h of [a, b, a, b]) statuses.push((await token(h)).statusCode);
    expect(statuses).toEqual([200, 200, 200, 429]);
  });
});
