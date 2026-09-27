// @vitest-environment happy-dom
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FingerprintJS from '@fingerprintjs/fingerprintjs';
import { load as loadBotd } from '@fingerprintjs/botd';
import { FINGERPRINT_V1_COMPONENTS } from '@trialguard/enrichment';
import { TrialGuardClient } from '../src/index.ts';
import { SENT_COMPONENTS } from '../src/collect.ts';

vi.mock('@fingerprintjs/fingerprintjs', () => ({
  default: {
    load: vi.fn(async () => ({
      get: async () => ({
        components: {
          canvas: { value: { geometry: 'g', text: 't' }, duration: 3 },
          webGlBasics: { value: { renderer: 'ANGLE (Apple, M2)' }, duration: 1 },
          audio: { value: 124.04, duration: 2 },
          timezone: { value: 'Europe/Berlin', duration: 0 },
          platform: { value: 'MacIntel', duration: 0 },
          fonts: { error: new Error('blocked'), duration: 1 },
          screenResolution: { value: [1512, 982], duration: 0 },
        },
      }),
    })),
  },
}));
vi.mock('@fingerprintjs/botd', () => ({ load: vi.fn(async () => ({ detect: () => ({ bot: false }) })) }));

const PK = `tg_pk_test_${'a'.repeat(32)}`;
const API = 'https://api.test';

interface Call {
  url: string;
  body: Record<string, unknown>;
  init: RequestInit;
}
let calls: Call[];
let respond: (url: string) => Promise<Response>;
let clock: number;

function tokenResponse(n = 1, ttlMs = 15 * 60_000) {
  return new Response(JSON.stringify({ client_token: `tgct_v1.token${n}.sig`, expires_at: new Date(clock + ttlMs).toISOString() }));
}

beforeEach(() => {
  clock = Date.parse('2026-09-23T10:00:00Z');
  calls = [];
  respond = async () => tokenResponse();
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init, body: init.body ? JSON.parse(String(init.body)) : {} });
      return respond(url);
    }),
  );
  const store = new Map<string, string>();
  const mockStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, String(v)),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
  try {
    Object.defineProperty(window, 'localStorage', { value: mockStorage, configurable: true, writable: true });
  } catch {
    (window as any).localStorage = mockStorage;
  }
  window.localStorage.clear();
  document.cookie = 'tg_did_js=; Max-Age=0; Path=/';
});
let clients: TrialGuardClient[] = [];
afterEach(() => {
  for (const c of clients) c.destroy();
  clients = [];
  vi.unstubAllGlobals();
});

const client = () => {
  const c = new TrialGuardClient(() => clock);
  clients.push(c);
  return c;
};
const tokenCalls = () => calls.filter((c) => c.url.endsWith('/v1/client-tokens'));
const beaconCalls = () => calls.filter((c) => c.url.endsWith('/v1/client-tokens/interaction'));

