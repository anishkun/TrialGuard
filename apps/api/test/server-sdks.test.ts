/**
 * Both server SDKs against the real API over HTTP (quickstart Steps 2–3). The mocked unit tests in
 * each SDK prove they match what we *think* the API does; this proves it against what it *does*.
 */
import { execFile, spawnSync } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TrialGuard, TrialGuardError } from '@trialguard/node';
import { createHarness, type Harness } from './harness.ts';

const DAY = 864e5;
const DEAD_API = 'http://127.0.0.1:9'; // discard port: nothing answers

let h: Harness;
let api: string;
beforeAll(async () => {
  h = await createHarness();
  api = await h.app.listen({ host: '127.0.0.1', port: 0 });
});
afterAll(async () => h.close());

function makeFetch(harness: Harness): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    const urlString = typeof url === 'string' ? url : url instanceof URL ? url.toString() : url.url;
    if (urlString.startsWith(DEAD_API)) {
      return fetch(url, init);
    }
    const parsed = new URL(urlString);
    const method = init?.method ?? (url instanceof Request ? url.method : 'GET');
    const headers: Record<string, string> = {};
    if (init?.headers) {
      if (init.headers instanceof Headers) {
        init.headers.forEach((v, k) => { headers[k] = v; });
      } else if (Array.isArray(init.headers)) {
        for (const [k, v] of init.headers as [string, string][]) headers[k] = v;
      } else {
        Object.assign(headers, init.headers as Record<string, string>);
      }
    }
    const res = await harness.app.inject({
      method: method as any,
      url: parsed.pathname + parsed.search,
      headers,
      payload: init?.body ? String(init.body) : undefined,
    });
    const resHeaders = new Headers();
    for (const [k, v] of Object.entries(res.headers)) {
      if (Array.isArray(v)) {
        for (const item of v) resHeaders.append(k, item);
      } else if (v !== undefined) {
        resHeaders.set(k, String(v));
      }
    }
    return new Response(res.payload, {
      status: res.statusCode,
      headers: resHeaders,
    });
  }) as typeof fetch;
}

describe('@trialguard/node against the real API', () => {
  it('runs the quickstart: evaluate, cookie, link on return, feedback, get, delete', async () => {
    const tg = new TrialGuard({ secretKey: h.org.test.secretKey, apiBase: api, fetch: makeFetch(h) });

    const first = await tg.signups.evaluate({ email: 'node.flow@gmail.com', ip: '11.8.8.8', userAgent: 'node-flow', externalUserId: 'usr_42' });
    expect(first).toMatchObject({ failedOpen: false, action: 'allow', shadowMode: true });
    expect(first.signupId).toMatch(/^sg_/);

    const res = new Response('ok');
    tg.setDeviceCookie(res, first.deviceId);
    const cookie = res.headers.get('set-cookie')!;
    expect(cookie).toContain(`tg_did=${first.deviceId}`);
    expect(tg.getDeviceCookie(new Request('https://customer.test', { headers: { cookie } }))).toBe(first.deviceId);

    h.clock.now += 20 * DAY; // first trial expires
    const again = await tg.signups.evaluate({
      email: 'node.flow+2@gmail.com',
      ip: '11.8.8.9',
      userAgent: 'node-flow-2',
      deviceIdCookie: first.deviceId,
    });
    expect(again.deviceId).toBe(first.deviceId);
    expect(again.recommendedAction).toBe('restrict');
    expect(again.linkedSignups).toEqual([
      expect.objectContaining({ signupId: first.signupId, externalUserId: 'usr_42', status: 'trial_expired', matchedOn: expect.arrayContaining(['email_normalized', 'device_id']) }),
    ]);
    expect(again.reasons.find((r) => r.code === 'LINK_IDENTITY_GRADE')?.details).toMatchObject({ linkedSignupId: first.signupId });

    const record = await tg.signups.feedback(first.signupId!, { outcome: 'confirmed_abuse', note: 'node flow' });
    expect(record).toMatchObject({ status: 'confirmed_abuse', externalUserId: 'usr_42', feedbackHistory: [expect.objectContaining({ outcome: 'confirmed_abuse' })] });
    expect((await tg.signups.get(first.signupId!)).status).toBe('confirmed_abuse');

    const settings = await tg.settings.update({ velocity: { ip1h: 7 } });
    expect(settings.velocity).toMatchObject({ ip1h: 7, device24h: 3 });

    expect(await tg.signups.deleteByEmail('node.flow@gmail.com')).toMatchObject({ deletedCount: 2 });
    const gone = await tg.signups.get(first.signupId!).catch((e) => e);
    expect(gone).toBeInstanceOf(TrialGuardError);
    expect(gone).toMatchObject({ status: 404, code: 'not_found' });
  });

  it('a wrong key fails open on evaluate but throws on other calls', async () => {
    const tg = new TrialGuard({ secretKey: `tg_sk_test_${'Z'.repeat(32)}`, apiBase: api, fetch: makeFetch(h) });
    const r = await tg.signups.evaluate({ email: 'a@gmail.com' });
    expect(r).toMatchObject({ failedOpen: true, action: 'allow', error: { status: 401, code: 'unauthorized' } });
    await expect(tg.settings.get()).rejects.toMatchObject({ status: 401 });
  });

  it('an unreachable API fails open within the time budget', async () => {
    const tg = new TrialGuard({ secretKey: h.org.test.secretKey, apiBase: DEAD_API, timeoutMs: 500 });
    const t0 = Date.now();
    const r = await tg.signups.evaluate({ email: 'a@gmail.com' });
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(r).toMatchObject({ failedOpen: true, action: 'allow', score: null });
  });
});

