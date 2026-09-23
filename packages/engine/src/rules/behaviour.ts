import { points, reason, type RuleGroup } from './context.ts';
import type { Reason } from '../types.ts';

/** Token checks (§8.4) and light timing checks. Timing only counts when the SDK actually ran. */
export const behaviourRules: RuleGroup = (ctx) => {
  const b = ctx.signals.behaviour;
  const out: Reason[] = [];

  if (b.tokenExpired) out.push(reason('BEHAVIOUR_TOKEN_EXPIRED', 0));
  if (b.tokenReplay) out.push(reason('BEHAVIOUR_TOKEN_REPLAY', points(ctx, 'BEHAVIOUR_TOKEN_REPLAY')));
  if (b.tokenInvalid) out.push(reason('BEHAVIOUR_TOKEN_INVALID', points(ctx, 'BEHAVIOUR_TOKEN_INVALID')));
  if (b.tokenIpMismatch) out.push(reason('BEHAVIOUR_TOKEN_IP_MISMATCH', points(ctx, 'BEHAVIOUR_TOKEN_IP_MISMATCH')));
  if (b.tokenUaMismatch) out.push(reason('BEHAVIOUR_TOKEN_UA_MISMATCH', points(ctx, 'BEHAVIOUR_TOKEN_UA_MISMATCH')));

  if (ctx.signals.device.sdkPresent) {
    if (b.timeToSubmitMs !== null && b.timeToSubmitMs < ctx.ruleset.params.fast_submit_ms) {
      out.push(reason('BEHAVIOUR_FAST_SUBMIT', points(ctx, 'BEHAVIOUR_FAST_SUBMIT'), { time_to_submit_ms: b.timeToSubmitMs }));
    }
    if (b.interaction === false) out.push(reason('BEHAVIOUR_NO_INTERACTION', points(ctx, 'BEHAVIOUR_NO_INTERACTION')));
  }
  return out;
};
