import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tenants, withTenant } from '@trialguard/db';
import { evaluate as runEngine, TEST_INPUTS } from '@trialguard/engine';
import { CHROME_MAC, createHarness, sdkSignals, type Harness } from './harness.ts';

let h: Harness;
beforeAll(async () => {
  h = await createHarness();
});
afterAll(async () => h.close());

// Each test is a different "person" on their own home network, so tests never link to each other
// through a shared IP + user-agent — exactly as unrelated people wouldn't.
let homeIp = '';
let ipCounter = 0;
beforeEach(() => {
  ipCounter++;
  homeIp = `11.${Math.floor(ipCounter / 250)}.${ipCounter % 250}.7`;
});

const DAY = 864e5;
const secret = () => ({ authorization: `Bearer ${h.org.live.secretKey}` });
const publishable = () => ({ authorization: `Bearer ${h.org.live.publishableKey}`, 'user-agent': CHROME_MAC });

async function getToken(deviceId: string, opts: { ip?: string; interact?: boolean; overrides?: Record<string, unknown>; key?: string } = {}) {
  const res = await h.app.inject({
    method: 'POST',
    url: '/v1/client-tokens',
    headers: { ...publishable(), ...(opts.key && { authorization: `Bearer ${opts.key}` }) },
    remoteAddress: opts.ip ?? homeIp,
    payload: sdkSignals(deviceId, opts.overrides),
  });
  expect(res.statusCode, res.body).toBe(200);
  const token = res.json().client_token as string;
  if (opts.interact !== false) {
    const beacon = await h.app.inject({
      method: 'POST',
      url: '/v1/client-tokens/interaction',
      headers: publishable(),
      payload: { client_token: token },
    });
    expect(beacon.statusCode).toBe(204);
  }
  return token;
}

async function evaluate(body: Record<string, unknown>, headers: Record<string, string> = {}) {
  const res = await h.app.inject({
    method: 'POST',
    url: '/v1/signups/evaluate',
    headers: { ...secret(), ...headers },
    payload: { ip: homeIp, user_agent: CHROME_MAC, ...body },
  });
  return { status: res.statusCode, body: res.json() };
}

const codes = (body: { reasons: { code: string; points: number }[] }) => Object.fromEntries(body.reasons.map((r) => [r.code, r.points]));

