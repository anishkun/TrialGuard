import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import type { TenantContext } from '@trialguard/core';
import { decryptField } from '@trialguard/crypto';
import { feedback, securityEvents, signupIdentifiers, signups, tenants, withTenant, type Db } from '@trialguard/db';
import { hashIdentifier, normaliseEmail } from '@trialguard/linkage';

/**
 * Read side of the dashboard. Every function runs inside `withTenant`, so row-level security
 * confines it to the caller's tenant even if a filter here were wrong. Framework-free on purpose:
 * unit-tested against PGlite in test/queries.test.ts.
 */

export type Action = 'allow' | 'verify' | 'restrict';
export type Status = 'trial_active' | 'trial_expired' | 'converted_to_paid' | 'confirmed_abuse' | 'confirmed_legit';

export interface StoredReason {
  code: string;
  category: string;
  points: number;
  message: string;
  details?: Record<string, unknown>;
}

const rows = <T>(r: unknown): T[] => (Array.isArray(r) ? r : (r as { rows: T[] }).rows) as T[];

/** `al***@gmail.com` — list screens never show a full address (docs/10 principles). */
export function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const at = email.lastIndexOf('@');
  if (at < 1) return '***';
  return `${email.slice(0, Math.min(2, at))}***${email.slice(at)}`;
}

function decryptEmail(tenant: TenantContext, signupId: string, enc: Buffer | null): string | null {
  if (!enc) return null;
  try {
    return decryptField(enc, tenant.dek, `${signupId}:email`);
  } catch {
    return null;
  }
}

/** Trials without feedback are expired once their end date passes (same rule as the API). */
const effectiveStatus = sql<Status>`case when ${signups.status} = 'trial_active' and ${signups.trialEndsAt} <= now() then 'trial_expired' else ${signups.status} end`;

// --- Overview (Screen 1) ----------------------------------------------------------------------------

export interface Overview {
  days: number;
  total: number;
  verify: number;
  restrict: number;
  perDay: { day: string; allow: number; verify: number; restrict: number }[];
  topReasons: { code: string; message: string; count: number }[];
  accuracy: { labelled: number; precisionAtRestrict: number | null; recallAtVerify: number | null; falsePositives: number };
  hasAnySignup: boolean;
}

export async function getOverview(db: Db, tenant: TenantContext, days: number): Promise<Overview> {
  const since = sql`now() - make_interval(days => ${days})`;
  const { verify: tv, restrict: tr } = tenant.settings.thresholds;
  return withTenant(db, tenant.id, async (tx) => {
    // "What would have been caught" is the recommended action, not the (possibly shadowed) action.
    const [counts] = rows<{ total: number; verify: number; restrict: number }>(
      await tx.execute(sql`
        select count(*)::int as total,
               count(*) filter (where recommended_action = 'verify')::int as verify,
               count(*) filter (where recommended_action = 'restrict')::int as restrict
        from signups where created_at > ${since}`),
    );
    const perDayRows = rows<{ day: string; action: Action; n: number }>(
      await tx.execute(sql`
        -- Days are UTC everywhere (the grid below is built in UTC too), whatever the session timezone.
        select to_char(created_at at time zone 'UTC', 'YYYY-MM-DD') as day, recommended_action as action, count(*)::int as n
        from signups where created_at > ${since} group by 1, 2 order by 1`),
    );
    const topReasons = rows<{ code: string; message: string; count: number }>(
      await tx.execute(sql`
        select r->>'code' as code, min(r->>'message') as message, count(*)::int as count
        from signups, jsonb_array_elements(reasons) r
        where created_at > ${since} and (r->>'points')::int > 0
        group by 1 order by 3 desc, 1 limit 6`),
    );
    const [acc] = rows<{ labelled: number; tp: number; flagged: number; abuse: number; caught: number; fp: number }>(
      await tx.execute(sql`
        with labelled as (
          select score, status in ('confirmed_abuse') as abuse
          from signups where status in ('confirmed_abuse', 'confirmed_legit', 'converted_to_paid')
        )
        select count(*)::int as labelled,
               count(*) filter (where score >= ${tr} and abuse)::int as tp,
               count(*) filter (where score >= ${tr})::int as flagged,
               count(*) filter (where abuse)::int as abuse,
               count(*) filter (where abuse and score >= ${tv})::int as caught,
               count(*) filter (where score >= ${tr} and not abuse)::int as fp
        from labelled`),
    );
    const [any] = rows<{ n: number }>(await tx.execute(sql`select count(*)::int as n from (select 1 from signups limit 1) s`));

    const byDay = new Map<string, { day: string; allow: number; verify: number; restrict: number }>();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
      byDay.set(d, { day: d, allow: 0, verify: 0, restrict: 0 });
    }
    for (const r of perDayRows) {
      const entry = byDay.get(r.day);
      if (entry) entry[r.action] = r.n;
    }
    return {
      days,
      total: counts?.total ?? 0,
      verify: counts?.verify ?? 0,
      restrict: counts?.restrict ?? 0,
      perDay: [...byDay.values()],
      topReasons,
      accuracy: {
        labelled: acc?.labelled ?? 0,
        precisionAtRestrict: acc && acc.flagged ? acc.tp / acc.flagged : null,
        recallAtVerify: acc && acc.abuse ? acc.caught / acc.abuse : null,
        falsePositives: acc?.fp ?? 0,
      },
      hasAnySignup: (any?.n ?? 0) > 0,
    };
  });
}

