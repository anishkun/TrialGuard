import { createHash, randomBytes } from 'node:crypto';

/**
 * API keys (NFR-3.2): stored hashed, revocable, live/test distinguishable by prefix.
 *   secret:      tg_sk_live_… / tg_sk_test_…   server-side only
 *   publishable: tg_pk_live_… / tg_pk_test_…   browser-safe, can only call /client-tokens
 */

export type KeyKind = 'secret' | 'publishable';
export type KeyMode = 'live' | 'test';

export interface GeneratedKey {
  /** Shown to the user exactly once. */
  key: string;
  kind: KeyKind;
  mode: KeyMode;
  /** SHA-256 hex of the full key: the lookup column. */
  sha256: string;
  /** For display: `tg_sk_live_…a1b2`. */
  last4: string;
}

const KIND_CODE: Record<KeyKind, string> = { secret: 'sk', publishable: 'pk' };
const KEY_PATTERN = /^tg_(sk|pk)_(live|test)_[A-Za-z0-9]{32}$/;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export function generateApiKey(kind: KeyKind, mode: KeyMode): GeneratedKey {
  const key = `tg_${KIND_CODE[kind]}_${mode}_${randomBase62(32)}`;
  return { key, kind, mode, sha256: hashApiKey(key), last4: key.slice(-4) };
}

export function hashApiKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

/** Cheap syntactic check before any lookup; also tells the caller which kind was presented. */
export function parseApiKey(key: string): { kind: KeyKind; mode: KeyMode } | null {
  const m = KEY_PATTERN.exec(key);
  if (!m) return null;
  return { kind: m[1] === 'sk' ? 'secret' : 'publishable', mode: m[2] as KeyMode };
}

function randomBase62(length: number): string {
  let out = '';
  while (out.length < length) {
    for (const byte of randomBytes(length * 2)) {
      // Rejection sampling keeps the distribution uniform (248 = 4 × 62).
      if (byte < 248 && out.length < length) out += ALPHABET[byte % 62];
    }
  }
  return out;
}
