import { points, reason, type RuleGroup } from './context.ts';
import type { Reason } from '../types.ts';

export const deviceRules: RuleGroup = (ctx) => {
  const d = ctx.signals.device;
  const out: Reason[] = [];

  if (!d.sdkPresent) out.push(reason('DEVICE_SDK_ABSENT', points(ctx, 'DEVICE_SDK_ABSENT')));
  if (d.headless === true) out.push(reason('DEVICE_HEADLESS', points(ctx, 'DEVICE_HEADLESS')));
  if (d.uaPlatformMismatch === true) out.push(reason('DEVICE_UA_PLATFORM_MISMATCH', points(ctx, 'DEVICE_UA_PLATFORM_MISMATCH')));
  if (d.storageBlocked === true) out.push(reason('DEVICE_STORAGE_BLOCKED', points(ctx, 'DEVICE_STORAGE_BLOCKED')));
  if (d.idConflict) out.push(reason('DEVICE_ID_CONFLICT', points(ctx, 'DEVICE_ID_CONFLICT')));
  return out;
};