/** Signups per score over the last N days: drives the live threshold preview (docs/10 Screen 4). */
export async function getScoreHistogram(db: Db, tenant: TenantContext, days = 30): Promise<number[]> {
  return withTenant(db, tenant.id, async (tx) => {
    const hist = new Array<number>(101).fill(0);
    for (const r of rows<{ score: number; n: number }>(
      await tx.execute(sql`select score, count(*)::int as n from signups where created_at > now() - make_interval(days => ${days}) group by score`),
    )) {
      hist[r.score] = r.n;
    }
    return hist;
  });
}

// --- Signups list (Screen 2) ------------------------------------------------------------------------

export interface ListFilters {
  action?: Action;
  status?: Status;
  minScore?: number;
  days?: number;
  q?: string;
  page?: number;
}

export interface SignupRow {
  id: string;
  score: number;
  action: Action;
  recommendedAction: Action;
  shadowMode: boolean;
  status: Status;
  email: string | null;
  topReason: StoredReason | null;
  reasons: StoredReason[];
  createdAt: Date;
  externalUserId: string | null;
}

export const PAGE_SIZE = 25;

const ACTIONS: Action[] = ['allow', 'verify', 'restrict'];
const STATUSES: Status[] = ['trial_active', 'trial_expired', 'converted_to_paid', 'confirmed_abuse', 'confirmed_legit'];

/** Query-string filters, validated: the list page and the CSV export read them the same way. */
export function parseFilters(p: Record<string, string | undefined>): ListFilters {
  return {
    action: ACTIONS.includes(p.action as Action) ? (p.action as Action) : undefined,
    status: STATUSES.includes(p.status as Status) ? (p.status as Status) : undefined,
    minScore: Math.min(100, Math.max(0, Number(p.min) || 0)),
    days: [7, 30, 90, 365].includes(Number(p.days)) ? Number(p.days) : 30,
    q: p.q?.slice(0, 200),
    page: Math.max(1, Number(p.page) || 1),
  };
}

function listWhere(tenant: TenantContext, f: ListFilters): SQL | undefined {
  const where: SQL[] = [sql`${signups.createdAt} > now() - make_interval(days => ${f.days ?? 30})`];
  if (f.action) where.push(eq(signups.recommendedAction, f.action));
  if (f.minScore) where.push(sql`${signups.score} >= ${f.minScore}`);
  if (f.status) where.push(sql`${effectiveStatus} = ${f.status}`);
  const q = f.q?.trim();
  if (q) {
    // Signup id, your user id, or an email — matched on the normalised hash, never by decrypting.
    const email = q.includes('@') ? normaliseEmail(q) : null;
    if (email) {
      const hash = hashIdentifier(tenant.salt, 'email_normalized', email.normalized);
      where.push(
        sql`${signups.id} in (select ${signupIdentifiers.signupId} from ${signupIdentifiers} where ${signupIdentifiers.kind} = 'email_normalized' and ${signupIdentifiers.hash} = ${hash})`,
      );
    } else {
      where.push(sql`(${signups.id} = ${q} or ${signups.externalUserId} = ${q})`);
    }
  }
  return and(...where);
}