describe('init and getToken', () => {
  it('fetches a token with device signals and returns it', async () => {
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API });
    expect(await tg.getToken()).toBe('tgct_v1.token1.sig');
    const [call] = tokenCalls();
    expect(call!.url).toBe(`${API}/v1/client-tokens`);
    expect((call!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${PK}`);
    expect(call!.init.credentials).toBe('omit');
    expect(call!.body).toMatchObject({ sdk_version: '0.1.0', storage_available: true, automation_markers: { bot_detected: false } });
    expect(call!.body.device_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('resolves immediately on later calls and does not refetch a fresh token', async () => {
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API });
    await tg.getToken();
    await tg.getToken();
    expect(tokenCalls()).toHaveLength(1);
  });

  it('refreshes a token close to expiry (page left open)', async () => {
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API });
    await tg.getToken();
    clock += 14.5 * 60_000;
    respond = async () => tokenResponse(2);
    expect(await tg.getToken()).toBe('tgct_v1.token2.sig');
  });

  it('rejects a secret key or garbage in init, and never starts', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const tg = client();
    tg.init({ publishableKey: `tg_sk_live_${'a'.repeat(32)}`, apiBase: API });
    expect(await tg.getToken()).toBeNull();
    expect(calls).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
  });

  it('getToken before init resolves null', async () => {
    expect(await client().getToken()).toBeNull();
  });
});

describe('never throws, never hangs (quickstart promise)', () => {
  it('network error → null', async () => {
    respond = async () => {
      throw new TypeError('Failed to fetch');
    };
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API });
    expect(await tg.getToken()).toBeNull();
  });

  it('429 rate limit → null, silently', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    respond = async () => new Response('{}', { status: 429 });
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API });
    expect(await tg.getToken()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('a hanging API → null after tokenTimeoutMs', async () => {
    respond = () => new Promise(() => {});
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API, tokenTimeoutMs: 50 });
    const t0 = performance.now();
    expect(await tg.getToken()).toBeNull();
    expect(performance.now() - t0).toBeLessThan(500);
  });

  it('retries after a failure once the back-off has passed', async () => {
    respond = async () => new Response('{}', { status: 503 });
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API });
    expect(await tg.getToken()).toBeNull();
    expect(await tg.getToken()).toBeNull(); // within back-off: no new request
    expect(tokenCalls()).toHaveLength(1);
    clock += 6000;
    respond = async () => tokenResponse(3);
    expect(await tg.getToken()).toBe('tgct_v1.token3.sig');
  });
});

describe('consent-gated mode (§8.7)', () => {
  it('autoInit: false touches no storage and makes no request until init()', async () => {
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API, autoInit: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(calls).toHaveLength(0);
    expect(window.localStorage.getItem('tg_did')).toBeNull();
    expect(document.cookie).not.toContain('tg_did_js');
    expect(await tg.getToken()).toBeNull();

    tg.init(); // consent granted
    expect(await tg.getToken()).toBe('tgct_v1.token1.sig');
  });
});

describe('device id persistence (§8.9)', () => {
  it('writes the id to localStorage and a first-party cookie, and reuses it next visit', async () => {
    const a = client();
    a.init({ publishableKey: PK, apiBase: API });
    await a.getToken();
    const id = tokenCalls()[0]!.body.device_id as string;
    expect(window.localStorage.getItem('tg_did')).toBe(id);
    expect(document.cookie).toContain(`tg_did_js=${id}`);

    const b = client();
    b.init({ publishableKey: PK, apiBase: API });
    await b.getToken();
    expect(tokenCalls()[1]!.body.device_id).toBe(id);
  });

  it('recovers the id from the cookie when localStorage was cleared', async () => {
    const a = client();
    a.init({ publishableKey: PK, apiBase: API });
    await a.getToken();
    const id = tokenCalls()[0]!.body.device_id;
    window.localStorage.clear();
    const b = client();
    b.init({ publishableKey: PK, apiBase: API });
    await b.getToken();
    expect(tokenCalls()[1]!.body.device_id).toBe(id);
  });
});

describe('interaction beacon', () => {
  it('sends one keepalive beacon on the first interaction', async () => {
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API });
    await tg.getToken();
    document.dispatchEvent(new Event('keydown'));
    document.dispatchEvent(new Event('pointerdown'));
    await new Promise((r) => setTimeout(r, 0));
    expect(beaconCalls()).toHaveLength(1);
    expect(beaconCalls()[0]!.body).toEqual({ client_token: 'tgct_v1.token1.sig' });
    expect(beaconCalls()[0]!.init.keepalive).toBe(true);
  });

  it('an interaction before the token arrives is sent once the token exists', async () => {
    let release!: () => void;
    respond = () => new Promise((r) => (release = () => r(tokenResponse())));
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API });
    await new Promise((r) => setTimeout(r, 0));
    document.dispatchEvent(new Event('pointerdown'));
    expect(beaconCalls()).toHaveLength(0);
    release();
    await tg.getToken();
    expect(beaconCalls()).toHaveLength(1);
  });
});

describe('data minimisation and third parties', () => {
  it('sends only the components the server composite uses (errors and volatile ones dropped)', async () => {
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API });
    await tg.getToken();
    const sent = Object.keys(tokenCalls()[0]!.body.fingerprint_components as object).sort();
    expect(sent).toEqual(['audio', 'canvas', 'platform', 'timezone', 'webGlBasics']);
  });

  it('the SDK component list matches the server fp1 composite exactly', () => {
    expect([...SENT_COMPONENTS].sort()).toEqual([...FINGERPRINT_V1_COMPONENTS].sort());
  });

  it('disables the libraries’ default third-party monitoring request', async () => {
    const tg = client();
    tg.init({ publishableKey: PK, apiBase: API });
    await tg.getToken();
    expect(FingerprintJS.load).toHaveBeenCalledWith({ monitoring: false });
    expect(loadBotd).toHaveBeenCalledWith({ monitoring: false });
    expect(calls.every((c) => c.url.startsWith(API))).toBe(true);
  });
});

describe('CDN build: async snippet queue', () => {
  it('drains commands queued before load and runs later pushes immediately', async () => {
    vi.resetModules();
    const received: (string | null)[] = [];
    const w = window as unknown as { tgq: unknown[]; TrialGuard?: unknown };
    w.tgq = [['init', { publishableKey: PK, apiBase: API }], ['getToken', (t: string | null) => received.push(t)]];
    delete w.TrialGuard;
    await import('../src/cdn.ts');
    await vi.waitFor(() => expect(received).toEqual(['tgct_v1.token1.sig']));
    (w.tgq as unknown as { push: (c: unknown) => void }).push(['getToken', (t: string | null) => received.push(t)]);
    (w.tgq as unknown as { push: (c: unknown) => void }).push(['nonsense']);
    (w.tgq as unknown as { push: (c: unknown) => void }).push('not even an array');
    await vi.waitFor(() => expect(received).toHaveLength(2));
    expect(w.TrialGuard).toBeDefined();
  });
});

describe('bundle', () => {
  const file = fileURLToPath(new globalThis.URL('../dist/trialguard.js', import.meta.url));
  it.runIf(existsSync(file))('CDN bundle stays under the 50 KB gzipped budget (NFR-1.3)', () => {
    const gz = gzipSync(readFileSync(file)).length;
    expect(gz).toBeLessThan(50 * 1024);
  });
});
