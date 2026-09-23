import type { ScoredCode } from '../codes.ts';
import type { IdentifierKind, Link, Reason } from '../types.ts';
import { points, reason, scale, type RuleContext, type RuleGroup } from './context.ts';

/** Identifier categories for LINK_MULTI_CATEGORY independence (§7.1). */
const KIND_CATEGORY: Record<IdentifierKind, 'identity' | 'device' | 'network' | 'payment'> = {
  email_normalized: 'identity',
  phone: 'identity',
  recovery_email: 'identity',
  device_id: 'device',
  fingerprint: 'device',
  ip_ua: 'network',
  payment_fingerprint: 'payment',
};

/** Expensive to rotate or literally the person's contact address (§7.1). */
const IDENTITY_GRADE: ReadonlySet<IdentifierKind> = new Set(['email_normalized', 'phone', 'recovery_email', 'payment_fingerprint']);

/** Each scored independently. Device id + fingerprint are handled together ("device is one thing"). */
const SINGLE_KIND_RULES: ReadonlyArray<readonly [IdentifierKind, ScoredCode]> = [
  ['email_normalized', 'LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL'],
  ['payment_fingerprint', 'LINK_PAYMENT_FINGERPRINT_EXPIRED_TRIAL'],
  ['phone', 'LINK_PHONE_EXPIRED_TRIAL'],
  ['recovery_email', 'LINK_RECOVERY_EMAIL_EXPIRED_TRIAL'],
  ['ip_ua', 'LINK_IP_UA_EXPIRED_TRIAL'],
];

interface WeightedLink {
  link: Link;
  kinds: ReadonlySet<IdentifierKind>;
  multiplier: number;
}

function weigh(ctx: RuleContext): WeightedLink[] {
  const ipAllowlisted = ctx.signals.network.allowlisted;
  return ctx.links
    .map((link) => ({
      link,
      // An allow-listed IP zeroes IP+UA linkage (§7.2 ALLOW-LIST).
      kinds: new Set(link.matchedOn.filter((k) => !(ipAllowlisted && k === 'ip_ua'))),
      multiplier: ctx.ruleset.link_status_multipliers[link.status],
    }))
    .filter((w) => w.kinds.size > 0);
}

/** The link carrying `kinds` with the highest status multiplier (first one wins ties). */
function strongest(links: readonly WeightedLink[], ...kinds: IdentifierKind[]): WeightedLink | undefined {
  let best: WeightedLink | undefined;
  for (const w of links) {
    if (kinds.every((k) => w.kinds.has(k)) && (!best || w.multiplier > best.multiplier)) best = w;
  }
  return best;
}

function linkDetails(w: WeightedLink): Record<string, unknown> {
  return { linked_signup_id: w.link.signupId, linked_status: w.link.status };
}

export const linkageRules: RuleGroup = (ctx) => {
  const links = weigh(ctx);
  const out: Reason[] = [];
  if (links.length === 0) return out;

  for (const [kind, code] of SINGLE_KIND_RULES) {
    const w = strongest(links, kind);
    if (!w) continue;
    let factor = w.multiplier;
    if (kind === 'ip_ua' && ctx.signals.network.asnShared === true) factor *= ctx.ruleset.params.shared_asn_factor;
    const pts = scale(points(ctx, code), factor);
    if (pts > 0) out.push(reason(code, pts, linkDetails(w)));
  }

  // "Device is one thing": device id and fingerprint describe the same physical device, so take
  // the larger, plus a small bonus when both point at the same prior signup — never the sum.
  const dev = strongest(links, 'device_id');
  const fp = strongest(links, 'fingerprint');
  const devPts = dev ? scale(points(ctx, 'LINK_DEVICE_ID_EXPIRED_TRIAL'), dev.multiplier) : 0;
  const fpPts = fp ? scale(points(ctx, 'LINK_FINGERPRINT_EXPIRED_TRIAL'), fp.multiplier) : 0;
  if (dev && devPts > 0) {
    out.push(reason('LINK_DEVICE_ID_EXPIRED_TRIAL', devPts >= fpPts ? devPts : 0, linkDetails(dev)));
  }
  if (fp && fpPts > 0) {
    out.push(reason('LINK_FINGERPRINT_EXPIRED_TRIAL', fpPts > devPts ? fpPts : 0, linkDetails(fp)));
  }
  const both = strongest(links, 'device_id', 'fingerprint');
  if (both) {
    const pts = scale(points(ctx, 'LINK_DEVICE_BOTH'), both.multiplier);
    if (pts > 0) out.push(reason('LINK_DEVICE_BOTH', pts, linkDetails(both)));
  }

  // Independent corroboration: >= 2 identifier categories on the same prior signup.
  let multi: WeightedLink | undefined;
  for (const w of links) {
    const categories = new Set([...w.kinds].map((k) => KIND_CATEGORY[k]));
    if (categories.size >= 2 && (!multi || w.multiplier > multi.multiplier)) multi = w;
  }
  if (multi) {
    const pts = scale(points(ctx, 'LINK_MULTI_CATEGORY'), multi.multiplier);
    if (pts > 0) out.push(reason('LINK_MULTI_CATEGORY', pts, linkDetails(multi)));
  }

  // A single identity-grade match to an expired/abusive trial is near-certain the same person.
  const identity = links.find((w) => w.multiplier >= 1 && [...w.kinds].some((k) => IDENTITY_GRADE.has(k)));
  if (identity) out.push(reason('LINK_IDENTITY_GRADE', points(ctx, 'LINK_IDENTITY_GRADE'), linkDetails(identity)));

  // Serial behaviour: this signup is at least the third trial for the same person.
  const priorCycles = links.filter((w) => w.link.status === 'trial_expired' || w.link.status === 'confirmed_abuse');
  if (priorCycles.length >= ctx.ruleset.params.count_3plus_min_prior) {
    out.push(
      reason('LINK_COUNT_3PLUS', points(ctx, 'LINK_COUNT_3PLUS'), {
        linked_signup_ids: priorCycles.map((w) => w.link.signupId),
      }),
    );
  }

  // Mitigating: an existing paying customer opening a second workspace is not an abuser.
  const paying = links.find((w) => w.link.status === 'converted_to_paid');
  if (paying) out.push(reason('LINK_TO_PAYING_ACCOUNT', points(ctx, 'LINK_TO_PAYING_ACCOUNT'), linkDetails(paying)));

  return out;
};