describe('authentication and key scope', () => {
  it('rejects a missing or unknown key', async () => {
    const res = await h.app.inject({ method: 'POST', url: '/v1/signups/evaluate', payload: { email: 'a@b.co' } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthorized');
    const bogus = await h.app.inject({
      method: 'GET',
      url: '/v1/settings',
      headers: { authorization: `Bearer tg_sk_live_${'x'.repeat(32)}` },
    });
    expect(bogus.statusCode).toBe(401);
  });

  it('keeps publishable keys out of server endpoints and secret keys out of browser ones', async () => {
    const pk = await h.app.inject({ method: 'GET', url: '/v1/settings', headers: publishable() });
    expect(pk.json().error.code).toBe('key_scope_insufficient');
    const sk = await h.app.inject({ method: 'POST', url: '/v1/client-tokens', headers: secret(), payload: sdkSignals(randomUUID()) });
    expect(sk.json().error.code).toBe('key_scope_insufficient');
  });

  it('answers CORS preflight for the browser endpoints', async () => {
    const res = await h.app.inject({
      method: 'OPTIONS',
      url: '/v1/client-tokens',
      headers: { origin: 'https://app.customer.com', 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('https://app.customer.com');
  });
});

describe('evaluate: the happy path', () => {
  it('scores an honest signup with the SDK and returns the device id to set as a cookie', async () => {
    const device = randomUUID();
    const token = await getToken(device);
    h.clock.now += 20_000;
    const { status, body } = await evaluate({ email: 'first.timer@gmail.com', client_token: token, external_user_id: 'usr_1' });
    expect(status).toBe(200);
    expect(body).toMatchObject({
      score: 5,
      action: 'allow',
      recommended_action: 'allow',
      shadow_mode: true, // new tenants start in shadow mode
      thresholds: { verify: 50, restrict: 80 },
      device_id: device,
      linked_signups: [],
      ruleset_version: '2026-09-23.1',
    });
    expect(body.signup_id).toMatch(/^sg_[0-9A-Z]{26}$/);
    expect(codes(body)).toEqual({ EMAIL_FREE_PROVIDER: 5 });
    expect(body.signals.device).toMatchObject({ sdk_present: true, device_id_source: 'sdk', headless: false });
    expect(body.signals.behaviour).toMatchObject({ time_to_submit_ms: 20_000, token_ip_match: true });
    expect(body.signals.network).toMatchObject({ ip_class: 'unknown' });
  });
});

describe('onboarding', () => {
  it('records when the browser script first fetched a token, once', async () => {
    const tenantId = h.other.test.tenantId; // no other test uses this tenant's publishable key
    const firstAt = async () =>
      (await withTenant(h.db, tenantId, (tx) => tx.select({ at: tenants.firstClientTokenAt }).from(tenants)))[0]!.at;
    expect(await firstAt()).toBeNull();
    await getToken(randomUUID(), { key: h.other.test.publishableKey, interact: false });
    await expect.poll(firstAt).toBeInstanceOf(Date);
    const at = await firstAt();
    await getToken(randomUUID(), { key: h.other.test.publishableKey, interact: false });
    expect(await firstAt()).toEqual(at);
  });
});

describe('evaluate: repeat trials (S4, S16, S7)', () => {
  it('links a plus-alias re-signup from the same browser after the first trial expired', async () => {
    const device = randomUUID();
    const first = await evaluate({ email: 'alice@gmail.com', client_token: await getToken(device), trial_length_days: 14 });
    expect(first.status).toBe(200);

    h.clock.now += 15 * DAY; // first trial has expired, no feedback sent
    h.clock.now += 20_000;
    const second = await evaluate({ email: 'Alice+trial2@GMail.com', client_token: await getToken(device) });
    expect(second.body.recommended_action).toBe('restrict');
    expect(second.body.action).toBe('allow'); // still shadow mode
    expect(codes(second.body)).toMatchObject({
      LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL: 50,
      LINK_DEVICE_ID_EXPIRED_TRIAL: 45,
      LINK_DEVICE_BOTH: 10,
      LINK_IDENTITY_GRADE: 15,
      EMAIL_PLUS_ALIAS: 10,
    });
    expect(second.body.linked_signups).toEqual([
      expect.objectContaining({ signup_id: first.body.signup_id, status: 'trial_expired', matched_on: expect.arrayContaining(['email_normalized', 'device_id', 'fingerprint', 'ip_ua']) }),
    ]);
  });

  it('enforces once shadow mode is switched off', async () => {
    const patch = await h.app.inject({ method: 'PATCH', url: '/v1/settings', headers: secret(), payload: { shadow_mode: false } });
    expect(patch.statusCode).toBe(200);
    const device = randomUUID();
    await evaluate({ email: 'bob.cycle@gmail.com', client_token: await getToken(device), payment_fingerprint: 'card_fp_1' });
    h.clock.now += 20 * DAY;
    const again = await evaluate({ email: 'totally.new@outlook.com', payment_fingerprint: 'card_fp_1', ip: '198.51.100.9' });
    expect(codes(again.body)).toMatchObject({ LINK_PAYMENT_FINGERPRINT_EXPIRED_TRIAL: 50, LINK_IDENTITY_GRADE: 15, IP_VPN_PROXY: 15 });
    expect(again.body).toMatchObject({ action: 'restrict', shadow_mode: false });
    await h.app.inject({ method: 'PATCH', url: '/v1/settings', headers: secret(), payload: { shadow_mode: true } });
  });

  it('never flags a paying customer opening a second workspace (feedback converted_to_paid)', async () => {
    const device = randomUUID();
    const first = await evaluate({ email: 'carol@gmail.com', client_token: await getToken(device) });
    const fb = await h.app.inject({
      method: 'POST',
      url: `/v1/signups/${first.body.signup_id}/feedback`,
      headers: secret(),
      payload: { outcome: 'converted_to_paid', note: 'upgraded to Pro' },
    });
    expect(fb.statusCode).toBe(200);
    expect(fb.json()).toMatchObject({ status: 'converted_to_paid', feedback_history: [expect.objectContaining({ outcome: 'converted_to_paid', source: 'api' })] });

    h.clock.now += 20 * DAY;
    const second = await evaluate({ email: 'carol@gmail.com', client_token: await getToken(device) });
    expect(codes(second.body)).toMatchObject({ LINK_TO_PAYING_ACCOUNT: -20 });
    expect(second.body.score).toBe(0);
  });
});

describe('evaluate: domain age (RDAP, §9.4)', () => {
  beforeEach(() => {
    h.clock.now += 1000; // leave room for a human-speed form fill below
  });
  const human = async () => {
    const t = await getToken(randomUUID());
    h.clock.now += 20_000;
    return t;
  };

  it('an established corporate domain earns the corporate discount (S1)', async () => {
    const { body } = await evaluate({ email: 'bob@acme-corp.com', client_token: await human() });
    expect(codes(body)).toEqual({ EMAIL_CORPORATE: -10 });
    expect(body.signals.email).toMatchObject({ domain_class: 'corporate', domain_age_days: 4000 });
  });

  it('a days-old domain is flagged; an unknown age never fires either rule', async () => {
    const fresh = await evaluate({ email: 'ceo@fresh-domain.xyz', client_token: await human() });
    expect(codes(fresh.body)).toEqual({ EMAIL_DOMAIN_NEW: 20 });
    homeIp = '12.1.2.3'; // a different person
    const unknown = await evaluate({ email: 'someone@never-seen.org', client_token: await human() });
    expect(codes(unknown.body)).toEqual({});
    expect(unknown.body.signals.email.domain_class).toBe('unknown');
  });
});

describe('evaluate: device id cookie (§8.9)', () => {
  it('server-only integrations get a device id that links on the next visit', async () => {
    const first = await evaluate({ email: 'dana@acme-corp.com' });
    expect(first.body.signals.device).toMatchObject({ sdk_present: false, device_id_source: 'none' });
    h.clock.now += 20 * DAY;
    const second = await evaluate({ email: 'dana2@other-corp.com', device_id_cookie: first.body.device_id });
    expect(second.body.device_id).toBe(first.body.device_id);
    expect(codes(second.body)).toHaveProperty('LINK_DEVICE_ID_EXPIRED_TRIAL', 45);
  });

  it('on conflict the cookie wins, DEVICE_ID_CONFLICT fires, and the cookie value is returned', async () => {
    const cookie = randomUUID();
    const sdk = randomUUID();
    const { body } = await evaluate({ email: 'erin@gmail.com', device_id_cookie: cookie, client_token: await getToken(sdk) });
    expect(body.device_id).toBe(cookie);
    expect(body.signals.device.device_id_source).toBe('conflict');
    expect(codes(body)).toHaveProperty('DEVICE_ID_CONFLICT', 10);
  });

  it('ignores a tampered cookie instead of rejecting the request', async () => {
    const { status, body } = await evaluate({ email: 'frank@gmail.com', device_id_cookie: "'; drop table signups; --" });
    expect(status).toBe(200);
    expect(body.signals.device.device_id_source).toBe('none');
  });
});

describe('evaluate: token attacks are scored, never rejected (§8.4)', () => {
  it('a forged token → BEHAVIOUR_TOKEN_INVALID, 200 not 400', async () => {
    const { status, body } = await evaluate({ email: 'x9f2@tempmail.io', client_token: 'tgct_v1.eyJmb3JnZWQiOnRydWV9.AAAA' });
    expect(status).toBe(200);
    expect(codes(body)).toEqual({ BEHAVIOUR_TOKEN_INVALID: 50, EMAIL_DISPOSABLE: 40, DEVICE_SDK_ABSENT: 10 });
    expect(body.recommended_action).toBe('restrict');
  });

  it("another tenant's token is invalid here", async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/client-tokens',
      headers: { authorization: `Bearer ${h.other.live.publishableKey}`, 'user-agent': CHROME_MAC },
      payload: sdkSignals(randomUUID()),
    });
    const { body } = await evaluate({ email: 'gina@gmail.com', client_token: res.json().client_token });
    expect(codes(body)).toHaveProperty('BEHAVIOUR_TOKEN_INVALID', 50);
  });

  it('a replayed token → BEHAVIOUR_TOKEN_REPLAY; a token moved to another network → IP mismatch', async () => {
    const token = await getToken(randomUUID());
    await evaluate({ email: 'hank@gmail.com', client_token: token });
    const replay = await evaluate({ email: 'hank2@tempmail.io', client_token: token, ip: '8.8.4.4' });
    expect(codes(replay.body)).toMatchObject({ BEHAVIOUR_TOKEN_REPLAY: 50, BEHAVIOUR_TOKEN_IP_MISMATCH: 15 });
    expect(replay.body.recommended_action).toBe('restrict');
  });

  it('does not compare IPv4 with IPv6 (dual-stack users reach site and API over different families)', async () => {
    const token = await getToken(randomUUID(), { ip: '73.15.20.1' });
    h.clock.now += 20_000;
    const { body } = await evaluate({ email: 'dual.stack@gmail.com', client_token: token, ip: '2001:db8:85a3::8a2e:370:7334' });
    expect(codes(body)).not.toHaveProperty('BEHAVIOUR_TOKEN_IP_MISMATCH');
    expect(body.signals.behaviour).not.toHaveProperty('token_ip_match');
  });

  it('tolerates an IP change within the same /24 (mobile networks)', async () => {
    const token = await getToken(randomUUID(), { ip: '73.15.20.1' });
    const { body } = await evaluate({ email: 'ivy@gmail.com', client_token: token, ip: '73.15.20.200' });
    expect(codes(body)).not.toHaveProperty('BEHAVIOUR_TOKEN_IP_MISMATCH');
  });

  it('an expired token counts as SDK absent, informationally flagged', async () => {
    const token = await getToken(randomUUID());
    h.clock.now += 16 * 60_000;
    const { body } = await evaluate({ email: 'jack@gmail.com', client_token: token });
    expect(codes(body)).toMatchObject({ DEVICE_SDK_ABSENT: 10, BEHAVIOUR_TOKEN_EXPIRED: 0 });
  });

  it('bot-like timing and a headless browser are caught', async () => {
    const token = await getToken(randomUUID(), { interact: false, overrides: { automation_markers: { webdriver: true } } });
    h.clock.now += 900;
    const { body } = await evaluate({ email: 'kim@gmail.com', client_token: token });
    expect(codes(body)).toMatchObject({ DEVICE_HEADLESS: 30, BEHAVIOUR_FAST_SUBMIT: 15, BEHAVIOUR_NO_INTERACTION: 10 });
  });
});

describe('evaluate: account farming (S18)', () => {
  it('velocity catches five fresh accounts from one browser within the hour', async () => {
    const device = randomUUID();
    let last: { body: { reasons: { code: string; points: number }[]; recommended_action: string } } | undefined;
    for (let i = 0; i < 5; i++) {
      h.clock.now += 5 * 60_000;
      last = await evaluate({ email: `farm.account.${randomUUID().slice(0, 8)}@gmail.com`, client_token: await getToken(device), ip: '100.20.30.40' });
    }
    expect(codes(last!.body)).toMatchObject({ VELOCITY_DEVICE_24H: 35, VELOCITY_IP_1H: 20 });
    expect(last!.body.recommended_action).toBe('restrict');
  });
});

describe('tenant isolation', () => {
  it("a signup at another customer never links to this customer's history", async () => {
    const device = randomUUID();
    await evaluate({ email: 'shared.person@gmail.com', device_id_cookie: device });
    h.clock.now += 20 * DAY;
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/signups/evaluate',
      headers: { authorization: `Bearer ${h.other.live.secretKey}` },
      payload: { email: 'shared.person@gmail.com', device_id_cookie: device, ip: homeIp, user_agent: CHROME_MAC },
    });
    expect(res.json().linked_signups).toEqual([]);
  });

  it("cannot read another tenant's signup by id", async () => {
    const mine = await evaluate({ email: 'private@gmail.com' });
    const res = await h.app.inject({ method: 'GET', url: `/v1/signups/${mine.body.signup_id}`, headers: { authorization: `Bearer ${h.other.live.secretKey}` } });
    expect(res.statusCode).toBe(404);
  });
});

