import { points, reason, scale, type RuleGroup } from './context.ts';
import type { Reason } from '../types.ts';

/**
 * Account-farming counters (§7.2 VELOCITY, §14.3.10). Fire regardless of prior signups' status —
 * a farmer's earlier accounts are still `trial_active` and score only half under linkage.
 */
export const velocityRules: RuleGroup = (ctx) => {
  const v = ctx.signals.velocity;
  const n = ctx.signals.network;
  const t = ctx.velocity;
  const out: Reason[] = [];

  if (v.device24h !== null && v.device24h >= t.device_24h) {
    out.push(reason('VELOCITY_DEVICE_24H', points(ctx, 'VELOCITY_DEVICE_24H'), { count: v.device24h, threshold: t.device_24h }));
  }

  if (!n.allowlisted) {
    if (v.ip1h !== null && v.ip1h >= t.ip_1h) {
      const factor = n.asnShared === true ? ctx.ruleset.params.shared_asn_factor : 1;
      out.push(reason('VELOCITY_IP_1H', scale(points(ctx, 'VELOCITY_IP_1H'), factor), { count: v.ip1h, threshold: t.ip_1h }));
    }
    // Hosting ASNs only, so residential blocks never fire it.
    if (v.subnet24h !== null && v.subnet24h >= t.subnet_24h && n.datacenter === true) {
      out.push(reason('VELOCITY_SUBNET_24H', points(ctx, 'VELOCITY_SUBNET_24H'), { count: v.subnet24h, threshold: t.subnet_24h }));
    }
  }

  // Gmail-scale volume is normal; only custom domains being farmed count.
  if (v.emailDomain1h !== null && v.emailDomain1h >= t.email_domain_1h && !ctx.signals.email.freeProvider) {
    out.push(
      reason('VELOCITY_EMAIL_DOMAIN_1H', points(ctx, 'VELOCITY_EMAIL_DOMAIN_1H'), { count: v.emailDomain1h, threshold: t.email_domain_1h }),
    );
  }
  return out;
};
