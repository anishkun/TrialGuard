import { collect, preload } from './collect.js';
import { resolveDeviceId } from './device-id.js';

export const SDK_VERSION = '0.1.0';
const DEFAULT_API_BASE = 'https://api.trialguard.dev';
const PUBLISHABLE_KEY = /^tg_pk_(live|test)_[A-Za-z0-9]{32}$/;
/** Refresh a token this close to expiry rather than hand out one that dies in flight. */
const REFRESH_MARGIN_MS = 60_000;
const RETRY_AFTER_FAILURE_MS = 5_000;

export interface InitOptions {
  /** `tg_pk_live_…` or `tg_pk_test_…`. Safe to expose in the browser. */
  publishableKey: string;
  /**
   * `false` = configure only; collect nothing, touch no storage and make no request until
   * `TrialGuard.init()` is called again (e.g. when your consent platform grants consent, §8.7).
   */
  autoInit?: boolean;
  /** How long `getToken()` waits for a token still being prepared. Default 1500 ms. */
  tokenTimeoutMs?: number;
  /** Override the API origin (self-hosting, staging). */
  apiBase?: string;
  /** Log problems to the console. Off by default: the SDK is silent in production. */
  debug?: boolean;
}

interface Token {
  value: string;
  expiresAt: number;
}

/**
 * The browser SDK (docs/quickstart.md Step 1). Contract with the host page:
 * nothing here throws, nothing blocks rendering or the form, and `getToken()` always resolves —
 * to `null` if anything went wrong. The backend still scores the signup without a token.
 */
export class TrialGuardClient {
  private opts: Required<Omit<InitOptions, 'autoInit'>> | null = null;
  private started = false;
  private token: Token | null = null;
  private inflight: Promise<Token | null> | null = null;
  private lastFailureAt = 0;
  private interacted = false;
  private beaconSentFor: string | null = null;
  private removeListeners: (() => void) | null = null;

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** Configure and (unless `autoInit: false`) start. Calling `init()` with no options starts a configured SDK. */
  init(options?: InitOptions): void {
    try {
      if (options) {
        if (!options.publishableKey || !PUBLISHABLE_KEY.test(options.publishableKey)) {
          this.warn('init: publishableKey must look like tg_pk_live_… or tg_pk_test_… (never use a secret key in the browser)');
          return;
        }
        this.opts = {
          publishableKey: options.publishableKey,
          tokenTimeoutMs: options.tokenTimeoutMs ?? 1500,
          apiBase: (options.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, ''),
          debug: options.debug ?? false,
        };
        if (options.autoInit === false) return;
      }
      if (!this.opts) {
        this.warn('init: call TrialGuard.init({ publishableKey }) first');
        return;
      }
      this.start();
    } catch (err) {
      this.warn('init failed', err);
    }
  }

  /**
   * The token to send to your backend with the signup form. Resolves immediately when ready,
   * waits at most `tokenTimeoutMs` while one is being prepared, and resolves `null` — never
   * rejects — if the SDK is not started, blocked, offline or rate-limited.
   */
  async getToken(): Promise<string | null> {
    try {
      if (!this.started || !this.opts) return null;
      const fresh = this.token && this.token.expiresAt - this.now() > REFRESH_MARGIN_MS ? this.token : null;
      if (fresh) return fresh.value;
      if (!this.inflight && this.now() - this.lastFailureAt > RETRY_AFTER_FAILURE_MS) this.refresh();
      if (!this.inflight) return null;
      const token = await withTimeout(this.inflight, this.opts.tokenTimeoutMs);
      return token?.value ?? null;
    } catch (err) {
      this.warn('getToken failed', err);
      return null;
    }
  }

  /** Stop listening and forget the token (single-page apps unmounting the signup view, tests). */
  destroy(): void {
    this.removeListeners?.();
    this.removeListeners = null;
    this.started = false;
    this.token = null;
    this.inflight = null;
  }

  private start(): void {
    if (this.started) return;
    this.started = true;
    preload();
    this.listenForInteraction();
    this.refresh();
  }

  private refresh(): void {
    const p = this.fetchToken();
    this.inflight = p;
    void p.then(() => {
      if (this.inflight === p) this.inflight = null;
    });
  }

  private async fetchToken(): Promise<Token | null> {
    const opts = this.opts!;
    try {
      const device = resolveDeviceId();
      const signals = await collect();
      const res = await fetch(`${opts.apiBase}/v1/client-tokens`, {
        method: 'POST',
        headers: { authorization: `Bearer ${opts.publishableKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          sdk_version: SDK_VERSION,
          device_id: device.id,
          fingerprint_components: signals.fingerprintComponents,
          automation_markers: signals.automationMarkers,
          page_loaded_at: new Date(performance.timeOrigin || this.now()).toISOString(),
          storage_available: device.storageAvailable,
        }),
        signal: timeoutSignal(5000),
        credentials: 'omit',
      });
      if (!res.ok) throw new Error(`client-tokens: HTTP ${res.status}`); // 429 included: stay silent
      const body = (await res.json()) as { client_token?: string; expires_at?: string };
      if (!body.client_token || !body.expires_at) throw new Error('client-tokens: malformed response');
      const token = { value: body.client_token, expiresAt: Date.parse(body.expires_at) };
      this.token = token;
      if (this.interacted) this.sendBeacon(token.value);
      return token;
    } catch (err) {
      this.lastFailureAt = this.now();
      this.warn('could not obtain a client token; the signup will be scored without device signals', err);
      return null;
    }
  }

  /** First pointer / keyboard / touch event → BEHAVIOUR_NO_INTERACTION stays off (§8.2). */
  private listenForInteraction(): void {
    const remove = () => {
      for (const type of EVENTS) document.removeEventListener(type, onFirst, true);
    };
    const onFirst = () => {
      this.interacted = true;
      remove();
      if (this.token) this.sendBeacon(this.token.value);
    };
    for (const type of EVENTS) document.addEventListener(type, onFirst, { capture: true, passive: true });
    this.removeListeners = remove;
  }

  private sendBeacon(token: string): void {
    if (this.beaconSentFor === token || !this.opts) return;
    this.beaconSentFor = token;
    try {
      // `keepalive` survives a navigation triggered by the same click; sendBeacon cannot carry
      // the Authorization header.
      void fetch(`${this.opts.apiBase}/v1/client-tokens/interaction`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.opts.publishableKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ client_token: token }),
        keepalive: true,
        credentials: 'omit',
      }).catch(() => {});
    } catch {
      // Ignore.
    }
  }

  private warn(message: string, err?: unknown): void {
    if (this.opts?.debug || (!this.opts && typeof console !== 'undefined')) {
      console.warn(`[TrialGuard] ${message}`, err ?? '');
    }
  }
}

const EVENTS = ['pointerdown', 'keydown', 'touchstart'] as const;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(null), ms);
    p.then(
      (v) => (clearTimeout(t), resolve(v)),
      () => (clearTimeout(t), resolve(null)),
    );
  });
}

function timeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortController === 'undefined') return undefined;
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}
