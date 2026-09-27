import { points, reason, type RuleGroup } from './context.ts';
import type { Reason } from '../types.ts';

/** Country is never a standalone rule (NFR-5.2); only the IP-country vs timezone consistency check. */
export const networkRules: RuleGroup = (ctx) => {
  const n = ctx.signals.network;
  if (n.allowlisted) return [reason('ALLOWLIST_IP_RANGE', 0)];

  const out: Reason[] = [];
  if (n.tor === true) out.push(reason('IP_TOR', points(ctx, 'IP_TOR')));
  if (n.datacenter === true) out.push(reason('IP_DATACENTER', points(ctx, 'IP_DATACENTER')));
  if (n.vpnProxy === true) out.push(reason('IP_VPN_PROXY', points(ctx, 'IP_VPN_PROXY')));
  if (n.geoTzMismatch === true) out.push(reason('IP_GEO_TZ_MISMATCH', points(ctx, 'IP_GEO_TZ_MISMATCH')));
  // Modifier only: surfaced so the customer can see why IP evidence was discounted.
  if (n.asnShared === true) out.push(reason('IP_ASN_SHARED', 0));
  return out;
};
