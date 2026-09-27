import { createHash } from 'node:crypto';
import { bindingHash, newId, signClientToken, TOKEN_TTL_SECONDS, verifyClientToken } from '@trialguard/crypto';
import { fingerprintComposite, isHeadless, uaPlatformMismatch } from '@trialguard/enrichment';
import { parseIp } from '@trialguard/linkage';
import { type Kv, type TenantContext } from '@trialguard/core';

/** Server-side record behind a client token (docs/08-client-token-spec.md §8.5). */
export interface PendingToken {
  tid: string;
  issuedAtMs: number;
  expiresAtMs: number;
  /** The SDK's device id. Held only for the token's short life so evaluate can return it. */
  deviceId: string | null;
  /** Fingerprint composite; raw components are discarded at issue time. */
  fingerprint: string | null;
  headless: boolean | null;
  uaPlatformMismatch: boolean | null;
  storageBlocked: boolean | null;
  timezone: string | null;
  ja4Hash: string | null;
  /**
   * IP family the token was issued to. Dual-stack users often reach the customer's site over one
   * family and the API over the other (Happy Eyeballs), so addresses are only compared within a
   * family — comparing across families would flag honest users.
   */
  ipVersion: 4 | 6 | null;
  sdkVersion: string;
}

export interface ClientSignalsBody {
  sdk_version: string;
  device_id: string;
  fingerprint_components: Record<string, unknown>;
  automation_markers?: {
    webdriver?: boolean;
    plugins_length?: number;
    languages_length?: number;
    ua_platform_mismatch?: boolean;
    bot_detected?: boolean;
  };
  page_loaded_at?: string;
  storage_available?: boolean;
}

const PENDING_TTL = TOKEN_TTL_SECONDS + 3600; // §8.5: unconsumed tokens kept until exp + 1 h
const CONSUMED_TTL = 24 * 3600; // §8.5: long enough to detect replays of a used token
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

const pendingKey = (tid: string) => `ct:${tid}`;
const consumedKey = (tid: string) => `ctc:${tid}`;
const interactionKey = (tid: string) => `cti:${tid}`;

function component(c: Record<string, unknown>, key: string): unknown {
  const v = c[key];
  return v && typeof v === 'object' && 'value' in v ? (v as { value: unknown }).value : v;
}

export async function issueClientToken(
  kv: Kv,
  tenant: TenantContext,
  body: ClientSignalsBody,
  request: { ip: string; userAgent: string; ja4: string | null },
  now: number,
): Promise<{ client_token: string; expires_at: string }> {
  const c = body.fingerprint_components;
  const webgl = component(c, 'webGlBasics') as { renderer?: string; rendererUnmasked?: string } | undefined;
  const platform = component(c, 'platform');
  const timezone = component(c, 'timezone');
  const markers = body.automation_markers;

  const tid = newId('ct');
  const issuedAtMs = now;
  const expiresAtMs = now + TOKEN_TTL_SECONDS * 1000;
  const pending: PendingToken = {
    tid,
    issuedAtMs,
    expiresAtMs,
    deviceId: isUuid(body.device_id) ? body.device_id.toLowerCase() : null,
    fingerprint: fingerprintComposite(c),
    headless: isHeadless({
      userAgent: request.userAgent,
      markers: markers
        ? { webdriver: markers.webdriver, botdBot: markers.bot_detected, pluginsLength: markers.plugins_length, languagesLength: markers.languages_length }
        : {},
      webglRenderer: webgl?.rendererUnmasked ?? webgl?.renderer ?? null,
    }),
    uaPlatformMismatch: uaPlatformMismatch(request.userAgent, typeof platform === 'string' ? platform : null) ?? markers?.ua_platform_mismatch ?? null,
    storageBlocked: body.storage_available === undefined ? null : !body.storage_available,
    timezone: typeof timezone === 'string' ? timezone : null,
    ja4Hash: request.ja4 ? createHash('sha256').update(request.ja4).digest('base64url').slice(0, 22) : null,
    ipVersion: parseIp(request.ip)?.version ?? null,
    sdkVersion: body.sdk_version,
  };
  await kv.set(pendingKey(tid), JSON.stringify(pending), PENDING_TTL);

  const prefix = parseIp(request.ip)?.prefix ?? request.ip;
  const token = signClientToken(
    {
      tid,
      ten: tenant.id,
      iat: Math.floor(issuedAtMs / 1000),
      exp: Math.floor(expiresAtMs / 1000),
      iph: bindingHash(tenant.salt, 'ip_prefix', prefix),
      uah: bindingHash(tenant.salt, 'ua', request.userAgent),
    },
    tenant.tokenSecret,
  );
  return { client_token: token, expires_at: new Date(expiresAtMs).toISOString() };
}

