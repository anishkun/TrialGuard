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
  })
  .partial()
  .strict();

export function parseSettings(raw: unknown): TenantSettings {
  return SettingsSchema.parse(raw ?? {});
}

/** Plan gates (docs/11-pricing.md §11.2). */
export type Plan = 'free' | 'starter' | 'growth' | 'scale';
export const PLAN_FEATURES: Record<Plan, { enforcement: boolean; allowlists: boolean; maxRetentionDays: number }> = {
  free: { enforcement: false, allowlists: false, maxRetentionDays: 30 },
  starter: { enforcement: true, allowlists: true, maxRetentionDays: 90 },
  growth: { enforcement: true, allowlists: true, maxRetentionDays: 180 },
  scale: { enforcement: true, allowlists: true, maxRetentionDays: 365 },
};
