/** Public types. Wire format is snake_case (api/openapi.yaml); the SDK speaks camelCase. */

export type Action = 'allow' | 'verify' | 'restrict';
export type SignupStatus = 'trial_active' | 'trial_expired' | 'converted_to_paid' | 'confirmed_abuse' | 'confirmed_legit';
export type FeedbackOutcome = SignupStatus | 'verification_passed' | 'verification_failed';

export interface TrialGuardOptions {
  /** `tg_sk_live_…` or `tg_sk_test_…`. Server-side only. */
  secretKey: string;
  /** Total time budget per call, including one retry. Default 1000 ms. */
  timeoutMs?: number;
  /** Override the API origin (self-hosting, staging). */
  apiBase?: string;
  /** Called when `evaluate` fails open, so the failure is visible in your logs / metrics. */
  onError?: (error: TrialGuardError) => void;
  /** Injected for tests. */
  fetch?: typeof fetch;
}

export interface EvaluateInput {
  /** Raw email as entered. TrialGuard normalises it. */
  email: string;
  /** The end user's IP (the real client IP behind your proxy, not user input). */
  ip?: string | null;
  userAgent?: string | null;
  /** From `TrialGuard.getToken()` in the browser. `null` is fine. */
  clientToken?: string | null;
  /** The `tg_did` cookie from the incoming request. `undefined` on a first visit is fine. */
  deviceIdCookie?: string | null;
  externalUserId?: string | null;
  /** E.164 if collected; stored only as a salted hash. */
  phone?: string | null;
  recoveryEmail?: string | null;
  /** Your PSP's card fingerprint (e.g. Stripe `card.fingerprint`). Never card numbers. */
  paymentFingerprint?: string | null;
  trialLengthDays?: number;
  dryRun?: boolean;
  metadata?: Record<string, string>;
  /** Defaults to a fresh UUID per call, so the SDK's own retry can never create a duplicate. */
  idempotencyKey?: string;
}

export interface Reason {
  code: string;
  points: number;
  message: string;
  details?: Record<string, unknown>;
}

export interface LinkedSignup {
  signupId: string;
  externalUserId?: string;
  createdAt: string;
  status: SignupStatus;
  matchedOn: string[];
}

export interface EvaluateResult {
  /** `null` for dry runs and when the SDK failed open. */
  signupId: string | null;
  /** 0–100, or `null` when the SDK failed open or the Free-plan quota is exceeded. */
  score: number | null;
  action: Action;
  /** True when the Free plan's monthly cap is reached: not scored or stored, `action` is `allow`. */
  quotaExceeded?: boolean;
  recommendedAction: Action;
  shadowMode: boolean;
  thresholds?: { verify: number; restrict: number };
  reasons: Reason[];
  linkedSignups: LinkedSignup[];
  /**
   * Set this as the `tg_did` cookie on your response: `tg.setDeviceCookie(res, result.deviceId)`.
   * `null` only when the SDK failed open and no cookie came in.
   */
  deviceId: string | null;
  signals?: Record<string, unknown>;
  rulesetVersion?: string;
  evaluatedAt?: string;
  /** True when TrialGuard could not be reached in time and `action` defaulted to `allow`. */
  failedOpen: boolean;
  /** Why it failed open. */
  error?: TrialGuardError;
}

export interface FeedbackInput {
  outcome: FeedbackOutcome;
  note?: string;
}

export interface SignupRecord extends Omit<EvaluateResult, 'failedOpen' | 'error' | 'deviceId'> {
  status: SignupStatus;
  externalUserId?: string;
  metadata?: Record<string, string>;
  feedbackHistory: { outcome: string; note?: string; source: string; recordedAt: string }[];
}

export interface Settings {
  shadowMode: boolean;
  thresholds: { verify: number; restrict: number };
  defaultTrialLengthDays: number;
  retentionDays: number;
  allowlistEmailDomains: string[];
  allowlistIpRanges: string[];
  velocity: { device24h: number; ip1h: number; subnet24h: number; emailDomain1h: number };
  perTrialCost: number;
  sdkAbsentNeutral: boolean;
}

export type SettingsUpdate = Partial<Omit<Settings, 'velocity'> & { velocity: Partial<Settings['velocity']> }>;

/** Error from the API (4xx/5xx) or the transport (timeout, network). */
export class TrialGuardError extends Error {
  constructor(
    message: string,
    /** HTTP status, or `null` for timeouts and network errors. */
    readonly status: number | null,
    /** API error code (`invalid_email`, `unauthorized`, …) or `timeout` / `network_error`. */
    readonly code: string,
    readonly requestId?: string,
    readonly param?: string,
  ) {
    super(message);
    this.name = 'TrialGuardError';
  }

  /**
   * Worth retrying: transport problems, rate limiting and server errors. Not `overloaded`: the
   * API is shedding load, and a retry would only add to it.
   */
  get retryable(): boolean {
    return (this.status === null || this.status === 429 || this.status >= 500) && this.code !== 'overloaded';
  }
}
