/**
 * Email normalisation (docs/07-risk-engine-rules.md §7.2 "Normalisation").
 * Applied before hashing and before linkage, so `Alice+trial2@GoogleMail.com` and
 * `alice@gmail.com` produce the same identifier.
 */

/** Alias domains that deliver to the same mailbox as the canonical domain. */
const DOMAIN_ALIASES: Readonly<Record<string, string>> = {
  'googlemail.com': 'gmail.com',
  'pm.me': 'protonmail.com',
  'proton.me': 'protonmail.com',
  'protonmail.ch': 'protonmail.com',
  'me.com': 'icloud.com',
  'mac.com': 'icloud.com',
};

/** Providers where dots in the local part are ignored. */
const DOT_INSENSITIVE: ReadonlySet<string> = new Set(['gmail.com']);

/** Providers that deliver `local+anything@` to `local@`. */
const PLUS_ADDRESSING: ReadonlySet<string> = new Set([
  'gmail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'protonmail.com',
  'fastmail.com',
  'fastmail.fm',
  'icloud.com',
  'yahoo.com',
]);

export interface NormalisedEmail {
  /** Canonical mailbox, e.g. `alice@gmail.com`. Hash this for `email_normalized` linkage. */
  normalized: string;
  /** Canonical domain (after alias mapping). */
  domain: string;
  /** Canonical local part. */
  local: string;
  /** The raw local part contained a `+` tag. */
  plusAlias: boolean;
  /**
   * Key for EMAIL_PATTERN_SEQUENTIAL: the local part with a trailing 1–3 digit counter removed,
   * scoped to the domain (`johndoe@gmail.com` for both `john.doe1@` and `john.doe2@`).
   */
  sequenceKey: string;
  /** The local part ends in a 1–3 digit counter. */
  hasSequenceSuffix: boolean;
}

const SEQUENTIAL = /^(.+?)\d{1,3}$/;

/** Returns `null` for input that is not a plausible `local@domain` address. */
export function normaliseEmail(raw: string): NormalisedEmail | null {
  const email = raw.trim().toLowerCase();
  const at = email.lastIndexOf('@');
  if (at <= 0 || at === email.length - 1) return null;

  let local = email.slice(0, at);
  let domain = email.slice(at + 1).replace(/\.$/, '');
  if (!domain.includes('.') || /\s/.test(email)) return null;

  domain = DOMAIN_ALIASES[domain] ?? domain;
  const plusAlias = local.includes('+');
  if (PLUS_ADDRESSING.has(domain)) local = local.split('+', 1)[0] ?? '';
  if (DOT_INSENSITIVE.has(domain)) local = local.replaceAll('.', '');
  if (local.length === 0) return null;

  const match = SEQUENTIAL.exec(local);
  const base = match?.[1] ?? local;
  return {
    normalized: `${local}@${domain}`,
    domain,
    local,
    plusAlias,
    sequenceKey: `${base}@${domain}`,
    hasSequenceSuffix: match !== null,
  };
}
