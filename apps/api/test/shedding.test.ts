import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shedder, type Shedder } from '../src/shedding.ts';
import { createHarness, type Harness } from './harness.ts';

const busy = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('shedder', () => {
  it('caps requests in flight, and admits again as they finish', () => {
    const s = shedder({ maxInflight: 2, targetLagMs: 0 });
    const a = s.admit();
    const b = s.admit();
    expect(a && b).toBeTruthy();
    expect(s.admit()).toBeNull();
    a!();
    a!(); // finishing twice counts once
    expect(s.inflight).toBe(1);
    expect(s.admit()).not.toBeNull();
    s.close();
  });

  it('refuses a growing share while the event loop lags, and recovers once it catches up', async () => {
    const s = shedder({ maxInflight: Infinity, targetLagMs: 50, tickMs: 10, windowTicks: 2, random: () => 0 });
    try {
      expect(s.admit()).not.toBeNull();
      for (let i = 0; i < 4; i++) {
        busy(120);
        await tick(25);
      }
      expect(s.lagFraction).toBeGreaterThan(0);
      expect(s.lagFraction).toBeLessThanOrEqual(0.95); // something always gets through
      expect(s.admit()).toBeNull();
      await tick(800);
      expect(s.lagFraction).toBe(0);
      expect(s.admit()).not.toBeNull();
    } finally {
      s.close();
    }
  });
});

describe('API under load shedding', () => {
  let h: Harness;
  const s = shedder({ maxInflight: 1, targetLagMs: 0 });
  beforeAll(async () => {
    h = await createHarness({ shedder: s });
  });
  afterAll(async () => {
    s.close();
    await h.close();
  });
  const secret = () => ({ authorization: `Bearer ${h.org.test.secretKey}` });
  const evaluate = (email: string, headers = secret()) => h.app.inject({ method: 'POST', url: '/v1/signups/evaluate', headers, payload: { email } });

  it('refuses scoring requests over the cap with 503 overloaded and Retry-After, before any work', async () => {
    const held = s.admit()!; // one request already in flight fills the cap
    try {
      const res = await evaluate('shed.me@gmail.com');
      expect(res.statusCode).toBe(503);
      expect(res.headers['retry-after']).toBe('1');
      expect(res.json().error).toMatchObject({ code: 'overloaded' });
      // Refused before auth, so it costs nothing: even a bad key gets the same answer.
      expect((await evaluate('x@gmail.com', { authorization: 'Bearer nope' })).statusCode).toBe(503);
      const token = await h.app.inject({ method: 'POST', url: '/v1/client-tokens', headers: { authorization: `Bearer ${h.org.test.publishableKey}` }, payload: {} });
      expect(token.statusCode).toBe(503);
      // Endpoints that are not scoring are never shed.
      expect((await h.app.inject({ method: 'GET', url: '/v1/settings', headers: secret() })).statusCode).toBe(200);
    } finally {
      held();
    }
  });

  it('releases its slot when a request finishes, so the next one is served', async () => {
    for (const email of ['one@gmail.com', 'two@gmail.com', 'three@gmail.com']) {
      expect((await evaluate(email)).statusCode).toBe(200);
    }
    expect(s.inflight).toBe(0);
  });
});