/** Marks the first user interaction. Invalid tokens are ignored silently (no oracle). */
export async function recordInteraction(kv: Kv, tenant: TenantContext, token: string): Promise<void> {
  const v = verifyClientToken(token, tenant.tokenSecret, tenant.id);
  if (!v.ok) return;
  await kv.set(interactionKey(v.payload.tid), '1', PENDING_TTL);
}

export type TokenOutcome =
  | { state: 'absent' }
  | { state: 'invalid'; error: 'malformed' | 'bad_signature' | 'wrong_tenant' }
  | { state: 'expired' }
  | { state: 'store_miss'; tid: string }
  | {
      state: 'valid';
      pending: PendingToken;
      replay: boolean;
      /** `null` when the issue-time and evaluate-time IPs are different families (not comparable). */
      ipMismatch: boolean | null;
      uaMismatch: boolean;
      interaction: boolean;
      timeToSubmitMs: number;
    };

/**
 * Verification at evaluate (§8.4). Nothing here throws on a bad token: every problem is an
 * outcome the engine scores, because the token is end-user controlled.
 * `consume: false` (dry runs) detects replay without marking the token used.
 */
export async function checkClientToken(
  kv: Kv,
  tenant: TenantContext,
  token: string | undefined,
  evaluateContext: { ip: string | null; userAgent: string | null },
  now: number,
  consume: boolean,
): Promise<TokenOutcome> {
  if (!token) return { state: 'absent' };
  const v = verifyClientToken(token, tenant.tokenSecret, tenant.id);
  if (!v.ok) return { state: 'invalid', error: v.error };
  const { payload } = v;
  if (now > payload.exp * 1000) return { state: 'expired' };

  let raw: string | null = null;
  try {
    raw = await kv.get(pendingKey(payload.tid));
  } catch {
    return { state: 'store_miss', tid: payload.tid };
  }
  if (!raw) return { state: 'store_miss', tid: payload.tid };

  let pending: PendingToken;
  try {
    pending = JSON.parse(raw) as PendingToken;
  } catch {
    return { state: 'store_miss', tid: payload.tid };
  }

  let replay = false;
  if (consume) {
    try {
      const setSuccess = await kv.setNx(consumedKey(payload.tid), String(now), CONSUMED_TTL);
      replay = !setSuccess;
    } catch {
      // Valkey error during setNx: fail closed on replay check so cache outages cannot bypass replay security
      replay = true;
    }
  } else {
    try {
      const consumed = await kv.get(consumedKey(payload.tid));
      replay = consumed !== null;
    } catch {
      replay = true;
    }
  }

  const evalIp = evaluateContext.ip ? parseIp(evaluateContext.ip) : null;
  const comparable = evalIp !== null && pending.ipVersion !== null && evalIp.version === pending.ipVersion;

  let interaction = false;
  try {
    interaction = (await kv.get(interactionKey(payload.tid))) !== null;
  } catch {
    interaction = false;
  }

  return {
    state: 'valid',
    pending,
    replay,
    ipMismatch: comparable ? bindingHash(tenant.salt, 'ip_prefix', evalIp.prefix) !== payload.iph : null,
    uaMismatch: evaluateContext.userAgent !== null && bindingHash(tenant.salt, 'ua', evaluateContext.userAgent) !== payload.uah,
    interaction,
    timeToSubmitMs: Math.max(0, now - pending.issuedAtMs),
  };
}
