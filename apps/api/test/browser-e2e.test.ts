/**
 * The quickstart, end to end, in a real browser (docs/quickstart.md Steps 1–2). The signup page is
 * built from the quickstart's own browser code blocks (NFR-7.3):
 *
 *   customer page (localhost:A) ── tg.js via the async `tgq` snippet ──► TrialGuard API (127.0.0.1:B)
 *        │  form submit with tg_token                                            ▲
 *        ▼                                                                       │
 *   customer backend (localhost:A /signup) ── evaluate (secret key) ─────────────┘
 *        └─ Set-Cookie: tg_did=<device_id>; HttpOnly …   (§8.9 dual write)
 *
 * Page and API are different origins, so CORS is exercised for real. Runs in every engine found:
 * an installed Chrome or Edge, and Playwright's WebKit (Safari's engine) if it has been installed
 * with `playwright-core install webkit`. Engines that are missing are skipped, unless named in
 * TG_E2E_REQUIRE (CI sets it, so a missing browser fails instead of silently skipping).
 */
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, webkit, type Browser } from 'playwright-core';
import { createHarness, type Harness } from './harness.ts';
import { block, fill } from './quickstart-blocks.ts';

const CHANNELS: Array<{ channel: 'chrome' | 'msedge'; paths: string[] }> = [
  {
    channel: 'chrome',
    paths: [
      'C:/Program Files/Google/Chrome/Application/chrome.exe',
      '/usr/bin/google-chrome',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ],
  },
  { channel: 'msedge', paths: ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/microsoft-edge'] },
];
const installed = CHANNELS.find((c) => c.paths.some((p) => existsSync(p)));
const sdkBundle = new URL('../../../packages/sdk-browser/dist/trialguard.js', import.meta.url);

interface Engine {
  name: string;
  available: boolean;
  launch: () => Promise<Browser>;
}
const ENGINES: Engine[] = [
  { name: installed?.channel ?? 'chrome', available: !!installed, launch: () => chromium.launch({ channel: installed!.channel, headless: true }) },
  { name: 'webkit', available: existsSync(webkit.executablePath()), launch: () => webkit.launch({ headless: true }) },
];
const required = (process.env.TG_E2E_REQUIRE ?? '').split(',').filter(Boolean);
for (const name of required) {
  const engine = ENGINES.find((e) => e.name === name);
  if (!engine?.available) throw new Error(`TG_E2E_REQUIRE names ${name}, but it is not installed`);
  if (!existsSync(sdkBundle)) throw new Error('TG_E2E_REQUIRE is set, but the SDK bundle is not built');
}

type EvaluateResult = {
  signup_id: string;
  score: number;
  recommended_action: string;
  reasons: { code: string; points: number }[];
  linked_signups: { signup_id: string; matched_on: string[] }[];
  device_id: string;
  signals: { device: Record<string, unknown>; behaviour: Record<string, unknown> };
};

describe.each(ENGINES)('browser SDK end to end ($name)', (engine) => {
  if (!engine.available || !existsSync(sdkBundle)) return void it.skip(`${engine.name} is not installed`);
  let h: Harness;
  let browser: Browser;
  let api: string;
  let site: Server;
  let siteUrl: string;

  beforeAll(async () => {
    h = await createHarness({ realClock: true });
    api = await h.app.listen({ host: '127.0.0.1', port: 0 });
    const bundle = readFileSync(sdkBundle, 'utf8');
    const secretKey = h.org.test.secretKey;
    const publishableKey = h.org.test.publishableKey;

    // The customer's app: a signup page and a backend route, exactly as in the quickstart.
    site = createServer(async (req, res) => {
      if (req.url === '/trialguard.js') {
        res.writeHead(200, { 'content-type': 'text/javascript' }).end(bundle);
      } else if (req.url === '/' || req.url?.startsWith('/?')) {
        res.writeHead(200, { 'content-type': 'text/html' }).end(signupPage(publishableKey, api));
      } else if (req.url === '/api/signup' && req.method === 'POST') {
        // Like express.json(): a body without a JSON content type is not parsed.
        if (!req.headers['content-type']?.startsWith('application/json')) return void res.writeHead(415).end();
        const body = JSON.parse(await readBody(req)) as { email: string; tg_token: string | null };
        const cookie = /(?:^|;\s*)tg_did=([^;]+)/.exec(req.headers.cookie ?? '')?.[1];
        const r = await fetch(`${api}/v1/signups/evaluate`, {
          method: 'POST',
          headers: { authorization: `Bearer ${secretKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            email: body.email,
            ip: req.socket.remoteAddress,
            user_agent: req.headers['user-agent'],
            client_token: body.tg_token ?? undefined,
            device_id_cookie: cookie,
          }),
        });
        const result = (await r.json()) as EvaluateResult;
        res
          .writeHead(r.status, {
            'content-type': 'application/json',
            // tg.setDeviceCookie(res, result.deviceId) — no `Secure` here only because the test is plain http.
            'set-cookie': `tg_did=${result.device_id}; Max-Age=34560000; Path=/; HttpOnly; SameSite=Lax`,
          })
          .end(JSON.stringify(result));
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((resolve) => site.listen(0, 'localhost', resolve));
    siteUrl = `http://localhost:${(site.address() as AddressInfo).port}`;
    browser = await engine.launch();
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await new Promise((r) => site?.close(r));
    await h?.close();
  });

  /** One visit: load the page, behave like a person, submit, return what the backend got. */
  async function signUp(context: Awaited<ReturnType<Browser['newContext']>>, email: string): Promise<EvaluateResult> {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(siteUrl);
    await page.click('#email');
    await page.keyboard.type(email, { delay: 40 });
    await page.waitForTimeout(3200); // human-speed form fill (BEHAVIOUR_FAST_SUBMIT is < 3 s)
    const [response] = await Promise.all([page.waitForResponse('**/api/signup'), page.click('#submit')]);
    const result = (await response.json()) as EvaluateResult;
    expect(errors).toEqual([]); // the SDK never throws into the host page
    await page.close();
    return result;
  }

  it('first visit: the SDK ran, fingerprinted the device, saw the interaction — and spotted the automation', async () => {
    const context = await browser.newContext();
    const first = await signUp(context, 'real.browser@gmail.com');
    expect(first.signals.device).toMatchObject({ sdk_present: true, device_id_source: 'sdk' });
    expect(first.signals.device.fingerprint_hash).toMatch(/^[0-9a-f]{16}$/);
    // Page reached over IPv6 (localhost → ::1), API over IPv4 (127.0.0.1): not comparable, so no
    // mismatch — the dual-stack case that would otherwise flag honest users.
    expect(first.reasons.map((r) => r.code)).not.toContain('BEHAVIOUR_TOKEN_IP_MISMATCH');
    const codes = first.reasons.map((r) => r.code);
    expect(codes).not.toContain('DEVICE_SDK_ABSENT');
    expect(codes).not.toContain('BEHAVIOUR_NO_INTERACTION');
    expect(codes).not.toContain('BEHAVIOUR_FAST_SUBMIT');
    expect(codes).not.toContain('BEHAVIOUR_TOKEN_INVALID');
    // A Playwright-driven headless browser *is* automation: navigator.webdriver / HeadlessChrome.
    expect(codes).toContain('DEVICE_HEADLESS');

    // Second visit, same browser profile, new email: the HttpOnly cookie the customer backend set
    // comes back, agrees with the SDK's own copy, and the device links to the first signup.
    const second = await signUp(context, 'someone.else@gmail.com');
    expect(second.device_id).toBe(first.device_id);
    expect(second.signals.device.device_id_source).toBe('both');
    // If `fingerprint` is missing, compare the hashes: a component that timed out on one visit
    // (a slow cold start) drops out of the composite and changes it.
    const hashes = `fingerprint_hash: ${first.signals.device.fingerprint_hash} then ${second.signals.device.fingerprint_hash}`;
    expect(second.linked_signups, hashes).toEqual([
      expect.objectContaining({ signup_id: first.signup_id, matched_on: expect.arrayContaining(['device_id', 'fingerprint']) }),
    ]);
    expect(second.reasons.map((r) => r.code)).toContain('LINK_DEVICE_ID_EXPIRED_TRIAL');
    await context.close();
  }, 60_000);

  it('the server-set cookie survives a wipe of script storage (the Safari 7-day case)', async () => {
    const context = await browser.newContext();
    const first = await signUp(context, 'safari.like@gmail.com');
    // What Safari's ITP does after 7 days: script-written storage gone, the HttpOnly cookie stays.
    await context.addInitScript(
      "try { localStorage.clear(); document.cookie = 'tg_did_js=; Max-Age=0; Path=/'; } catch (e) {}",
    );
    const again = await signUp(context, 'safari.like.again@gmail.com');
    expect(again.device_id).toBe(first.device_id);
    expect(again.signals.device.device_id_source).toBe('conflict'); // SDK minted a new id; the cookie won
    expect(again.reasons.map((r) => r.code)).toEqual(expect.arrayContaining(['DEVICE_ID_CONFLICT', 'LINK_DEVICE_ID_EXPIRED_TRIAL']));
    await context.close();
  }, 60_000);

  it('with the API unreachable the form still submits (fail-open) and the SDK stays silent', async () => {
    const context = await browser.newContext();
    await context.route(`${api}/**`, (route) => route.abort());
    const result = await signUp(context, 'offline.sdk@gmail.com');
    expect(result.signals.device.sdk_present).toBe(false);
    expect(result.reasons.map((r) => r.code)).toContain('DEVICE_SDK_ABSENT');
    await context.close();
  }, 60_000);

  it('with the SDK script blocked (ad blocker) the form still submits, with no token', async () => {
    const context = await browser.newContext();
    await context.route('**/trialguard.js', (route) => route.abort());
    const result = await signUp(context, 'adblock.user@gmail.com');
    expect(result.signals.device.sdk_present).toBe(false);
    expect(result.reasons.map((r) => r.code)).toContain('DEVICE_SDK_ABSENT');
    await context.close();
  }, 60_000);
});

function signupPage(publishableKey: string, apiBase: string): string {
  // Step 1's CDN snippet, served from the test site and pointed at the test API.
  let head = block('html', 'tgq.push');
  head = fill(head, 'https://js.trialguard.dev/v1/trialguard.js', '/trialguard.js');
  head = fill(head, "{ publishableKey: 'tg_pk_test_…' }", `{ publishableKey: ${JSON.stringify(publishableKey)}, apiBase: ${JSON.stringify(apiBase)} }`);
  // Step 1's submit handler, verbatim. It expects the reader's `form`, `email` and `password`.
  const submit = block('js', 'TrialGuard.getToken()');
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Acme — start your trial</title>
${head}</head>
<body>
  <form id="signup">
    <input id="email" type="email" autocomplete="off">
    <button id="submit" type="submit">Start free trial</button>
  </form>
  <script>
    const form = document.getElementById('signup');
    let email = '';
    const password = 'hunter2';
    form.addEventListener('input', () => { email = document.getElementById('email').value; });
${submit}  </script>
</body></html>`;
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}