// --- Python --------------------------------------------------------------------------------------

const pythonDir = fileURLToPath(new URL('../../../sdks/python/', import.meta.url));
const python = [
  `${pythonDir}.venv/Scripts/python.exe`,
  `${pythonDir}.venv/bin/python`,
  process.platform === 'win32' ? 'python' : 'python3',
].find((p) => {
  if (p.includes('.venv') && !existsSync(p)) return false;
  return spawnSync(p, ['-c', 'import httpx'], { stdio: 'ignore' }).status === 0;
});

describe.runIf(python)('trialguard (Python) against the real API', () => {
  it('runs the quickstart flow, the async client and fail-open', async () => {
    // Async on purpose: the API under test runs in this process, so a sync spawn would block it.
    const { stdout: out } = await promisify(execFile)(python!, [`${pythonDir}tests/integration_flow.py`], {
      env: {
        ...process.env,
        PYTHONPATH: `${pythonDir}src`,
        TG_API_BASE: api,
        TG_SECRET_KEY: h.org.test.secretKey,
        TG_DEAD_API_BASE: DEAD_API,
      },
      encoding: 'utf8',
      timeout: 60_000,
    });
    const r = JSON.parse(out);
    expect(r.first.failed_open).toBe(false);
    expect(r.first.cookie).toMatchObject({ httponly: true, secure: true, samesite: 'Lax', max_age: 34_560_000, path: '/' });
    expect(r.second.device_id_same).toBe(true);
    expect(r.second.linked).toEqual([r.first.signup_id]);
    expect(r.second.matched_on[0]).toEqual(expect.arrayContaining(['email_normalized', 'device_id']));
    expect(r.second.codes).toContain('LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL');
    expect(r.feedback_status).toBe('confirmed_abuse');
    expect(r.get_status).toBe('confirmed_abuse');
    expect(r.settings_shadow).toBe(true);
    expect(r.deleted).toBe(2);
    expect(r.dead).toEqual({ failed_open: true, action: 'allow', code: expect.stringMatching(/timeout|network_error/) });
    expect(r.async).toEqual({ failed_open: false, has_id: true });
  }, 60_000);
});
