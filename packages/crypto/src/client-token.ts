import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Client token (docs/08-client-token-spec.md §8.3):
 *
 *   tgct_v1.<payload_b64url>.<signature_b64url>
 *
 * HMAC-SHA-256 with a per-tenant server-side secret. The token is a receipt, not a container:
 * device signals stay server-side against `tid`.
 */

export const TOKEN_PREFIX = 'tgct_v1';
export const TOKEN_TTL_SECONDS = 15 * 60;

export interface ClientTokenPayload {
  /** Token id; primary key of the pending record. */
  tid: string;
  /** Tenant id. */
  ten: string;
  /** Issued at, Unix seconds. */
  iat: number;
  /** Expires at, Unix seconds. */
  exp: number;
  /** Binding hash of the requesting IP's /24 (v4) or /48 (v6) prefix. */
  iph: string;
  /** Binding hash of the requesting user-agent. */
  uah: string;
}

export type TokenVerification =
  | { ok: true; payload: ClientTokenPayload }
  | { ok: false; error: 'malformed' | 'bad_signature' | 'wrong_tenant' };

export function signClientToken(payload: ClientTokenPayload, secret: Buffer): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${TOKEN_PREFIX}.${body}.${mac(body, secret).toString('base64url')}`;
}

/**
 * Structural checks in the order of §8.4: prefix, signature, tenant. Expiry, replay and binding
 * are *scored*, not rejected, so they are left to the caller.
 */
export function verifyClientToken(token: string, secret: Buffer, tenantId: string): TokenVerification {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== TOKEN_PREFIX) return { ok: false, error: 'malformed' };
  const [, body, sig] = parts as [string, string, string];

  const given = Buffer.from(sig, 'base64url');
  const expected = mac(body, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, error: 'bad_signature' };

  let payload: ClientTokenPayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    return { ok: false, error: 'malformed' };
  }
  if (!isPayload(payload)) return { ok: false, error: 'malformed' };
  if (payload.ten !== tenantId) return { ok: false, error: 'wrong_tenant' };
  return { ok: true, payload };
}

/**
 * Short keyed hash (22 chars) for `iph` / `uah` and for cache / counter keys: compact, stable per
 * tenant, and meaningless outside TrialGuard, so no raw IP or UA ever lands in Valkey.
 */
export function bindingHash(salt: Buffer, label: string, value: string): string {
  return createHmac('sha256', salt).update(label).update('\0').update(value).digest().subarray(0, 16).toString('base64url');
}

function mac(body: string, secret: Buffer): Buffer {
  return createHmac('sha256', secret).update(`${TOKEN_PREFIX}.${body}`).digest();
}

function isPayload(p: unknown): p is ClientTokenPayload {
  if (typeof p !== 'object' || p === null) return false;
  const o = p as Record<string, unknown>;
  return (
    typeof o.tid === 'string' &&
    typeof o.ten === 'string' &&
    Number.isInteger(o.iat) &&
    Number.isInteger(o.exp) &&
    typeof o.iph === 'string' &&
    typeof o.uah === 'string'
  );
}
