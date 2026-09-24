import { z } from 'zod';
import { defaultRuleset } from '@trialguard/engine';
import { CidrSet } from '@trialguard/linkage';

/**
 * Tenant settings as stored in `tenants.settings` (jsonb). Missing fields take the defaults,
 * so a settings change never needs a migration. API shape: api/openapi.yaml `Settings`.
 */
const cidr = z.string().refine((c) => {
  try {
    new CidrSet([c]);
    return true;
  } catch {
    return false;
  }
}, 'must be an IP address or CIDR range');

const domain = z
  .string()
  .transform((d) => d.trim().toLowerCase().replace(/^@/, ''))
  .pipe(z.string().regex(/^[a-z0-9.-]+\.[a-z]{2,}$/, 'must be a domain like example.com'));

const thresholds = z
  .object({ verify: z.number().int().min(1).max(100), restrict: z.number().int().min(1).max(100) })
  .refine((t) => t.verify <= t.restrict, 'verify must be <= restrict');

const velocity = z.object({
  device_24h: z.number().int().min(2),
  ip_1h: z.number().int().min(2),
  subnet_24h: z.number().int().min(2),
  email_domain_1h: z.number().int().min(2),
});

export const SettingsSchema = z.object({
  shadow_mode: z.boolean().default(true),
  thresholds: thresholds.default(defaultRuleset.thresholds),
  default_trial_length_days: z.number().int().min(1).max(365).default(14),
  retention_days: z.number().int().min(7).max(365).default(90),
  allowlist_email_domains: z.array(domain).max(500).default([]),
  allowlist_ip_ranges: z.array(cidr).max(500).default([]),
  velocity: velocity.default(defaultRuleset.velocity_defaults),
  /** Used only for the dashboard's "estimated trial cost avoided" (docs/10 Screen 1). */
  per_trial_cost: z.number().min(0).max(100_000).default(20),
  /** Treat a missing browser SDK as neutral: DEVICE_SDK_ABSENT scores 0 (server-only or consent-gated). */
  sdk_absent_neutral: z.boolean().default(false),
});

export type TenantSettings = z.infer<typeof SettingsSchema>;

export const SettingsPatchSchema = z
  .object({
    shadow_mode: z.boolean(),
    thresholds,
    default_trial_length_days: z.number().int().min(1).max(365),
    retention_days: z.number().int().min(7).max(365),
    allowlist_email_domains: z.array(domain).max(500),
    allowlist_ip_ranges: z.array(cidr).max(500),
    velocity: velocity.partial(),
    per_trial_cost: z.number().min(0).max(100_000),
    sdk_absent_neutral: z.boolean(),
  })
  .partial()
  .strict();

export function parseSettings(raw: unknown): TenantSettings {
  return SettingsSchema.parse(raw ?? {});
}

/** Plan gates (docs/11-pricing.md §11.2). */
export type Plan = 'free' | 'starter' | 'growth' | 'scale';
export const PLAN_FEATURES: Record<
  Plan,
  {
    enforcement: boolean;
    allowlists: boolean;
    maxRetentionDays: number;
    /** Hard monthly cap per tenant; over it the API returns an unscored `allow`. `null`: overage bills instead. */
    evaluationCap: number | null;
    /** Signup log as CSV from the dashboard (FR-6.7). */
    csvExport: boolean;
  }
> = {
  free: { enforcement: false, allowlists: false, maxRetentionDays: 30, evaluationCap: 2000, csvExport: false },
  starter: { enforcement: true, allowlists: true, maxRetentionDays: 90, evaluationCap: null, csvExport: false },
  growth: { enforcement: true, allowlists: true, maxRetentionDays: 180, evaluationCap: null, csvExport: true },
  scale: { enforcement: true, allowlists: true, maxRetentionDays: 365, evaluationCap: null, csvExport: true },
};