describe('records, deletion, idempotency, dry run', () => {
  it('GET returns the stored record without raw PII; DELETE removes it (FR-8.1)', async () => {
    const { body } = await evaluate({ email: 'leo@gmail.com', metadata: { plan: 'pro-trial' } });
    const got = await h.app.inject({ method: 'GET', url: `/v1/signups/${body.signup_id}`, headers: secret() });
    expect(got.json()).toMatchObject({ signup_id: body.signup_id, status: 'trial_active', metadata: { plan: 'pro-trial' }, feedback_history: [] });
    expect(got.body).not.toContain('leo@gmail.com');
    expect((await h.app.inject({ method: 'DELETE', url: `/v1/signups/${body.signup_id}`, headers: secret() })).statusCode).toBe(204);
    expect((await h.app.inject({ method: 'GET', url: `/v1/signups/${body.signup_id}`, headers: secret() })).statusCode).toBe(404);
  });

  it('delete-by-email removes every signup for the normalised address', async () => {
    await evaluate({ email: 'mia@gmail.com' });
    await evaluate({ email: 'm.i.a+again@gmail.com' });
    const res = await h.app.inject({ method: 'POST', url: '/v1/signups/delete-by-email', headers: secret(), payload: { email: 'MIA@googlemail.com' } });
    expect(res.json().deleted_count).toBe(2);
    h.clock.now += 20 * DAY;
    const after = await evaluate({ email: 'mia@gmail.com' });
    expect(after.body.linked_signups).toEqual([]);
  });

  it('Idempotency-Key replays the original response; a different body is a conflict', async () => {
    const key = randomUUID();
    const a = await evaluate({ email: 'nora@gmail.com' }, { 'idempotency-key': key });
    const b = await evaluate({ email: 'nora@gmail.com' }, { 'idempotency-key': key });
    expect(b.body.signup_id).toBe(a.body.signup_id);
    const c = await evaluate({ email: 'someone.else@gmail.com' }, { 'idempotency-key': key });
    expect(c.status).toBe(409);
    expect(c.body.error.code).toBe('idempotency_conflict');
  });

  it('dry_run scores without persisting or affecting future linkage', async () => {
    const dry = await evaluate({ email: 'oscar@gmail.com', dry_run: true });
    expect(dry.body.signup_id).toBeNull();
    h.clock.now += 20 * DAY;
    const real = await evaluate({ email: 'oscar@gmail.com' });
    expect(real.body.linked_signups).toEqual([]);
  });
});

