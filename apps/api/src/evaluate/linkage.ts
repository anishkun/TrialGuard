import { sql } from 'drizzle-orm';
import type { IdentifierKind, Link, SignupStatus } from '@trialguard/engine';
import type { StoredIdentifier } from '@trialguard/linkage';
import type { TenantTx } from '@trialguard/db';
import { rowsOf } from '@trialguard/core';

export interface LinkedSignup {
  signupId: string;
  status: SignupStatus;
  createdAt: Date;
  externalUserId: string | null;
  matchedOn: IdentifierKind[];
}

export interface LinkageResult {
  links: LinkedSignup[];
  /** EMAIL_PATTERN_SEQUENTIAL input. */
  sequentialMatch: boolean;
}

/** Hot identifiers (a shared office IP+UA) are capped so one lookup never scans unbounded rows. */
const MAX_ROWS = 2000;

interface Row {
  signup_id: string;
  kind: string;
  hash: Buffer | Uint8Array;
  status: SignupStatus;
  trial_ends_at: Date | string;
  created_at: Date | string;
  external_user_id: string | null;
}

/**
 * One indexed query over `(tenant_id, hash)` finds every prior signup sharing any identifier
 * (docs/15-architecture.md §15.5). The *meaning* of a match depends on both sides' kinds:
 * primary and recovery emails share a hash namespace, so they can match each other.
 */
export async function findLinks(
  tx: TenantTx,
  tenantId: string,
  current: readonly StoredIdentifier[],
  opts: { hasSequenceSuffix: boolean; now: Date },
): Promise<LinkageResult> {
  if (current.length === 0) return { links: [], sequentialMatch: false };
  const hashes = [...new Map(current.map((c) => [c.hash.toString('hex'), c.hash])).values()];
  const rows = rowsOf<Row>(
    await tx.execute(sql`
      select i.signup_id, i.kind, i.hash, s.status, s.trial_ends_at, s.created_at, s.external_user_id
      from signup_identifiers i
      join signups s on s.id = i.signup_id
      where i.tenant_id = ${tenantId}
        and i.hash in (${sql.join(hashes.map((h) => sql`${h}`), sql`, `)})
      order by s.created_at desc
      limit ${MAX_ROWS}
    `),
  );

  const currentByHash = new Map<string, StoredIdentifier[]>();
  for (const c of current) {
    const k = c.hash.toString('hex');
    currentByHash.set(k, [...(currentByHash.get(k) ?? []), c]);
  }

  const bySignup = new Map<string, LinkedSignup>();
  const byEmail = new Set<string>();
  const bySequence = new Set<string>();
  for (const row of rows) {
    const priorKind = row.kind;
    for (const cur of currentByHash.get(Buffer.from(row.hash).toString('hex')) ?? []) {
      const kind = matchKind(cur.kind, priorKind);
      if (kind === 'sequence') {
        bySequence.add(row.signup_id);
        continue;
      }
      if (!kind) continue;
      if (kind === 'email_normalized') byEmail.add(row.signup_id);
      const link = bySignup.get(row.signup_id) ?? {
        signupId: row.signup_id,
        status: effectiveStatus(row.status, new Date(row.trial_ends_at), opts.now),
        createdAt: new Date(row.created_at),
        externalUserId: row.external_user_id,
        matchedOn: [],
      };
      if (!link.matchedOn.includes(kind)) link.matchedOn.push(kind);
      bySignup.set(row.signup_id, link);
    }
  }

  // alice2@ after alice1@ is sequential; alice1@ again is an email link, not a pattern.
  const sequentialMatch = opts.hasSequenceSuffix && [...bySequence].some((id) => !byEmail.has(id));
  return { links: [...bySignup.values()], sequentialMatch };
}

function matchKind(current: StoredIdentifier['kind'], prior: string): IdentifierKind | 'sequence' | null {
  if (current === 'email_sequence') return prior === 'email_sequence' ? 'sequence' : null;
  if (current === 'email_normalized') {
    if (prior === 'email_normalized') return 'email_normalized';
    if (prior === 'recovery_email') return 'recovery_email';
    return null;
  }
  if (current === 'recovery_email') return prior === 'email_normalized' || prior === 'recovery_email' ? 'recovery_email' : null;
  return current === prior ? current : null;
}

/** A trial past its end date without feedback is treated as expired (`trial_length_days`). */
export function effectiveStatus(status: SignupStatus, trialEndsAt: Date, now: Date): SignupStatus {
  return status === 'trial_active' && trialEndsAt <= now ? 'trial_expired' : status;
}
