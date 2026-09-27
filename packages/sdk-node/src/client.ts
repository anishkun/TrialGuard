import { randomUUID } from 'node:crypto';
import { camelize, snakify } from './case.js';
import { getDeviceCookie, setDeviceCookie, type DeviceCookieOptions } from './cookies.js';
import {
  TrialGuardError,
  type EvaluateInput,
  type EvaluateResult,
  type FeedbackInput,
  type Settings,
  type SettingsUpdate,
  type SignupRecord,
  type TrialGuardOptions,
} from './types.js';

export const SDK_VERSION = '0.1.0';
const DEFAULT_API_BASE = 'https://api.trialguard.dev';
const SECRET_KEY = /^tg_sk_(live|test)_[A-Za-z0-9]{32}$/;
/** A retry is only attempted if at least this much of the time budget is left. */
const MIN_RETRY_BUDGET_MS = 150;

/**
 * TrialGuard server SDK (docs/quickstart.md Step 2).
 *
 *   const tg = new TrialGuard({ secretKey: process.env.TRIALGUARD_SECRET_KEY });
 *   const result = await tg.signups.evaluate({ email, ip, userAgent, clientToken, deviceIdCookie });
 *   tg.setDeviceCookie(res, result.deviceId);
 *
 * `signups.evaluate` **never throws**: if TrialGuard is unreachable, slow, or rejects the call,
 * it resolves `{ action: 'allow', score: null, failedOpen: true, error }` within `timeoutMs`
 * (NFR-2.2) — your signups never depend on our uptime. Every other method throws
 * {@link TrialGuardError}, because feedback, deletion and settings calls are not on your
 * signup path and silently losing them would be worse.
 */
export class TrialGuard {
  readonly signups: Signups;
  readonly settings: SettingsApi;
  private readonly base: string;
  private readonly timeoutMs: number;
  private readonly fetchFn: typeof fetch;

  constructor(private readonly options: TrialGuardOptions) {
    if (!options?.secretKey || !SECRET_KEY.test(options.secretKey)) {
      throw new TypeError(
        options?.secretKey?.startsWith('tg_pk_')
          ? 'TrialGuard: that is a publishable key (tg_pk_…). The server SDK needs a secret key (tg_sk_…).'
          : 'TrialGuard: secretKey must look like tg_sk_live_… or tg_sk_test_…',
      );
    }
    this.base = (options.apiBase ?? DEFAULT_API_BASE).replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 1000;
    this.fetchFn = options.fetch ?? globalThis.fetch;
    this.signups = new Signups(this);
    this.settings = new SettingsApi(this);
  }

  /** Set the `tg_did` HttpOnly cookie on your response (Express, Fastify, Node, Fetch, Next.js). */
  setDeviceCookie(res: unknown, deviceId: string | null | undefined, opts?: DeviceCookieOptions): void {
    setDeviceCookie(res, deviceId, opts);
  }

  /** Read the `tg_did` cookie from your request. */
  getDeviceCookie(req: unknown): string | undefined {
    return getDeviceCookie(req);
  }

