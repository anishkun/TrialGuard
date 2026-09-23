import { INFORMATIONAL_CODES, type Category, type ScoredCode } from './codes.ts';
import { defaultRuleset, hasRule, type Ruleset } from './ruleset.ts';
import { behaviourRules } from './rules/behaviour.ts';
import { reason, type RuleContext, type RuleGroup } from './rules/context.ts';
import { deviceRules } from './rules/device.ts';
import { emailRules } from './rules/email.ts';
import { linkageRules } from './rules/linkage.ts';
import { networkRules } from './rules/network.ts';
import { velocityRules } from './rules/velocity.ts';
import type { EngineResult, EngineSettings, Link, Reason, Signals } from './types.ts';

const RULE_GROUPS: readonly RuleGroup[] = [emailRules, networkRules, deviceRules, linkageRules, velocityRules, behaviourRules];

/** Categories whose firing is evidence of *repetition* and therefore lifts the linkage gate. */
const GATE_LIFTING: ReadonlySet<Category> = new Set(['LINKAGE', 'VELOCITY']);

export interface EvaluateInput {
  signals: Signals;
  links?: readonly Link[];
  settings?: EngineSettings;
  ruleset?: Ruleset;
}

/**
 * Score one signup (docs/07-risk-engine-rules.md §7.1):
 *
 *   raw   = Σ min(category_sum, cap)  +  max(mitigating_sum, floor)
 *   score = clamp(raw, 0, 100), then capped by the linkage gate
 *
 * Pure and deterministic: the same input and ruleset always give the same result. Thresholds,
 * shadow mode and plan gating are applied by {@link decide}, outside the engine, so a stored
 * score is reproducible regardless of tenant settings.
 */
export function evaluate(input: EvaluateInput): EngineResult {
  const ruleset = input.ruleset ?? defaultRuleset;
  const settings = input.settings ?? {};

  if (input.signals.email.allowlisted) {
    return {
      score: 0,
      raw: 0,
      categories: {},
      gateApplied: false,
      reasons: [reason('ALLOWLIST_EMAIL_DOMAIN', 0)],
      rulesetVersion: ruleset.version,
    };
  }

  const ctx: RuleContext = {
    signals: input.signals,
    links: input.links ?? [],
    ruleset,
    settings,
    velocity: { ...ruleset.velocity_defaults, ...settings.velocity },
  };
  const reasons = RULE_GROUPS.flatMap((group) => group(ctx)).filter(
    (r) =>
      // A rule this ruleset version does not have never fires (re-scoring history).
      ((INFORMATIONAL_CODES as readonly string[]).includes(r.code) || hasRule(ruleset, r.code as ScoredCode)) &&
      // A tenant that set a rule's weight to 0 switched it off: it is not a reason any more.
      // (Rules that are 0 by design, like a fingerprint counted once as the device, still show.)
      settings.pointOverrides?.[r.code] !== 0,
  );

  const sums = new Map<Category, number>();
  for (const r of reasons) sums.set(r.category, (sums.get(r.category) ?? 0) + r.points);

  const categories: Partial<Record<Category, number>> = {};
  let raw = 0;
  for (const [category, sum] of sums) {
    if (category === 'ALLOWLIST') continue;
    const contribution =
      category === 'MITIGATING' ? Math.max(sum, ruleset.categories.MITIGATING.floor) : Math.min(sum, ruleset.categories[category].cap);
    categories[category] = contribution;
    raw += contribution;
  }

  let score = Math.min(100, Math.max(0, raw));
  const hardRules = new Set<string>(ruleset.gate.hard_rules);
  const gateLifted = reasons.some((r) => r.points > 0 && (GATE_LIFTING.has(r.category) || hardRules.has(r.code)));
  const gateApplied = !gateLifted && score > ruleset.gate.cap;
  if (gateApplied) score = ruleset.gate.cap;

  return { score, raw, categories, gateApplied, reasons: sortReasons(reasons), rulesetVersion: ruleset.version };
}

/** Ordered by absolute points, descending (api/openapi.yaml `reasons`); stable for ties. */
function sortReasons(reasons: Reason[]): Reason[] {
  return reasons
    .map((r, i) => [r, i] as const)
    .sort(([a, ai], [b, bi]) => Math.abs(b.points) - Math.abs(a.points) || ai - bi)
    .map(([r]) => r);
}
