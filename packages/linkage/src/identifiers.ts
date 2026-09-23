import { createHmac } from 'node:crypto';
import type { IdentifierKind } from '@trialguard/engine';
import type { NormalisedEmail } from './email.ts';

/**
 * Identifier kinds stored per signup. `email_sequence` is internal: it powers
 * EMAIL_PATTERN_SEQUENTIAL and is never reported as a link.
 */
export type StoredIdentifierKind = IdentifierKind | 'email_sequence';

/**
 * Primary and recovery emails share a hash namespace so a recovery email can match a prior
 * signup's primary email and vice versa (§7.2 LINK_RECOVERY_EMAIL_EXPIRED_TRIAL).
 */
const NAMESPACE: Record<StoredIdentifierKind, string> = {
  email_normalized: 'email',
  recovery_email: 'email',
  email_sequence: 'email_sequence',
  phone: 'phone',
  payment_fingerprint: 'payment',
  device_id: 'device_id',
  fingerprint: 'fingerprint',
  ip_ua: 'ip_ua',
};

export interface StoredIdentifier {
  kind: StoredIdentifierKind;
  /** HMAC-SHA-256 with the tenant salt; 32 bytes. */
  hash: Buffer;
}

/**
 * Keyed hash of an identifier value. The per-tenant salt makes cross-tenant joins impossible by
 * construction (docs/legal/data-inventory.md "Hashing").
 */
export function hashIdentifier(tenantSalt: Buffer, kind: StoredIdentifierKind, value: string): Buffer {
  return createHmac('sha256', tenantSalt).update(NAMESPACE[kind]).update('\0').update(value).digest();
}

export interface IdentifierValues {
  email?: NormalisedEmail | null;
  recoveryEmail?: NormalisedEmail | null;
  /** E.164, already normalised. */
  phone?: string | null;
  paymentFingerprint?: string | null;
  /** The resolved device id used for linkage (server cookie wins on conflict, §8.9). */
  deviceId?: string | null;
  /** Secondary device id on conflict: linked on too, so a partial reset never loses a link. */
  secondaryDeviceId?: string | null;
  /** Client-computed composite fingerprint. */
  fingerprint?: string | null;
  ip?: string | null;
  userAgent?: string | null;
}

/** Every identifier to store for a signup (and to look up prior matches for). */
export function identifiersFor(tenantSalt: Buffer, v: IdentifierValues): StoredIdentifier[] {
  const out: StoredIdentifier[] = [];
  const add = (kind: StoredIdentifierKind, value: string | null | undefined) => {
    if (value) out.push({ kind, hash: hashIdentifier(tenantSalt, kind, value) });
  };
  add('email_normalized', v.email?.normalized);
  // Stored for every signup, so a later `alice2@` can find `alice@` / `alice1@`.
  add('email_sequence', v.email?.sequenceKey);
  add('recovery_email', v.recoveryEmail?.normalized);
  add('phone', v.phone);
  add('payment_fingerprint', v.paymentFingerprint);
  add('device_id', v.deviceId);
  if (v.secondaryDeviceId && v.secondaryDeviceId !== v.deviceId) add('device_id', v.secondaryDeviceId);
  add('fingerprint', v.fingerprint);
  if (v.ip && v.userAgent) add('ip_ua', `${v.ip}\0${v.userAgent}`);
  return out;
}
