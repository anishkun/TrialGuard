import { MESSAGES, REASON_CATEGORY, type ReasonCode, type ScoredCode } from '../codes.ts';
import { pointsFor, type Ruleset } from '../ruleset.ts';
import type { EngineSettings, Link, Reason, Signals, VelocityThresholds } from '../types.ts';

export interface RuleContext {
  signals: Signals;
  links: readonly Link[];
  ruleset: Ruleset;
  settings: EngineSettings;
  velocity: VelocityThresholds;
}

/** A rule group: pure function from context to the reasons it fires. No I/O. */
export type RuleGroup = (ctx: RuleContext) => Reason[];

export function points(ctx: RuleContext, code: ScoredCode): number {
  return pointsFor(ctx.ruleset, code, ctx.settings.pointOverrides);
}

/**
 * Scale a base weight by a multiplier and round toward zero, so every reason carries whole
 * points (the API contract) and reasons sum exactly to the raw score (NFR-5.1).
 */
export function scale(base: number, factor: number): number {
  return Math.trunc(base * factor);
}

export function reason(code: ReasonCode, pts: number, details?: Record<string, unknown>): Reason {
  const r: Reason = { code, category: REASON_CATEGORY[code], points: pts, message: MESSAGES[code] };
  if (details) r.details = details;
  return r;
}
