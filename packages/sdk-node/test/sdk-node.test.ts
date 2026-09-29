import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { deviceCookieHeader, getDeviceCookie, setDeviceCookie, TrialGuard, TrialGuardError, type EvaluateInput } from '../src/index.ts';
import { snakify } from '../src/case.ts';

const SK = `tg_sk_test_${'a'.repeat(32)}`;
const UUID = '3f9c2a1e-7b4d-4e8a-9c1f-2d5e6a7b8c9d';

function mockFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit; body: unknown }[] = [];
  const fn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init!, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return handler(String(url), init!);
  }) as unknown as typeof fetch;
  return { fn, calls };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const apiResult = {
  signup_id: 'sg_01J7Q4M2X8',
  score: 92,
  action: 'allow',
  recommended_action: 'restrict',
  shadow_mode: true,
  thresholds: { verify: 50, restrict: 80 },
  reasons: [{ code: 'LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL', points: 50, message: 'm', details: { linked_signup_id: 'sg_X' } }],
  linked_signups: [{ signup_id: 'sg_X', created_at: '2026-07-02T09:14:31Z', status: 'trial_expired', matched_on: ['email_normalized'] }],
  device_id: UUID,
  signals: { velocity: { device_24h: 1, email_domain_1h: 3 } },
  ruleset_version: '2026-09-23.1',
  evaluated_at: '2026-09-23T10:00:00Z',
};

describe('construction', () => {
  it('refuses a publishable key with a helpful message, and anything that is not a secret key', () => {
    expect(() => new TrialGuard({ secretKey: `tg_pk_live_${'a'.repeat(32)}` })).toThrow(/publishable key/);
    expect(() => new TrialGuard({ secretKey: 'nope' })).toThrow(/tg_sk_/);
  });
});

