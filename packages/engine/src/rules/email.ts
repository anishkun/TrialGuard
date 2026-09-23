import { points, reason, type RuleGroup } from './context.ts';
import type { Reason } from '../types.ts';

export const emailRules: RuleGroup = (ctx) => {
  const e = ctx.signals.email;
  const p = ctx.ruleset.params;
  const out: Reason[] = [];

  if (e.disposable) out.push(reason('EMAIL_DISPOSABLE', points(ctx, 'EMAIL_DISPOSABLE')));
  if (e.mxValid === false) out.push(reason('EMAIL_NO_MX', points(ctx, 'EMAIL_NO_MX')));
  // Skipped for well-known providers: their domains are decades old, and a lookup failure must not fire it.
  if (!e.freeProvider && e.domainAgeDays !== null && e.domainAgeDays < p.email_domain_new_max_days) {
    out.push(reason('EMAIL_DOMAIN_NEW', points(ctx, 'EMAIL_DOMAIN_NEW'), { domain_age_days: e.domainAgeDays }));
  }
  if (e.sequentialMatch) out.push(reason('EMAIL_PATTERN_SEQUENTIAL', points(ctx, 'EMAIL_PATTERN_SEQUENTIAL')));
  if (e.plusAlias) out.push(reason('EMAIL_PLUS_ALIAS', points(ctx, 'EMAIL_PLUS_ALIAS')));
  if (e.freeProvider) out.push(reason('EMAIL_FREE_PROVIDER', points(ctx, 'EMAIL_FREE_PROVIDER')));

  // Mitigating: corporate identities are expensive to fake at scale. Needs a *known* old domain.
  if (
    !e.freeProvider &&
    !e.disposable &&
    e.mxValid === true &&
    e.domainAgeDays !== null &&
    e.domainAgeDays > p.email_corporate_min_age_days
  ) {
    out.push(reason('EMAIL_CORPORATE', points(ctx, 'EMAIL_CORPORATE')));
  }
  return out;
};