export async function listSignups(db: Db, tenant: TenantContext, f: ListFilters): Promise<{ rows: SignupRow[]; total: number; page: number; pages: number }> {
  const page = Math.max(1, f.page ?? 1);
  return withTenant(db, tenant.id, async (tx) => {
    const cond = listWhere(tenant, f);
    const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(signups).where(cond)) as [{ n: number }];
    const found = await tx
      .select({
        id: signups.id,
        score: signups.score,
        action: signups.action,
        recommendedAction: signups.recommendedAction,
        shadowMode: signups.shadowMode,
        status: effectiveStatus,
        emailEnc: signups.emailEnc,
        reasons: signups.reasons,
        createdAt: signups.createdAt,
        externalUserId: signups.externalUserId,
      })
      .from(signups)
      .where(cond)
      .orderBy(desc(signups.createdAt), desc(signups.id))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE);
    return {
      total: n,
      page,
      pages: Math.max(1, Math.ceil(n / PAGE_SIZE)),
      rows: found.map((r) => {
        const reasons = r.reasons as StoredReason[];
        return {
          ...r,
          reasons,
          email: maskEmail(decryptEmail(tenant, r.id, r.emailEnc)),
          topReason: reasons.find((x) => x.points !== 0) ?? null,
        };
      }),
    };
  });
}

// --- CSV export (FR-6.7, Growth and Scale) ------------------------------------------------------------

export const EXPORT_LIMIT = 50_000;

const CSV_COLUMNS = [
  'signup_id',
  'created_at',
  'external_user_id',
  'email',
  'score',
  'recommended_action',
  'action',
  'shadow_mode',
  'status',
  'reasons',
  'linked_signups',
  'ruleset_version',
] as const;

/**
 * One cell. Quoted when needed, and a leading = + - @ (or tab/CR) is neutralised so a spreadsheet
 * never evaluates it as a formula: metadata and user ids come from end users (CSV injection).
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString();
  let v = String(value);
  if (typeof value !== 'number' && /^([\s\t\r]*[=+\-@]|[\t\r])/.test(v)) {
    v = `'${v}`;
  }
  return /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
}

/**
 * The filtered signup log, newest first, up to EXPORT_LIMIT rows. Emails stay masked as on screen:
 * join on `external_user_id` (your own id) instead, so a stolen dashboard session cannot export
 * raw addresses in bulk.
 */
export async function exportSignupsCsv(db: Db, tenant: TenantContext, f: ListFilters): Promise<{ csv: string; rows: number; truncated: boolean }> {
  return withTenant(db, tenant.id, async (tx) => {
    const found = await tx
      .select({
        id: signups.id,
        createdAt: signups.createdAt,
        externalUserId: signups.externalUserId,
        emailEnc: signups.emailEnc,
        score: signups.score,
        recommendedAction: signups.recommendedAction,
        action: signups.action,
        shadowMode: signups.shadowMode,
        status: effectiveStatus,
        reasons: signups.reasons,
        linkedSignups: signups.linkedSignups,
        rulesetVersion: signups.rulesetVersion,
      })
      .from(signups)
      .where(listWhere(tenant, f))
      .orderBy(desc(signups.createdAt), desc(signups.id))
      .limit(EXPORT_LIMIT + 1);
    const truncated = found.length > EXPORT_LIMIT;
    const lines = [CSV_COLUMNS.join(',')];
    for (const r of found.slice(0, EXPORT_LIMIT)) {
      const reasons = (r.reasons as StoredReason[]).filter((x) => x.points !== 0).map((x) => `${x.code}(${x.points > 0 ? '+' : ''}${x.points})`);
      lines.push(
        [
          r.id,
          r.createdAt,
          r.externalUserId,
          maskEmail(decryptEmail(tenant, r.id, r.emailEnc)),
          r.score,
          r.recommendedAction,
          r.action,
          r.shadowMode,
          r.status,
          reasons.join(' '),
          (r.linkedSignups as unknown[]).length,
          r.rulesetVersion,
        ]
          .map(csvCell)
          .join(','),
      );
    }
    return { csv: `${lines.join('\r\n')}\r\n`, rows: Math.min(found.length, EXPORT_LIMIT), truncated };
  });
}

// --- Onboarding checklist (docs/10 "Onboarding flow") -------------------------------------------------

export interface OnboardingStatus {
  /** The browser script has fetched a client token for this tenant. */
  sdkInstalled: boolean;
  firstSignup: boolean;
}