describe('validation and errors match the contract', () => {
  it('missing email → 400 invalid_request with param', async () => {
    const { status, body } = await evaluate({ email: undefined });
    expect(status).toBe(400);
    expect(body.error).toMatchObject({ code: 'invalid_request', param: 'email' });
    expect(body.error.request_id).toMatch(/^req_/);
  });

  it('malformed email → 400', async () => {
    expect((await evaluate({ email: 'not-an-email' })).status).toBe(400);
  });

  it('malformed IP → 400 invalid_ip', async () => {
    const { status, body } = await evaluate({ email: 'pat@gmail.com', ip: '999.1.1.1' });
    expect(status).toBe(400);
    expect(body.error.code).toBe('invalid_ip');
  });

  it('fields over their contract maxLength → 400 invalid_request', async () => {
    for (const body of [
      { email: `${'a'.repeat(250)}@gmail.com` },
      { email: 'pat@gmail.com', metadata: { note: 'x'.repeat(1025) } },
      { email: 'pat@gmail.com', phone: `+1${'5'.repeat(40)}` },
    ]) {
      const res = await evaluate(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('invalid_request');
    }
  });

  it('fields within their maxLength are accepted', async () => {
    const res = await evaluate({ email: `user.${'a'.repeat(100)}@gmail.com`, metadata: { note: 'x'.repeat(1024) } });
    expect(res.status).toBe(200);
    expect(res.body.signup_id).toMatch(/^sg_/);
  });
});

describe('settings', () => {
  it('returns defaults and validates patches', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/v1/settings', headers: secret() });
    expect(res.json()).toMatchObject({ default_trial_length_days: 14, retention_days: 90, velocity: { device_24h: 3 } });
    const bad = await h.app.inject({ method: 'PATCH', url: '/v1/settings', headers: secret(), payload: { thresholds: { verify: 90, restrict: 80 } } });
    expect(bad.statusCode).toBe(400);
  });

  it('sdk_absent_neutral makes a missing SDK score 0 (server-only tenants)', async () => {
    await h.app.inject({ method: 'PATCH', url: '/v1/settings', headers: secret(), payload: { sdk_absent_neutral: true } });
    const { body } = await evaluate({ email: 'server.only@gmail.com' });
    expect(codes(body)).not.toHaveProperty('DEVICE_SDK_ABSENT');
    await h.app.inject({ method: 'PATCH', url: '/v1/settings', headers: secret(), payload: { sdk_absent_neutral: false } });
    expect(codes((await evaluate({ email: 'server.only2@gmail.com' })).body)).toHaveProperty('DEVICE_SDK_ABSENT', 10);
  });

  it('IP allow-list zeroes network rules for the office range', async () => {
    await h.app.inject({ method: 'PATCH', url: '/v1/settings', headers: secret(), payload: { allowlist_ip_ranges: ['185.220.101.0/24'] } });
    const { body } = await evaluate({ email: 'qa@gmail.com', ip: '185.220.101.1' });
    expect(codes(body)).toMatchObject({ ALLOWLIST_IP_RANGE: 0 });
    expect(codes(body)).not.toHaveProperty('IP_TOR');
    await h.app.inject({ method: 'PATCH', url: '/v1/settings', headers: secret(), payload: { allowlist_ip_ranges: [] } });
  });
});

