import type { Category, ReasonCode } from './codes.ts';

export type SignupStatus = 'trial_active' | 'trial_expired' | 'converted_to_paid' | 'confirmed_abuse' | 'confirmed_legit';

export type IdentifierKind =
  | 'email_normalized'
  | 'device_id'
  | 'fingerprint'
  | 'ip_ua'
  | 'phone'
  | 'recovery_email'
  | 'payment_fingerprint';

/**
 * Everything the engine knows about one signup. Produced by enrichment; the engine does no I/O.
 *
 * Convention: `null` means "unknown" (lookup timed out, SDK absent, not applicable). A rule
 * whose input is unknown does not fire (NFR-1.2).
 */
export interface Signals {
  email: {
    disposable: boolean;
    freeProvider: boolean;
    mxValid: boolean | null;
    domainAgeDays: number | null;
    plusAlias: boolean;
    /** Local part is `<base><1-3 digits>` and `<base>` matches a prior signup's local part. */
    sequentialMatch: boolean;
    /** Email domain is on the tenant allow-list — short-circuits scoring. */
    allowlisted: boolean;
  };
  network: {
    tor: boolean | null;
    datacenter: boolean | null;
    vpnProxy: boolean | null;
    /** ASN is a mobile carrier (CGNAT) or education network. */
    asnShared: boolean | null;
    geoTzMismatch: boolean | null;
    /** IP is in a tenant allow-listed CIDR. */
    allowlisted: boolean;
  };
  device: {
    /** A valid, unexpired client token was presented. */
    sdkPresent: boolean;
    headless: boolean | null;
    uaPlatformMismatch: boolean | null;
    storageBlocked: boolean | null;
    /** SDK device id and server-set `tg_did` cookie are both present and differ. */
    idConflict: boolean;
  };
  behaviour: {
    tokenExpired: boolean;
    tokenReplay: boolean;
    /** A client token was presented but failed signature / format / tenant checks (§8.4). */
    tokenInvalid: boolean;
    tokenIpMismatch: boolean;
    tokenUaMismatch: boolean;
    timeToSubmitMs: number | null;
    interaction: boolean | null;
  };
  /** Counts in each window, including this signup. `null` if the counter store was unavailable. */
  velocity: {
    /** max(signups from this device id, signups from this fingerprint) in 24 h. */
    device24h: number | null;
    ip1h: number | null;
    subnet24h: number | null;
    emailDomain1h: number | null;
  };
}

/** One prior signup at the same tenant that shares at least one identifier. */
export interface Link {
  signupId: string;
  status: SignupStatus;
  matchedOn: IdentifierKind[];
}

export interface VelocityThresholds {
  device_24h: number;
  ip_1h: number;
  subnet_24h: number;
  email_domain_1h: number;
}

/** Tenant-level knobs that affect scoring. Thresholds and shadow mode are applied outside the engine. */
export interface EngineSettings {
  velocity?: Partial<VelocityThresholds>;
  /** Per-tenant point overrides (FR-4.6; e.g. DEVICE_SDK_ABSENT = 0 for server-only tenants). */
  pointOverrides?: Partial<Record<ReasonCode, number>>;
}

export interface Reason {
  code: ReasonCode;
  category: Category;
  points: number;
  message: string;
  details?: Record<string, unknown>;
}

export interface EngineResult {
  /** Final score, 0–100, after caps, clamp and gate. */
  score: number;
  /** Sum of category contributions before clamping (may exceed 100 or be negative). */
  raw: number;
  /** Contribution of each category after its cap / floor. */
  categories: Partial<Record<Category, number>>;
  /** True if the linkage gate lowered the score. */
  gateApplied: boolean;
  reasons: Reason[];
  rulesetVersion: string;
}
