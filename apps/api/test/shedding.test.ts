import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eventLoopShedder, type Shedder } from '../src/shedding.ts';
import { createHarness, type Harness } from './harness.ts';

const busy = (ms: number) => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('event-loop shedder', () => {
  it('sheds more while the loop is behind, and recovers once it catches up', async () => {
    const s = eventLoopShedder({ targetLagMs: 50, tickMs: 10, windowTicks: 2, random: () => 0 });
    try {
      expect(s.fraction).toBe(0);
      expect(s.shouldShed()).toBe(false);
      // Block the loop well past the target a few times: the share steps up.
      for (let i = 0; i < 4; i++) {
        busy(120);
        await tick(25);
      }
      expect(s.fraction).toBeGreaterThan(0);
      expect(s.shouldShed()).toBe(true);
      const peak = s.fraction;
      expect(peak).toBeLessThanOrEqual(0.95); // something always gets through
      // An idle loop: the share comes back down to zero.
      await tick(800);
      expect(s.fraction).toBe(0);
      expect(s.shouldShed()).toBe(false);
    } finally {
      s.close();
    }
  });
});

describe('API under load shedding', () => {
  let h: Harness;
  let shedding = true;
  const shedder: Shedder = { shouldShed: () => shedding, fraction: 1, close: () => {} };
  beforeAll(async () => {
    h = await createHarness({ shedder });
  });
  afterAll(async () => h.close());
  const secret = () => ({ authorization: `Bearer ${h.org.test.secretKey}` });

  it('refuses scoring requests with 503 overloaded and Retry-After, before any work', async () => {
    const res = await h.app.inject({ method: 'POST', url: '/v1/signups/evaluate', headers: secret(), payload: { email: 'shed.me@gmail.com' } });
    expect(res.statusCode).toBe(503);
    expect(res.headers['retry-after']).toBe('1');
    expect(res.json().error).toMatchObject({ code: 'overloaded' });
    // Refused before auth: even a bad key gets the same fast answer, and nothing is stored.
    const bad = await h.app.inject({ method: 'POST', url: '/v1/signups/evaluate', headers: { authorization: 'Bearer nope' }, payload: { email: 'x@gmail.com' } });
    expect(bad.statusCode).toBe(503);
    const token = await h.app.inject({ method: 'POST', url: '/v1/client-tokens', headers: { authorization: `Bearer ${h.org.test.publishableKey}` }, payload: {} });
    expect(token.statusCode).toBe(503);
  });

  it('never sheds the endpoints that are not scoring (settings, feedback, reads)', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/v1/settings', headers: secret() });
    expect(res.statusCode).toBe(200);
  });

  it('serves normally when not shedding', async () => {
    shedding = false;
    const res = await h.app.inject({ method: 'POST', url: '/v1/signups/evaluate', headers: secret(), payload: { email: 'served@gmail.com' } });
    expect(res.statusCode).toBe(200);
  });
});
