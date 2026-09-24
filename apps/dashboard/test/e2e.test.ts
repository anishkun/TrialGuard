/**
 * The dashboard end to end, in a real browser, against the real API (docs/10 screens + onboarding).
 * API and dashboard run in this process and share one in-process Postgres (PGlite), injected via
 * globalThis (lib/server.ts). Needs `next build` first and an installed Chrome/Edge; skipped otherwise.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright-core';
import { Tenancy } from '@trialguard/core';
import { LocalKeyProvider } from '@trialguard/crypto';
import { createPgliteDb } from '@trialguard/db/pglite';
import { DATASETS, loadReferenceData } from '@trialguard/enrichment';
import { buildApp } from '../../api/src/app.ts';
import { MemoryKv } from '@trialguard/core';
import { sdkSignals } from '../../api/test/harness.ts';

const dashboardDir = fileURLToPath(new URL('..', import.meta.url));
const built = existsSync(join(dashboardDir, '.next', 'BUILD_ID'));
const channel = (['C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome'].some(existsSync) && 'chrome') ||
  (['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', '/usr/bin/microsoft-edge'].some(existsSync) && 'msedge') ||
  null;
const shots = process.env.TG_SCREENSHOTS;

describe.runIf(built && channel)('dashboard end to end', () => {
  let api: string;
  let site: string;
  let server: Server;
  let browser: Browser;
  let page: Page;
  let closeAll: () => Promise<void>;
  let testSecret = '';
  let testPublishable = '';
  let realToken = '';
  const signupIds: Record<string, string> = {};

  const shot = async (name: string) => {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };

  async function evaluate(key: string, body: Record<string, unknown>) {
    const res = await fetch(`${api}/v1/signups/evaluate`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as { signup_id: string; score: number; device_id: string } };
  }

  beforeAll(async () => {
    const { db, close } = await createPgliteDb(undefined, 'tg_control');
    const kms = new LocalKeyProvider(randomBytes(32));
    const g = globalThis as Record<string, unknown>;
    g.__trialguardDb = db;
    g.__trialguardKms = kms;

    const dir = await mkdtemp(join(tmpdir(), 'tg-e2e-'));
    await writeFile(join(dir, DATASETS.disposable.file), 'tempmail.io\n');
    const reference = await loadReferenceData(dir);
    const app = await buildApp({
      db,
      kv: new MemoryKv(),
      tenancy: new Tenancy(db, kms, 0),
      reference: () => reference,
      ipIntel: () => reference.ip,
      mx: { hasMx: async () => true },
      domainAge: { cachedAgeDays: async () => undefined },
    });
    api = await app.listen({ host: '127.0.0.1', port: 0 });

    const next = (await import('next')).default;
    const httpServer = createServer();
    await new Promise<void>((r) => httpServer.listen(0, '127.0.0.1', r));
    const port = (httpServer.address() as AddressInfo).port;
    site = `http://127.0.0.1:${port}`;
    process.env.BETTER_AUTH_URL = site;
    process.env.BETTER_AUTH_SECRET = randomBytes(32).toString('hex');
    process.env.TG_PUBLIC_API_BASE = api;
    const nextApp = next({ dev: false, dir: dashboardDir, hostname: '127.0.0.1', port });
    await nextApp.prepare();
    const handle = nextApp.getRequestHandler();
    httpServer.on('request', (req, res) => void handle(req, res));
    server = httpServer;

    browser = await chromium.launch({ channel: channel as 'chrome' | 'msedge', headless: true });
    page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
    closeAll = async () => {
      await browser.close();
      await new Promise((r) => server.close(r));
      await app.close();
      await close();
    };
  }, 120_000);

  afterAll(async () => closeAll?.());

  it('sign up, create an organisation and see the keys exactly once', async () => {
    await page.goto(`${site}/`);
    await page.waitForURL('**/login');
    await page.getByRole('link', { name: 'Create an account' }).click();
    await page.getByLabel('Your name').fill('Ann Owner');
    await page.getByLabel('Work email').fill('ann@acme.test');
    await page.getByLabel('Password').fill('correct horse battery');
    await page.getByRole('button', { name: 'Create account' }).click();
    await page.waitForURL('**/onboarding');
    await shot('01-onboarding');

    await page.getByLabel('Organisation name').fill('Acme Analytics');
    await page.getByRole('button', { name: 'Create organisation' }).click();
    await page.getByText('Copy your secret keys now').waitFor();
    const keys = await page.getByTestId('key-value').allTextContents();
    testSecret = keys.find((k) => k.startsWith('tg_sk_test_'))!;
    testPublishable = keys.find((k) => k.startsWith('tg_pk_test_'))!;
    expect(testSecret).toMatch(/^tg_sk_test_[A-Za-z0-9]{32}$/);
    expect(keys.some((k) => k.startsWith('tg_sk_live_'))).toBe(true);
    expect(await page.locator('pre').first().textContent()).toContain('tg_pk_test_');
    await shot('02-keys-once');

    await page.getByRole('link', { name: 'Go to the dashboard' }).click();
    await page.waitForURL(`${site}/`);
    await page.getByText('No signups scored yet').waitFor();
  });

  it('the onboarding checklist ticks itself off as the browser script checks in', async () => {
    const checklist = page.getByRole('region', { name: 'Get your first signup scored' });
    const sdkStep = checklist.locator('li', { hasText: 'Add the script to your signup page' });
    expect(await sdkStep.getAttribute('data-done')).toBe('false');
    expect(await sdkStep.textContent()).toContain(testPublishable);
    await shot('02b-checklist');

    // What the browser SDK does on the signup page.
    const res = await fetch(`${api}/v1/client-tokens`, {
      method: 'POST',
      headers: { authorization: `Bearer ${testPublishable}`, 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 Chrome/128.0' },
      body: JSON.stringify(sdkSignals(crypto.randomUUID())),
    });
    expect(res.status).toBe(200);
    realToken = ((await res.json()) as { client_token: string }).client_token;

    // No reload: the page polls.
    await sdkStep.getByText('The browser script has checked in.').waitFor({ timeout: 15_000 });
    expect(await sdkStep.getAttribute('data-done')).toBe('true');
  });

  it('signups scored by the API appear, masked, with their reasons', async () => {
    const device = crypto.randomUUID();
    const first = await evaluate(testSecret, { email: 'alice@gmail.com', ip: '11.1.1.1', user_agent: 'UA', device_id_cookie: device, external_user_id: 'usr_42' });
    expect(first.status).toBe(200);
    signupIds.first = first.body.signup_id;
    const repeat = await evaluate(testSecret, { email: 'alice+trial2@gmail.com', ip: '11.1.1.1', user_agent: 'UA', device_id_cookie: device, metadata: { plan: 'pro-trial' } });
    signupIds.repeat = repeat.body.signup_id;
    const disposable = await evaluate(testSecret, { email: 'x9f2@tempmail.io', ip: '11.2.2.2', user_agent: 'UA', client_token: 'tgct_v1.forged.sig' });
    signupIds.disposable = disposable.body.signup_id;
    await evaluate(testSecret, { email: 'bob@acme-corp.com', ip: '11.3.3.3', user_agent: 'UA' });

    await page.goto(`${site}/`);
    await page.getByText('Shadow mode is on').waitFor();
    await page.getByText('Would restrict').waitFor();
    await shot('03-overview');

    await page.getByRole('link', { name: 'Signups', exact: true }).click();
    await page.waitForURL('**/signups');
    const table = page.locator('table');
    await table.getByText('al***@gmail.com').first().waitFor();
    expect(await table.textContent()).not.toContain('alice+trial2');
    expect(await table.textContent()).toContain('Client token is forged');
    await shot('04-signups');
  });

  it('the detail page explains the score; mark legit is one click', async () => {
    await page.goto(`${site}/signups/${signupIds.disposable}`);
    await page.getByRole('heading', { name: 'x9f2@tempmail.io' }).waitFor();
    await page.getByText('Why this score').waitFor();
    expect(await page.textContent('body')).toContain('BEHAVIOUR_TOKEN_INVALID');
    await shot('05-detail');

    await page.getByRole('button', { name: 'Mark legit' }).click();
    await page.getByRole('button', { name: 'Marked legit' }).waitFor();
    expect(await page.textContent('body')).toContain('from the dashboard');

    // A linked signup is one click away.
    await page.goto(`${site}/signups/${signupIds.repeat}`);
    await page.getByRole('link', { name: signupIds.first! }).first().click();
    await page.waitForURL(`**/signups/${signupIds.first}`);
  });

  it('scoring settings preview the effect live, then save', async () => {
    await page.goto(`${site}/settings`);
    const preview = page.locator('[aria-live="polite"]');
    const before = await preview.textContent();
    await page.getByLabel('Verify from score', { exact: true }).fill('10');
    await expect.poll(() => preview.textContent()).not.toBe(before);
    await page.getByLabel('Cost of one trial').fill('35');
    await shot('06-scoring');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.getByText('Changes saved').waitFor();
    await page.goto(`${site}/`);
    await page.getByText('at $35 per trial').waitFor();
  });

  it('rolling the secret key shows the new one once and keeps the old one working for 24 hours', async () => {
    await page.goto(`${site}/settings/keys`);
    await page.getByRole('button', { name: 'Roll test secret key' }).click();
    await page.getByRole('button', { name: 'Roll key' }).click();
    await page.getByText('This is the only time the new key is shown').waitFor();
    const newKey = (await page.getByTestId('key-value').last().textContent())!;
    expect(newKey).not.toBe(testSecret);
    expect((await evaluate(newKey, { email: 'new.key@gmail.com' })).status).toBe(200);
    expect((await evaluate(testSecret, { email: 'old.key@gmail.com' })).status).toBe(200);
    await shot('07-keys');
  });

  it('deleting a person’s data removes every alias of their email', async () => {
    await page.goto(`${site}/settings/data`);
    await page.getByLabel('Email address or signup id').fill('ALICE@googlemail.com');
    await page.getByRole('button', { name: 'Delete their data' }).click();
    await page.getByText('Deleted 2 signups').waitFor();
    await page.goto(`${site}/signups/${signupIds.first}`);
    await page.getByText('Nothing here').waitFor();
  });

  it('exports the signup log as CSV on Growth, with emails masked', async () => {
    await page.goto(`${site}/signups?action=restrict`);
    const link = page.getByRole('link', { name: 'Export CSV' });
    const href = await link.getAttribute('href');
    expect(href).toBe('/signups/export?action=restrict');
    const res = await page.request.get(`${site}/signups/export`);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('text/csv');
    expect(res.headers()['content-disposition']).toMatch(/attachment; filename="trialguard-signups-test-\d{4}-\d{2}-\d{2}\.csv"/);
    const csv = await res.text();
    expect(csv.split('\r\n')[0]).toMatch(/^signup_id,created_at,external_user_id,email,score/);
    // Alice's signups were deleted two steps ago; the disposable one remains, marked legit.
    expect(csv).toContain(`${signupIds.disposable},`);
    expect(csv).toContain(',x9***@tempmail.io,');
    expect(csv).toContain('confirmed_legit');
    expect(csv).not.toContain('x9f2@tempmail.io');
    expect(csv).not.toContain('alice');
  });

  it('a forged browser token shows up under security events', async () => {
    const [head, payload, sig] = realToken.split('.');
    const tampered = `${head}.${payload}.${sig!.slice(0, -2)}${sig!.endsWith('AA') ? 'BB' : 'AA'}`;
    const r = await evaluate(testSecret, { email: 'mallet@gmail.com', ip: '11.9.9.9', user_agent: 'UA', client_token: tampered });
    expect(r.status).toBe(200);
    await page.goto(`${site}/settings/security`);
    await page.getByText('Forged browser token').first().waitFor();
    // Two: this one, and the made-up token of the disposable signup in the second step.
    expect(await page.locator('main').innerText()).toMatch(/Forged browser token\s*2 · last/);
    await shot('07b-security');
  });

  it('plan and billing shows the plan and live usage, and no checkout without Stripe configured', async () => {
    await page.goto(`${site}/settings/billing`);
    await page.getByText('Current plan').waitFor();
    const text = await page.locator('main').innerText();
    expect(text).toContain('Growth');
    expect(text).toContain('0 live evaluations this month (UTC) of 50,000 included');
    expect(text).toContain('Billing isn’t set up on this deployment');
    expect(await page.getByRole('button', { name: /Choose|Upgrade|Manage billing/ }).count()).toBe(0);
    await shot('08-billing');
  });

  it("another organisation cannot see this one's signups", async () => {
    const other = await (await browser.newContext()).newPage();
    await other.goto(`${site}/signup`);
    await other.getByLabel('Your name').fill('Mallory');
    await other.getByLabel('Work email').fill('mallory@evil.test');
    await other.getByLabel('Password').fill('another long password');
    await other.getByRole('button', { name: 'Create account' }).click();
    await other.waitForURL('**/onboarding');
    await other.getByLabel('Organisation name').fill('Evil Corp');
    await other.getByRole('button', { name: 'Create organisation' }).click();
    await other.getByText('Copy your secret keys now').waitFor();
    await other.goto(`${site}/signups/${signupIds.disposable}`);
    await other.getByText('Nothing here').waitFor();
    await other.goto(`${site}/signups`);
    expect(await other.locator('body').textContent()).not.toContain('tempmail.io');
  });
}, 180_000);