export async function getOnboarding(db: Db, tenantId: string): Promise<OnboardingStatus> {
  return withTenant(db, tenantId, async (tx) => {
    const [t] = await tx.select({ at: tenants.firstClientTokenAt }).from(tenants).where(eq(tenants.id, tenantId));
    const [any] = await tx.select({ id: signups.id }).from(signups).limit(1);
    return { sdkInstalled: !!t?.at, firstSignup: !!any };
  });
}

// --- Security events (forged and foreign browser tokens) ----------------------------------------------

export interface SecurityEventRow {
  id: string;
  kind: string;
  createdAt: Date;
}

export async function listSecurityEvents(
  db: Db,
  tenantId: string,
  days = 30,
): Promise<{ counts: { kind: string; count: number; last: Date }[]; recent: SecurityEventRow[] }> {
  return withTenant(db, tenantId, async (tx) => {
    const since = sql`now() - make_interval(days => ${days})`;
    const counts = rows<{ kind: string; count: number; last: Date | string }>(
      await tx.execute(sql`select kind, count(*)::int as count, max(created_at) as last from security_events where created_at > ${since} group by kind order by 2 desc`),
    ).map((c) => ({ ...c, last: new Date(c.last) }));
    const recent = await tx
      .select({ id: securityEvents.id, kind: securityEvents.kind, createdAt: securityEvents.createdAt })
      .from(securityEvents)
      .where(sql`${securityEvents.createdAt} > ${since}`)
      .orderBy(desc(securityEvents.createdAt))
      .limit(50);
    return { counts, recent };
  });
}

// --- Signup detail (Screen 3) -----------------------------------------------------------------------

export interface SignupDetail extends Omit<SignupRow, 'email' | 'topReason'> {
  /** Full address (detail screen only), or null once raw retention has elapsed. */
  email: string | null;
  rawPurged: boolean;
  rulesetVersion: string;
  linkedSignups: { signup_id: string; created_at: string; status: string; matched_on: string[]; external_user_id?: string }[];
  signals: Record<string, Record<string, unknown>>;
  categories: Record<string, number>;
  gateApplied: boolean;
  thresholds: { verify: number; restrict: number };
  metadata: Record<string, string>;
  feedback: { outcome: string; note: string | null; source: string; recordedAt: Date }[];
}

export async function getSignup(db: Db, tenant: TenantContext, id: string): Promise<SignupDetail | null> {
  return withTenant(db, tenant.id, async (tx) => {
    const [r] = await tx
      .select({
        id: signups.id,
        score: signups.score,
        action: signups.action,
        recommendedAction: signups.recommendedAction,
        shadowMode: signups.shadowMode,
        status: effectiveStatus,
        emailEnc: signups.emailEnc,
        reasons: signups.reasons,
        createdAt: signups.createdAt,
        externalUserId: signups.externalUserId,
        rulesetVersion: signups.rulesetVersion,
        linkedSignups: signups.linkedSignups,
        signals: signups.signals,
        metadata: signups.metadata,
      })
      .from(signups)
      .where(eq(signups.id, id));
    if (!r) return null;
    const history = await tx.select().from(feedback).where(eq(feedback.signupId, id)).orderBy(feedback.recordedAt);
    const stored = r.signals as {
      display?: Record<string, Record<string, unknown>>;
      categories?: Record<string, number>;
      gate_applied?: boolean;
      thresholds?: { verify: number; restrict: number };
    };
    return {
      id: r.id,
      score: r.score,
      action: r.action,
      recommendedAction: r.recommendedAction,
      shadowMode: r.shadowMode,
      status: r.status,
      reasons: r.reasons as StoredReason[],
      createdAt: r.createdAt,
      externalUserId: r.externalUserId,
      email: decryptEmail(tenant, r.id, r.emailEnc),
      rawPurged: r.emailEnc === null,
      rulesetVersion: r.rulesetVersion,
      linkedSignups: r.linkedSignups as SignupDetail['linkedSignups'],
      signals: stored.display ?? {},
      categories: stored.categories ?? {},
      gateApplied: stored.gate_applied ?? false,
      thresholds: stored.thresholds ?? tenant.settings.thresholds,
      metadata: r.metadata,
      feedback: history.map((h) => ({ outcome: h.outcome, note: h.note, source: h.source, recordedAt: h.recordedAt })),
    };
  });
}

/** Has this tenant ever evaluated a signup? Drives the onboarding checklist. */
export async function hasSignups(db: Db, tenant: TenantContext): Promise<boolean> {
  return withTenant(db, tenant.id, async (tx) => (await tx.select({ id: signups.id }).from(signups).limit(1)).length > 0);
}
