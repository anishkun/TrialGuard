import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { z } from 'zod';
import { INFORMATIONAL_CODES, REASON_CODES, type ReasonCode, type ScoredCode } from './codes.ts';
import { RULESET_SOURCES } from './rulesets.generated.ts';

const scoredCodes = REASON_CODES.filter((c) => !(INFORMATIONAL_CODES as readonly string[]).includes(c)) as ScoredCode[];

const capped = z.object({ cap: z.number().int().positive() }).strict();
const statusMultiplier = z.number().min(0).max(1);
const positiveInt = z.number().int().positive();

export const RulesetSchema = z
  .object({
    version: z.string().regex(/^\d{4}-\d{2}-\d{2}\.\d+$/, 'version must look like 2026-09-22.1'),
    categories: z
      .object({
        EMAIL: capped,
        NETWORK: capped,
        DEVICE: capped,
        LINKAGE: capped,
        VELOCITY: capped,
        BEHAVIOUR: capped,
        MITIGATING: z.object({ floor: z.number().int().max(0) }).strict(),
      })
      .strict(),
    gate: z
      .object({
        cap: z.number().int().min(0).max(100),
        hard_rules: z.array(z.enum(scoredCodes as [ScoredCode, ...ScoredCode[]])),
      })
      .strict(),
    thresholds: z
      .object({ verify: z.number().int().min(1).max(100), restrict: z.number().int().min(1).max(100) })
      .strict()
      .refine((t) => t.verify <= t.restrict, 'verify threshold must be <= restrict threshold'),
    link_status_multipliers: z
      .object({
        trial_expired: statusMultiplier,
        confirmed_abuse: statusMultiplier,
        trial_active: statusMultiplier,
        converted_to_paid: statusMultiplier,
        confirmed_legit: statusMultiplier,
      })
      .strict(),
    // A code absent from a ruleset version means the rule did not exist in that version, so
    // historical signups re-score exactly (NFR-6.2). The current ruleset must define every code
    // (enforced by test), which still catches accidental deletions.
    points: z
      .object(Object.fromEntries(scoredCodes.map((c) => [c, z.number().int().optional()])) as Record<ScoredCode, z.ZodOptional<z.ZodNumber>>)
      .strict(),
    params: z
      .object({
        email_domain_new_max_days: positiveInt,
        email_corporate_min_age_days: positiveInt,
        fast_submit_ms: positiveInt,
        shared_asn_factor: z.number().min(0).max(1),
        count_3plus_min_prior: positiveInt,
      })
      .strict(),
    velocity_defaults: z
      .object({ device_24h: positiveInt, ip_1h: positiveInt, subnet_24h: positiveInt, email_domain_1h: positiveInt })
      .strict(),
  })
  .strict();

export type Ruleset = z.infer<typeof RulesetSchema>;

/** Parse and validate a ruleset from YAML text. Throws with every validation problem listed. */
export function parseRuleset(yamlText: string): Ruleset {
  const result = RulesetSchema.safeParse(parse(yamlText));
  if (!result.success) {
    throw new Error(`Invalid ruleset:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export function loadRulesetFile(path: string | URL): Ruleset {
  return parseRuleset(readFileSync(path, 'utf8'));
}

export const CURRENT_RULESET_VERSION = '2026-09-23.1';

const loaded = new Map<string, Ruleset>();

/** Any shipped ruleset by version, for reproducing a stored score (NFR-6.2). */
export function rulesetByVersion(version: string): Ruleset {
  if (!/^\d{4}-\d{2}-\d{2}\.\d+$/.test(version)) throw new Error(`invalid ruleset version "${version}"`);
  let rs = loaded.get(version);
  if (!rs) {
    // Embedded copies of ruleset/*.yaml (bundler-safe; a test keeps them identical to the files).
    const source = RULESET_SOURCES[version];
    if (!source) throw new Error(`unknown ruleset version "${version}"`);
    rs = parseRuleset(source);
    if (rs.version !== version) throw new Error(`ruleset file ${version}.yaml declares version ${rs.version}`);
    loaded.set(version, rs);
  }
  return rs;
}

/** The ruleset shipped with this package version. */
export const defaultRuleset: Ruleset = rulesetByVersion(CURRENT_RULESET_VERSION);

/** Whether the rule exists in this ruleset version. */
export function hasRule(ruleset: Ruleset, code: ScoredCode): boolean {
  return ruleset.points[code] !== undefined;
}

export function pointsFor(ruleset: Ruleset, code: ScoredCode, overrides?: Partial<Record<ReasonCode, number>>): number {
  return overrides?.[code] ?? ruleset.points[code] ?? 0;
}
