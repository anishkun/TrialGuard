/**
 * NFR-7.3: the quickstart is copy-pasteable. Its server-side code blocks, taken from
 * docs/quickstart.md at test time, run against the real API over HTTP with a test key. The
 * documented test inputs (FR-7.4) drive every branch of the reader's `switch` deterministically.
 * The browser blocks run in a real browser in browser-e2e.test.ts.
 */
import { execFile, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TrialGuard } from '@trialguard/node';
import { createHarness, type Harness } from './harness.ts';
import { block, fill } from './quickstart-blocks.ts';

const run = promisify(execFile);
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (...args: string[]) => (...a: unknown[]) => Promise<unknown>;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

let h: Harness;
let api: string;
beforeAll(async () => {
  h = await createHarness();
  api = await h.app.listen({ host: '127.0.0.1', port: 0 });
  // Step 4 of the quickstart, so `action` follows the score and every branch is reachable.
  const res = await h.app.inject({ method: 'PATCH', url: '/v1/settings', headers: { authorization: `Bearer ${h.org.test.secretKey}` }, payload: { shadow_mode: false } });
  expect(res.statusCode).toBe(200);
});
afterAll(async () => h.close());

describe('quickstart Node.js blocks (Steps 2, 3 and deletion)', () => {
  const signupIds: Record<string, string> = {};

  it('Step 2: the Express route handles allow, verify and restrict as written', async () => {
    let code = block('js', 'tg.signups.evaluate(');
    code = fill(code, "import { TrialGuard } from '@trialguard/node';\n", '');
    code = fill(code, 'new TrialGuard({ secretKey:', 'new TrialGuard({ apiBase: API_BASE, secretKey:');

    const routes: Record<string, (req: unknown, res: unknown) => Promise<unknown>> = {};
    const calls: [string, string, { tgSignupId: string }][] = [];
    await new AsyncFunction('TrialGuard', 'process', 'API_BASE', 'app', 'createUserAndStartTrial', 'createUserPendingVerification', code)(
      TrialGuard,
      { env: { TRIALGUARD_SECRET_KEY: h.org.test.secretKey } },
      api,
      { post: (path: string, handler: (req: unknown, res: unknown) => Promise<unknown>) => (routes[path] = handler) },
      async (email: string, _pw: string, o: { tgSignupId: string }) => calls.push(['trial', email, o]),
      async (email: string, _pw: string, o: { tgSignupId: string }) => calls.push(['pending_verification', email, o]),
    );

    for (const [email, expected] of [
      ['allow@trialguard.test', 'trial'],
      ['verify@trialguard.test', 'pending_verification'],
      ['restrict@trialguard.test', 'restricted'],
    ] as const) {
      const headers = new Map<string, string[]>();
      let sent: { status: number; body: unknown } | null = null;
      const res = {
        getHeader: (n: string) => headers.get(n.toLowerCase()),
        setHeader: (n: string, v: string[]) => headers.set(n.toLowerCase(), v),
        status: (status: number) => ({ json: (body: unknown) => (sent = { status, body }) }),
      };
      const req = { body: { email, password: 'hunter2', tg_token: null }, ip: '11.8.1.1', get: (n: string) => (n === 'user-agent' ? 'quickstart-node' : undefined), cookies: {} };
      const before = calls.length;
      await routes['/api/signup']!(req, res);

      if (expected === 'restricted') {
        expect(sent).toEqual({ status: 403, body: { error: 'Please contact support to start your trial.' } });
        expect(calls).toHaveLength(before);
      } else {
        expect(calls.at(-1)?.slice(0, 2)).toEqual([expected, email]);
        const id = calls.at(-1)![2].tgSignupId;
        expect(id).toMatch(/^sg_/);
        signupIds[email] = id;
      }
      // tg.setDeviceCookie(res, result.deviceId)
      expect(headers.get('set-cookie')?.[0]).toMatch(/^tg_did=[0-9a-f-]{36}; Max-Age=34560000; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
    }
  });

  it('Step 3: every feedback call in the block is accepted', async () => {
    const tg = new TrialGuard({ secretKey: h.org.test.secretKey, apiBase: api });
    const user = { tgSignupId: signupIds['allow@trialguard.test']! };
    await new AsyncFunction('tg', 'user', block('js', 'signups.feedback('))(tg, user);
    const got = await h.app.inject({ method: 'GET', url: `/v1/signups/${user.tgSignupId}`, headers: { authorization: `Bearer ${h.org.test.secretKey}` } });
    expect(got.json().status).toBe('confirmed_legit');
  });

  it('Deleting user data: both calls in the block work', async () => {
    const tg = new TrialGuard({ secretKey: h.org.test.secretKey, apiBase: api });
    const user = { tgSignupId: signupIds['verify@trialguard.test']!, email: 'verify@trialguard.test' };
    await new AsyncFunction('tg', 'user', block('js', 'signups.delete('))(tg, user);
    const got = await h.app.inject({ method: 'GET', url: `/v1/signups/${user.tgSignupId}`, headers: { authorization: `Bearer ${h.org.test.secretKey}` } });
    expect(got.statusCode).toBe(404);
  });
});

// --- cURL ----------------------------------------------------------------------------------------

const hasCurl = spawnSync('bash', ['-c', 'command -v curl'], { stdio: 'ignore' }).status === 0;

describe.runIf(hasCurl)('quickstart cURL block', () => {
  it('runs as written and returns a scored signup', async () => {
    let code = block('bash', 'curl -X POST');
    code = fill(code, 'https://api.trialguard.dev', api);
    code = fill(code, 'tg_sk_test_…', h.org.test.secretKey);
    // Async on purpose: the API under test runs in this process.
    const { stdout } = await run('bash', ['-c', `${code.trimEnd()} --silent --show-error`], { encoding: 'utf8', timeout: 30_000 });
    const body = JSON.parse(stdout);
    expect(body.signup_id).toMatch(/^sg_/);
    expect(typeof body.score).toBe('number');
    expect(body.device_id).toBe('3f9c2a1e-7b4d-4e8a-9c1f-2d5e6a7b8c9d');
    // The example's token is a placeholder, so it is scored as a forged one (§8.4), not rejected.
    expect(body.reasons.map((r: { code: string }) => r.code)).toContain('BEHAVIOUR_TOKEN_INVALID');
  });
});

// --- Python --------------------------------------------------------------------------------------

const pythonDir = fileURLToPath(new URL('../../../sdks/python/', import.meta.url));
const python = [`${pythonDir}.venv/Scripts/python.exe`, `${pythonDir}.venv/bin/python`, process.platform === 'win32' ? 'python' : 'python3'].find((p) => {
  if (p.includes('.venv') && !existsSync(p)) return false;
  return spawnSync(p, ['-c', 'import httpx'], { stdio: 'ignore' }).status === 0;
});

describe.runIf(python)('quickstart Python block', () => {
  it('the Flask route handles allow, verify and restrict as written', async () => {
    const snippet = fill(block('python', 'tg.signups.evaluate('), 'TrialGuard(secret_key=', `TrialGuard(api_base=${JSON.stringify(api)}, secret_key=`);
    const emails = ['allow+py@trialguard.test', 'verify+py@trialguard.test', 'restrict+py@trialguard.test'];
    const { stdout } = await run(python!, [fileURLToPath(new URL('./quickstart_flask.py', import.meta.url))], {
      env: { ...process.env, PYTHONPATH: `${pythonDir}src`, PYTHONUTF8: '1', TRIALGUARD_SECRET_KEY: h.org.test.secretKey, QS_SNIPPET: snippet, QS_EMAILS: JSON.stringify(emails) },
      encoding: 'utf8',
      timeout: 60_000,
    });
    const [allow, verify, restrict] = JSON.parse(stdout) as { status: number; body: unknown; call: [string, string] | null; cookie: { value: string; httponly: boolean } | undefined }[];
    expect(allow!.call?.[0]).toBe('trial');
    expect(allow!.call?.[1]).toMatch(/^sg_/);
    expect(verify!.call?.[0]).toBe('pending_verification');
    expect(restrict).toMatchObject({ status: 403, body: { error: 'Please contact support to start your trial.' }, call: null });
    for (const r of [allow, verify, restrict]) {
      expect(r!.cookie?.value).toMatch(UUID);
      expect(r!.cookie?.httponly).toBe(true);
    }
  });
});