  /** @internal */
  async request<T>(method: string, path: string, body?: unknown, opts: { idempotencyKey?: string; timeoutMs?: number } = {}): Promise<T> {
    const deadline = Date.now() + (opts.timeoutMs ?? this.timeoutMs);
    let lastError: TrialGuardError | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      const remaining = deadline - Date.now();
      if (attempt > 0 && remaining < MIN_RETRY_BUDGET_MS) break;
      try {
        return await this.once<T>(method, path, body, remaining, opts.idempotencyKey);
      } catch (err) {
        lastError = err instanceof TrialGuardError ? err : new TrialGuardError(String(err), null, 'network_error');
        // Only retry what can succeed on retry, and only safely: GETs, or writes with an idempotency key.
        const safe = method === 'GET' || method === 'DELETE' || opts.idempotencyKey !== undefined;
        if (!lastError.retryable || !safe) break;
      }
    }
    throw lastError!;
  }

  private async once<T>(method: string, path: string, body: unknown, timeoutMs: number, idempotencyKey?: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
    let res: Response;
    try {
      res = await this.fetchFn(`${this.base}/v1${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.options.secretKey}`,
          'user-agent': `trialguard-node/${SDK_VERSION}`,
          ...(body !== undefined && { 'content-type': 'application/json' }),
          ...(idempotencyKey && { 'idempotency-key': idempotencyKey }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (err) {
      const aborted = controller.signal.aborted;
      throw new TrialGuardError(
        aborted ? `TrialGuard did not answer within ${timeoutMs} ms` : `Could not reach TrialGuard: ${(err as Error).message}`,
        null,
        aborted ? 'timeout' : 'network_error',
      );
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    const json = text ? safeJson(text) : undefined;
    if (!res.ok) {
      const e = (json as { error?: { code?: string; message?: string; request_id?: string; param?: string } } | undefined)?.error;
      throw new TrialGuardError(e?.message ?? `HTTP ${res.status}`, res.status, e?.code ?? 'http_error', e?.request_id, e?.param);
    }
    return json as T;
  }

  /** @internal */
  reportFailOpen(error: TrialGuardError): void {
    try {
      this.options.onError?.(error);
    } catch {
      // A logging hook must not break the signup.
    }
  }
}

class Signups {
  constructor(private readonly tg: TrialGuard) {}

  /** Score a signup. Never throws; see {@link TrialGuard}. */
  async evaluate(input: EvaluateInput): Promise<EvaluateResult> {
    const cookie = input?.deviceIdCookie ?? null;
    try {
      const { idempotencyKey, ...fields } = input;
      const body = snakify<Record<string, unknown>>(dropEmpty(fields));
      if (input.metadata) body.metadata = input.metadata;
      const raw = await this.tg.request<Record<string, unknown>>('POST', '/signups/evaluate', body, {
        idempotencyKey: idempotencyKey ?? randomUUID(),
      });
      return { ...camelize<Omit<EvaluateResult, 'failedOpen'>>(raw), failedOpen: false };
    } catch (err) {
      const error = err instanceof TrialGuardError ? err : new TrialGuardError(String(err), null, 'sdk_error');
      this.tg.reportFailOpen(error);
      return {
        signupId: null,
        score: null,
        action: 'allow',
        recommendedAction: 'allow',
        shadowMode: false,
        reasons: [],
        linkedSignups: [],
        // Keep the durable cookie alive even when we could not score.
        deviceId: cookie && /^[0-9a-f-]{36}$/i.test(cookie) ? cookie : null,
        failedOpen: true,
        error,
      };
    }
  }

  async get(signupId: string): Promise<SignupRecord> {
    return camelize(await this.tg.request('GET', `/signups/${encodeURIComponent(signupId)}`));
  }

  /** Report the real outcome — this is what makes the scores get better for you (quickstart Step 3). */
  async feedback(signupId: string, input: FeedbackInput): Promise<SignupRecord> {
    return camelize(await this.tg.request('POST', `/signups/${encodeURIComponent(signupId)}/feedback`, { ...input, source: 'api' }));
  }

  /** Delete a signup and every signal stored for it (data-subject request). */
  async delete(signupId: string): Promise<void> {
    await this.tg.request('DELETE', `/signups/${encodeURIComponent(signupId)}`);
  }

  /** Delete every signup for an email address (matched on the normalised address). */
  async deleteByEmail(email: string): Promise<{ deletedCount: number; deletedSignupIds: string[] }> {
    return camelize(await this.tg.request('POST', '/signups/delete-by-email', { email }));
  }
}

class SettingsApi {
  constructor(private readonly tg: TrialGuard) {}

  async get(): Promise<Settings> {
    return camelize(await this.tg.request('GET', '/settings'));
  }

  async update(patch: SettingsUpdate): Promise<Settings> {
    return camelize(await this.tg.request('PATCH', '/settings', snakify(patch)));
  }
}

function dropEmpty(o: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
