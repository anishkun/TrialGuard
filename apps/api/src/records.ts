import { asc, eq } from 'drizzle-orm';
import { feedback, signups, type TenantTx } from '@trialguard/db';
import type { EngineResult } from '@trialguard/engine';
import { effectiveStatus } from './evaluate/linkage.ts';
import { apiReasons } from './evaluate/pipeline.ts';

/**
 * `SignupRecord` (api/openapi.yaml): the stored evaluation plus status and feedback history.
 * `device_id` is only ever returned by evaluate — the raw value is never stored (§8.9).
 */
export async function signupRecord(tx: TenantTx, signupId: string, now: Date): Promise<Record<string, unknown> | null> {
  const [row] = await tx.select().from(signups).where(eq(signups.id, signupId));
  if (!row) return null;
  const history = await tx.select().from(feedback).where(eq(feedback.signupId, signupId)).orderBy(asc(feedback.recordedAt));
  const stored = row.signals as { display?: Record<string, unknown>; thresholds?: { verify: number; restrict: number } };
  return {
    signup_id: row.id,
    score: row.score,
    action: row.action,
    recommended_action: row.recommendedAction,
    shadow_mode: row.shadowMode,
    ...(stored.thresholds && { thresholds: stored.thresholds }),
    reasons: apiReasons({ reasons: row.reasons as EngineResult['reasons'] }),
    linked_signups: row.linkedSignups,
    signals: stored.display ?? {},
    ruleset_version: row.rulesetVersion,
    evaluated_at: row.createdAt.toISOString(),
    status: effectiveStatus(row.status, row.trialEndsAt, now),
    ...(row.externalUserId && { external_user_id: row.externalUserId }),
    metadata: row.metadata,
    feedback_history: history.map((f) => ({
      outcome: f.outcome,
      ...(f.note && { note: f.note }),
      source: f.source,
      recorded_at: f.recordedAt.toISOString(),
    })),
  };
}