describe('health', () => {
  it('reports db, kv and reference data', async () => {
    const res = await h.app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ db: true, kv: true, reference: { counts: { disposable: 2, tor: 1 } } });
  });
});

describe('test-mode inputs (FR-7.4)', () => {
  const testKey = () => ({ authorization: `Bearer ${h.org.test.secretKey}` });

  it('each documented input returns its fixed score and reasons, whatever else is sent', async () => {
    for (const t of TEST_INPUTS) {
      const expected = runEngine({ signals: t.signals });
      for (const extra of [{}, { ip: '185.220.101.1', user_agent: 'curl/8.0', client_token: 'garbage' }]) {
        const { status, body } = await evaluate({ email: `${t.name}+run@trialguard.test`, ...extra }, testKey());
        expect(status, t.name).toBe(200);
        expect(body.score, t.name).toBe(expected.score);
        expect(body.recommended_action, t.name).toBe(t.action);
        expect(codes(body), t.name).toEqual(Object.fromEntries(expected.reasons.map((r) => [r.code, r.points])));
        expect(body.linked_signups).toEqual([]);
        // The displayed signals are the ones scored, not the literal address (`+run` is not an alias here).
        expect(body.signals.email.plus_alias).toBe(false);
        expect(body.signals.device.sdk_present).toBe(t.signals.device.sdkPresent);
      }
    }
  });

  it('never links: not to each other, and not to a later real signup from the same device', async () => {
    const cookie = randomUUID();
    const a = await evaluate({ email: 'restrict@trialguard.test', device_id_cookie: cookie }, testKey());
    const b = await evaluate({ email: 'restrict@trialguard.test', device_id_cookie: cookie }, testKey());
    expect(b.body.device_id).toBe(cookie);
    expect(b.body.linked_signups).toEqual([]);
    const real = await evaluate({ email: 'real.person@gmail.com', device_id_cookie: cookie }, testKey());
    expect(real.body.linked_signups).toEqual([]);
    expect(codes(real.body)).not.toHaveProperty('VELOCITY_DEVICE_24H');
    const stored = await h.app.inject({ method: 'GET', url: `/v1/signups/${a.body.signup_id}`, headers: testKey() });
    expect(stored.statusCode).toBe(200);
  });

  it('an unknown name at the test domain is an error, not an ordinary score', async () => {
    const { status, body } = await evaluate({ email: 'restirct@trialguard.test' }, testKey());
    expect(status).toBe(400);
    expect(body.error).toMatchObject({ code: 'invalid_email', param: 'email' });
    expect(body.error.message).toContain('/guides/test-mode/');
  });

  it('live keys score the test domain like any other', async () => {
    const { status, body } = await evaluate({ email: 'restrict@trialguard.test' });
    expect(status).toBe(200);
    expect(codes(body)).not.toHaveProperty('DEVICE_HEADLESS');
    expect(body.recommended_action).not.toBe('restrict');
  });
});