describe('signups.evaluate', () => {
  it('sends snake_case, auth and an idempotency key; returns camelCase', async () => {
    const { fn, calls } = mockFetch(() => json(apiResult));
    const tg = new TrialGuard({ secretKey: SK, apiBase: 'https://api.test/', fetch: fn });
    const r = await tg.signups.evaluate({
      email: 'alice+trial2@gmail.com',
      ip: '203.0.113.42',
      userAgent: 'UA',
      clientToken: 'tgct_v1.x.y',
      deviceIdCookie: UUID,
      externalUserId: null,
      metadata: { planName: 'pro-trial' },
    });
    const [call] = calls;
    expect(call!.url).toBe('https://api.test/v1/signups/evaluate');
    const headers = call!.init.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${SK}`);
    expect(headers['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    expect(call!.body).toEqual({
      email: 'alice+trial2@gmail.com',
      ip: '203.0.113.42',
      user_agent: 'UA',
      client_token: 'tgct_v1.x.y',
      device_id_cookie: UUID,
      metadata: { planName: 'pro-trial' }, // customer keys are never renamed
    });
    expect(r).toMatchObject({
      signupId: 'sg_01J7Q4M2X8',
      score: 92,
      recommendedAction: 'restrict',
      shadowMode: true,
      deviceId: UUID,
      failedOpen: false,
      reasons: [{ code: 'LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL', details: { linkedSignupId: 'sg_X' } }],
      linkedSignups: [{ signupId: 'sg_X', matchedOn: ['email_normalized'] }],
      signals: { velocity: { device24h: 1, emailDomain1h: 3 } },
    });
  });

  it('fails open on a timeout, within the budget, and reports it', async () => {
    const onError = vi.fn();
    const { fn } = mockFetch((_u, init) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new Error('aborted')))));
    const tg = new TrialGuard({ secretKey: SK, timeoutMs: 120, fetch: fn, onError });
    const t0 = Date.now();
    const r = await tg.signups.evaluate({ email: 'a@b.co', deviceIdCookie: UUID });
    expect(Date.now() - t0).toBeLessThan(600);
    expect(r).toMatchObject({ action: 'allow', score: null, failedOpen: true, deviceId: UUID, signupId: null });
    expect(r.error?.code).toBe('timeout');
    expect(onError).toHaveBeenCalledWith(expect.any(TrialGuardError));
  });

  it('fails open on 5xx, 401 and network errors — never throws', async () => {
    for (const handler of [
      () => json({ error: { code: 'internal_error', message: 'boom' } }, 500),
      () => json({ error: { code: 'unauthorized', message: 'bad key' } }, 401),
      () => {
        throw new TypeError('fetch failed');
      },
    ]) {
      const { fn } = mockFetch(handler);
      const r = await new TrialGuard({ secretKey: SK, fetch: fn }).signups.evaluate({ email: 'a@b.co' });
      expect(r.failedOpen).toBe(true);
      expect(r.action).toBe('allow');
    }
    // Even with nonsense input.
    const { fn } = mockFetch(() => json(apiResult));
    const r = await new TrialGuard({ secretKey: SK, fetch: fn }).signups.evaluate(undefined as unknown as EvaluateInput);
    expect(r.failedOpen).toBe(true);
  });

  it('retries once on a retryable error with the same idempotency key', async () => {
    let n = 0;
    const { fn, calls } = mockFetch(() => (++n === 1 ? json({ error: { code: 'internal_error' } }, 503) : json(apiResult)));
    const r = await new TrialGuard({ secretKey: SK, fetch: fn }).signups.evaluate({ email: 'a@b.co' });
    expect(r.failedOpen).toBe(false);
    expect(calls).toHaveLength(2);
    const key = (c: (typeof calls)[number]) => (c.init.headers as Record<string, string>)['idempotency-key'];
    expect(key(calls[0]!)).toBe(key(calls[1]!));
  });

  it('does not retry 503 overloaded (a retry adds to the overload) and fails open at once', async () => {
    const { fn, calls } = mockFetch(() => json({ error: { code: 'overloaded', message: 'shedding' } }, 503));
    const r = await new TrialGuard({ secretKey: SK, fetch: fn }).signups.evaluate({ email: 'a@b.co' });
    expect(calls).toHaveLength(1);
    expect(r).toMatchObject({ failedOpen: true, action: 'allow', error: { status: 503, code: 'overloaded', retryable: false } });
  });

  it('does not retry a 400 (a retry cannot fix it) and still fails open', async () => {
    const { fn, calls } = mockFetch(() => json({ error: { code: 'invalid_email', message: 'bad', param: 'email' } }, 400));
    const r = await new TrialGuard({ secretKey: SK, fetch: fn }).signups.evaluate({ email: 'nope' });
    expect(calls).toHaveLength(1);
    expect(r.error).toMatchObject({ status: 400, code: 'invalid_email', param: 'email' });
  });

  it('does not return a tampered cookie as the device id when failing open', async () => {
    const { fn } = mockFetch(() => json({}, 503));
    const r = await new TrialGuard({ secretKey: SK, fetch: fn }).signups.evaluate({ email: 'a@b.co', deviceIdCookie: 'x; Path=/' });
    expect(r.deviceId).toBeNull();
  });
});

describe('other calls throw TrialGuardError (they are not on the signup path)', () => {
  it('feedback / get / delete / deleteByEmail / settings map paths, bodies and cases', async () => {
    const { fn, calls } = mockFetch((url, init) => {
      if (init.method === 'DELETE') return new Response(null, { status: 204 });
      if (url.endsWith('/delete-by-email')) return json({ deleted_count: 2, deleted_signup_ids: ['sg_1', 'sg_2'] });
      if (url.endsWith('/settings')) return json({ shadow_mode: false, velocity: { ip_1h: 50 } });
      return json({ ...apiResult, status: 'converted_to_paid', feedback_history: [{ outcome: 'converted_to_paid', source: 'api', recorded_at: 'x' }] });
    });
    const tg = new TrialGuard({ secretKey: SK, apiBase: 'https://api.test', fetch: fn });
    expect((await tg.signups.feedback('sg_1', { outcome: 'converted_to_paid' })).feedbackHistory[0]!.recordedAt).toBe('x');
    expect((await tg.signups.get('sg_1')).status).toBe('converted_to_paid');
    await tg.signups.delete('sg_1');
    expect(await tg.signups.deleteByEmail('a@b.co')).toEqual({ deletedCount: 2, deletedSignupIds: ['sg_1', 'sg_2'] });
    expect((await tg.settings.update({ velocity: { ip1h: 50 } })).velocity.ip1h).toBe(50);
    expect(calls.map((c) => `${c.init.method} ${c.url.replace('https://api.test/v1', '')}`)).toEqual([
      'POST /signups/sg_1/feedback',
      'GET /signups/sg_1',
      'DELETE /signups/sg_1',
      'POST /signups/delete-by-email',
      'PATCH /settings',
    ]);
    expect(calls[0]!.body).toEqual({ outcome: 'converted_to_paid', source: 'api' });
    expect(calls.at(-1)!.body).toEqual({ velocity: { ip_1h: 50 } });
  });

  it('surfaces API errors with status, code and request id', async () => {
    const { fn } = mockFetch(() => json({ error: { code: 'not_found', message: 'No such signup', request_id: 'req_1' } }, 404));
    const err = await new TrialGuard({ secretKey: SK, fetch: fn }).signups.get('sg_missing').catch((e) => e);
    expect(err).toBeInstanceOf(TrialGuardError);
    expect(err).toMatchObject({ status: 404, code: 'not_found', requestId: 'req_1', retryable: false });
  });
});

describe('device cookie helpers (§8.9)', () => {
  it('builds the exact header from the quickstart', () => {
    expect(deviceCookieHeader(UUID)).toBe(`tg_did=${UUID}; Max-Age=34560000; Path=/; Secure; HttpOnly; SameSite=Lax`);
  });

  it('works on a real Node http response and keeps other cookies', async () => {
    const server = createServer((_req, res) => {
      res.setHeader('set-cookie', ['session=abc; HttpOnly']);
      setDeviceCookie(res, UUID);
      res.end('ok');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    server.close();
    expect(res.headers.getSetCookie()).toEqual(['session=abc; HttpOnly', deviceCookieHeader(UUID)]);
  });

  it('works on Fetch Response / Headers, Fastify-style reply and Next.js-style cookies', () => {
    const response = new Response('ok');
    setDeviceCookie(response, UUID);
    expect(response.headers.get('set-cookie')).toContain(`tg_did=${UUID}`);

    const header = vi.fn();
    setDeviceCookie({ header }, UUID);
    expect(header).toHaveBeenCalledWith('set-cookie', deviceCookieHeader(UUID));

    const set = vi.fn();
    setDeviceCookie({ headers: new Headers(), cookies: { set } }, UUID);
    expect(set).toHaveBeenCalledWith('tg_did', UUID, expect.objectContaining({ httpOnly: true, secure: true, sameSite: 'lax', maxAge: 34_560_000 }));
  });

  it('ignores null or invalid ids and never throws', () => {
    const header = vi.fn();
    setDeviceCookie({ header }, null);
    setDeviceCookie({ header }, 'x; Domain=evil.com');
    setDeviceCookie(null, UUID);
    setDeviceCookie({ setHeader: () => { throw new Error('headers sent'); }, getHeader: () => undefined }, UUID);
    expect(header).not.toHaveBeenCalled();
  });

  it('reads the cookie from Express, raw Node and Fetch requests; rejects garbage', () => {
    expect(getDeviceCookie({ cookies: { tg_did: UUID } })).toBe(UUID);
    expect(getDeviceCookie({ headers: { cookie: `a=1; tg_did=${UUID}; b=2` } })).toBe(UUID);
    expect(getDeviceCookie(new Request('https://x.test', { headers: { cookie: `tg_did=${UUID}` } }))).toBe(UUID);
    expect(getDeviceCookie({ cookies: { get: () => ({ value: UUID }) } })).toBe(UUID);
    expect(getDeviceCookie({ headers: { cookie: 'tg_did=garbage' } })).toBeUndefined();
    expect(getDeviceCookie(undefined)).toBeUndefined();
  });
});

describe('contract (api/openapi.yaml)', () => {
  const spec = parse(readFileSync(new URL('../../../api/openapi.yaml', import.meta.url), 'utf8'));
  const schemas = spec.components.schemas;

  it('every EvaluateInput field maps to an EvaluateRequest property', () => {
    const input: Required<Omit<EvaluateInput, 'idempotencyKey'>> = {
      email: '', ip: '', userAgent: '', clientToken: '', deviceIdCookie: '', externalUserId: '', phone: '',
      recoveryEmail: '', paymentFingerprint: '', trialLengthDays: 1, dryRun: false, metadata: {},
    };
    const sent = Object.keys(snakify<object>(input)).sort();
    const allowed = Object.keys(schemas.EvaluateRequest.properties);
    expect(sent.filter((k) => !allowed.includes(k))).toEqual([]);
    expect(allowed.filter((k) => !sent.includes(k))).toEqual([]);
  });

  it('settings patches use SettingsUpdate property names', () => {
    const sent = Object.keys(
      snakify<object>({
        shadowMode: 1, thresholds: 1, defaultTrialLengthDays: 1, retentionDays: 1, allowlistEmailDomains: 1,
        allowlistIpRanges: 1, velocity: 1, perTrialCost: 1, sdkAbsentNeutral: 1,
      }),
    );
    expect(sent.sort()).toEqual(Object.keys(schemas.SettingsUpdate.properties).sort());
    const velocity = Object.keys(snakify<object>({ device24h: 1, ip1h: 1, subnet24h: 1, emailDomain1h: 1 }));
    expect(velocity.sort()).toEqual(Object.keys(schemas.VelocitySettings.properties).sort());
  });
});
