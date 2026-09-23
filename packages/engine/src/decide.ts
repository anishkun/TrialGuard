export type Action = 'allow' | 'verify' | 'restrict';

export interface Thresholds {
  verify: number;
  restrict: number;
}

export interface DecisionInput {
  score: number;
  thresholds: Thresholds;
  /** Tenant setting (FR-4.4). */
  shadowMode: boolean;
  /** Plan gate (§11.2): Free tier has no enforcement and behaves like shadow mode. */
  enforcementEnabled: boolean;
}

export interface Decision {
  action: Action;
  /** What the action would be with enforcement on. Equal to `action` when enforcing. */
  recommendedAction: Action;
  /** True whenever `action` was forced to `allow`, either by setting or by plan. */
  shadowMode: boolean;
}

export function actionForScore(score: number, t: Thresholds): Action {
  if (score >= t.restrict) return 'restrict';
  if (score >= t.verify) return 'verify';
  return 'allow';
}

/** Applied outside the engine so the stored score is reproducible regardless of tenant settings. */
export function decide(input: DecisionInput): Decision {
  const recommendedAction = actionForScore(input.score, input.thresholds);
  const shadowMode = input.shadowMode || !input.enforcementEnabled;
  return { action: shadowMode ? 'allow' : recommendedAction, recommendedAction, shadowMode };
}
