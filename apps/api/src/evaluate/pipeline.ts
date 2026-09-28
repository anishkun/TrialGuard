import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { encryptField, newId } from '@trialguard/crypto';
import { securityEvents, signupIdentifiers, signups, usageDaily, withTenant, type Db } from '@trialguard/db';
import { CURRENT_RULESET_VERSION, decide, evaluate as runEngine, testInputFor, TEST_EMAIL_DOMAIN, type EngineResult, type Link, type Signals, type TestInput } from '@trialguard/engine';
import { geoTzMismatch, ipClassOf, isHeadless, type IpIntel, type IpIntelProvider, type MxResolver, type ReferenceData } from '@trialguard/enrichment';
import { identifiersFor, normaliseEmail, normalisePhone, parseIp, type StoredIdentifier } from '@trialguard/linkage';
import { ApiError } from '../errors.ts';
import { type Kv, type TenantContext } from '@trialguard/core';
import { instruments, timeStep } from '@trialguard/telemetry';
import { findLinks, type LinkageResult, type LinkedSignup } from './linkage.ts';
import { countEvaluation, overQuota } from './quota.ts';
import { checkClientToken, isUuid, type TokenOutcome } from './token.ts';
import { counters, incrementVelocity, readVelocity, type VelocityCounts } from './velocity.ts';

export interface EvaluateBody {
  email: string;
  ip?: string;
  user_agent?: string;
  client_token?: string;
  device_id_cookie?: string;
  external_user_id?: string;
  phone?: string;
  recovery_email?: string;
  payment_fingerprint?: string;
  trial_length_days?: number;
  dry_run?: boolean;
  metadata?: Record<string, string>;
}

export interface DomainAgeSource {
  /** `undefined` = not known yet, `null` = registry has no answer. Must not wait on the network. */
  cachedAgeDays(domain: string): Promise<number | null | undefined>;
}

export interface EvaluateDeps {
  db: Db;
  kv: Kv;
  reference: () => ReferenceData;
  ipIntel: () => IpIntelProvider;
  mx: MxResolver;
  /** Cache-only domain age (RDAP runs in the background; §9.4). */
  domainAge: DomainAgeSource;
  now: () => Date;
  log: { warn: (obj: object, msg: string) => void };
}

const IDEMPOTENCY_TTL = 24 * 3600;
const TEST_INPUTS_DOCS = 'https://docs.trialguard.dev/guides/test-mode/';
const short = (buf: Buffer) => buf.subarray(0, 8).toString('hex');

/**
 * `POST /v1/signups/evaluate` (docs/15-architecture.md §15.5):
 * auth → token → parallel enrichment → engine → decision → persist → counters → response.
 */
export async function evaluateSignup(
  deps: EvaluateDeps,
  tenant: TenantContext,
  body: EvaluateBody,
  idempotencyKey?: string,
): Promise<Record<string, unknown>> {
  const dryRun = body.dry_run === true;
  const idem = idempotencyKey && !dryRun ? await checkIdempotency(deps.kv, tenant.id, idempotencyKey, body) : null;
  if (idem?.response) return idem.response;

  const now = deps.now();
  const email = normaliseEmail(body.email);
  if (!email) throw new ApiError(400, 'invalid_email', 'email is not a valid address', 'email');
  const ip = body.ip ? parseIp(body.ip) : null;
  if (body.ip && !ip) throw new ApiError(400, 'invalid_ip', 'ip is not a valid IPv4 or IPv6 address', 'ip');
  const ua = body.user_agent?.trim() || null;
  const recovery = body.recovery_email ? normaliseEmail(body.recovery_email) : null;
  const phone = body.phone ? normalisePhone(body.phone) : null;

  // --- Documented test inputs (FR-7.4): test keys only; fixed signals, nothing linked or counted ---
  const testInput = tenant.mode === 'test' ? testInputFor(body.email) : undefined;
  if (testInput === null) {
    throw new ApiError(400, 'invalid_email', `No test input has this name. Use one listed at ${TEST_INPUTS_DOCS}, e.g. verify@${TEST_EMAIL_DOMAIN}`, 'email');
  }

  // --- Free-tier cap (§11.2): an unscored allow, never an error, and nothing is stored ---
  if (await overQuota(deps.kv, tenant, now)) {
    instruments().evaluations.add(1, { mode: tenant.mode, outcome: 'quota_exceeded' });
    return quotaExceeded(tenant, body, now);
  }

  // --- Client token (every problem is scored, never rejected: §8.4) ---
  const token = await checkClientToken(deps.kv, tenant, body.client_token, { ip: ip?.address ?? null, userAgent: ua }, now.getTime(), !dryRun);
  if (token.state === 'store_miss') deps.log.warn({ tenant: tenant.id, tid: token.tid }, 'client token missing from pending store');
  const pending = token.state === 'valid' ? token.pending : null;

  // --- Device id resolution (§8.9): the server-set cookie wins, the SDK id is linked too ---
  const cookieId = isUuid(body.device_id_cookie) ? body.device_id_cookie.toLowerCase() : null;
  const sdkId = pending?.deviceId ?? null;
  const conflict = cookieId !== null && sdkId !== null && cookieId !== sdkId;
  const deviceId = cookieId ?? sdkId ?? randomUUID();
  const deviceIdSource = conflict ? 'conflict' : cookieId && sdkId ? 'both' : cookieId ? 'cookie' : sdkId ? 'sdk' : 'none';

  const ipAllowlisted = ip !== null && tenant.allowlistIps.has(ip.address);
  const emailAllowlisted = isAllowlistedDomain(email.domain, body.email, tenant.allowlistDomains);

  const identifiers = identifiersFor(tenant.salt, {
    email,
    recoveryEmail: recovery,
    phone,
    paymentFingerprint: body.payment_fingerprint?.trim() || null,
    deviceId,
    secondaryDeviceId: conflict ? sdkId : null,
    fingerprint: pending?.fingerprint ?? null,
    ip: ip?.address ?? null,
    userAgent: ua,
  });
  const velocityCounters = counters(tenant.id, tenant.salt, {
    deviceId,
    fingerprint: pending?.fingerprint ?? null,
    ip: ip?.address ?? null,
    subnet: ip?.prefix ?? null,
    emailDomain: email.domain,
    ipAllowlisted,
  });

  // --- Parallel enrichment, each with its own timeout / degradation ---
  const ref = deps.reference();
  const domainClass = testInput ? { disposable: testInput.signals.email.disposable, freeProvider: testInput.signals.email.freeProvider } : ref.email.classify(email.domain);
  const [mxValid, domainAgeDays, intel, linkage, velocity] = testInput ? fixedEnrichment(testInput) : await Promise.all([
    domainClass.freeProvider ? Promise.resolve(true) : timeStep('mx', () => deps.mx.hasMx(email.domain)),
    domainClass.freeProvider || domainClass.disposable
      ? Promise.resolve(null)
      : timeStep('domain_age', () => deps.domainAge.cachedAgeDays(email.domain)).then((d) => d ?? null, () => null),
    ip ? timeStep('ip_intel', () => deps.ipIntel().lookup(ip.address)).catch((): IpIntel | null => null) : Promise.resolve(null),
    timeStep('linkage', () =>
      withTenant(deps.db, tenant.id, (tx) => findLinks(tx, tenant.id, identifiers, { hasSequenceSuffix: email.hasSequenceSuffix, now })),
    ),
    timeStep('velocity', () => readVelocity(deps.kv, velocityCounters)),
  ]);

  const signals: Signals = testInput?.signals ?? {
    email: {
      disposable: domainClass.disposable,
      freeProvider: domainClass.freeProvider,
      mxValid,
      domainAgeDays,
      plusAlias: email.plusAlias,
      sequentialMatch: linkage.sequentialMatch,
      allowlisted: emailAllowlisted,
    },
    network: {
      tor: intel?.tor ?? null,
      datacenter: intel?.datacenter ?? null,
      vpnProxy: intel?.vpnProxy ?? null,
      asnShared: intel ? intel.asnClass === 'mobile_carrier' || intel.asnClass === 'education' : null,
      geoTzMismatch: geoTzMismatch(intel?.country, pending?.timezone),
      allowlisted: ipAllowlisted,
    },
    device: {
      sdkPresent: token.state === 'valid',
      // Without the SDK the UA check still catches undisguised headless browsers.
      headless: pending ? pending.headless : ua ? isHeadless({ userAgent: ua }) : null,
      uaPlatformMismatch: pending?.uaPlatformMismatch ?? null,
      storageBlocked: pending?.storageBlocked ?? null,
      idConflict: conflict,
    },
    behaviour: behaviourSignals(token),
    velocity: {
      device24h: velocity.device24h,
      ip1h: velocity.ip1h,
      subnet24h: velocity.subnet24h,
      emailDomain1h: velocity.emailDomain1h,
    },
  };

  const engineLinks: Link[] = linkage.links.map((l) => ({ signupId: l.signupId, status: l.status, matchedOn: l.matchedOn }));
  const result = runEngine({
    signals,
    links: engineLinks,
    settings: {
      velocity: tenant.settings.velocity,
      ...(tenant.settings.sdk_absent_neutral && { pointOverrides: { DEVICE_SDK_ABSENT: 0 } }),
    },
  });
  const decision = decide({
    score: result.score,
    thresholds: tenant.settings.thresholds,
    shadowMode: tenant.settings.shadow_mode,
    enforcementEnabled: tenant.enforcement,
  });

  const signupId = dryRun ? null : newId('sg');
  const emailHash = identifiers.find((i) => i.kind === 'email_normalized')!.hash;
  const deviceHash = identifiers.find((i) => i.kind === 'device_id')?.hash;
  const fingerprintHash = identifiers.find((i) => i.kind === 'fingerprint')?.hash;
  const displaySignals = {
    email: {
      normalized_hash: short(emailHash),
      domain_class: domainClass.disposable ? 'disposable' : domainClass.freeProvider ? 'free' : result.reasons.some((r) => r.code === 'EMAIL_CORPORATE') ? 'corporate' : 'unknown',
      disposable: domainClass.disposable,
      plus_alias: signals.email.plusAlias,
      ...(mxValid !== null && { mx_valid: mxValid }),
      domain_age_days: domainAgeDays,
    },
    network: {
      ip_class: intel ? ipClassOf(intel) : 'unknown',
      asn: intel?.asn ?? null,
      asn_class: intel?.asnClass ?? 'unknown',
      country: intel?.country ?? null,
    },
    device: {
      sdk_present: signals.device.sdkPresent,
      ...(deviceHash && { device_id_hash: short(deviceHash) }),
      device_id_source: deviceIdSource,
      ...(fingerprintHash && { fingerprint_hash: short(fingerprintHash) }),
      ...(signals.device.headless !== null && { headless: signals.device.headless }),
      ...(signals.device.storageBlocked !== null && { storage_blocked: signals.device.storageBlocked }),
      ...(pending?.timezone && { timezone: pending.timezone }),
    },
    behaviour: testInput
      ? { ...(testInput.signals.behaviour.timeToSubmitMs !== null && { time_to_submit_ms: testInput.signals.behaviour.timeToSubmitMs }) }
      : token.state === 'valid'
        ? {
            time_to_submit_ms: token.timeToSubmitMs,
            token_age_ms: token.timeToSubmitMs,
            ...(token.ipMismatch !== null && { token_ip_match: !token.ipMismatch }),
          }
        : {},
    velocity: {
      ...(velocity.deviceIdCount !== null && { device_24h: velocity.device24h }),
      ...(velocity.ip1h !== null && { ip_1h: velocity.ip1h }),
      ...(velocity.subnet24h !== null && { subnet_24h: velocity.subnet24h }),
      ...(velocity.emailDomain1h !== null && { email_domain_1h: velocity.emailDomain1h }),
    },
  };

  const response = {
    signup_id: signupId,
    score: result.score,
    action: decision.action,
    recommended_action: decision.recommendedAction,
    shadow_mode: decision.shadowMode,
    thresholds: tenant.settings.thresholds,
    reasons: apiReasons(result),
    linked_signups: linkage.links.map(apiLinked),
    device_id: deviceId,
    signals: displaySignals,
    ruleset_version: result.rulesetVersion,
    evaluated_at: now.toISOString(),
  };

  instruments().evaluations.add(1, { mode: tenant.mode, outcome: decision.recommendedAction, dry_run: dryRun });

  const securityEvent =
    token.state === 'invalid' && token.error !== 'malformed' ? { kind: `client_token_${token.error}`, detail: {} } : null;

  if (dryRun) {
    if (securityEvent) await recordSecurityEvent(deps.db, tenant.id, securityEvent);
    return response;
  }

  await withTenant(deps.db, tenant.id, async (tx) => {
    const aad = (field: string) => `${signupId}:${field}`;
    await tx.insert(signups).values({
      id: signupId!,
      tenantId: tenant.id,
      trialEndsAt: new Date(now.getTime() + (body.trial_length_days ?? tenant.settings.default_trial_length_days) * 864e5),
      score: result.score,
      action: decision.action,
      recommendedAction: decision.recommendedAction,
      shadowMode: decision.shadowMode,
      reasons: result.reasons,
      linkedSignups: response.linked_signups,
      // Everything needed to re-score this signup under a future ruleset (§7.4), no raw PII.
      signals: {
        engine: signals,
        links: engineLinks,
        display: displaySignals,
        categories: result.categories,
        gate_applied: result.gateApplied,
        thresholds: tenant.settings.thresholds,
        ...(testInput && { test_input: testInput.name }),
      },
      rulesetVersion: result.rulesetVersion,
      emailEnc: encryptField(body.email.trim(), tenant.dek, aad('email')),
      ipEnc: ip ? encryptField(ip.address, tenant.dek, aad('ip')) : null,
      uaEnc: ua ? encryptField(ua, tenant.dek, aad('ua')) : null,
      rawPurgeAt: new Date(now.getTime() + tenant.settings.retention_days * 864e5),
      externalUserId: body.external_user_id ?? null,
      metadata: body.metadata ?? {},
      ja4Hash: pending?.ja4Hash ?? null,
      idempotencyKey: idempotencyKey ?? null,
      requestHash: idem?.requestHash ?? null,
      createdAt: now,
    });
    // A test input's identifiers are not stored, so later real test signups never link to it.
    const unique = testInput ? [] : dedupe(identifiers);
    if (unique.length) {
      await tx.insert(signupIdentifiers).values(unique.map((i) => ({ tenantId: tenant.id, kind: i.kind, hash: i.hash, signupId: signupId! })));
    }
    if (securityEvent) await tx.insert(securityEvents).values({ id: newId('se'), tenantId: tenant.id, ...securityEvent });
    await tx.execute(sql`
      update tenants set
        evaluations_this_period = case when period_reset_at <= now() then 1 else evaluations_this_period + 1 end,
        period_reset_at = case when period_reset_at <= now() then date_trunc('month', now()) + interval '1 month' else period_reset_at end
      where id = ${tenant.id}`);
    // Per-day usage, reported to Stripe by the worker for overage billing (§11.4).
    await tx
      .insert(usageDaily)
      .values({ tenantId: tenant.id, day: now.toISOString().slice(0, 10), evaluations: 1 })
      .onConflictDoUpdate({ target: [usageDaily.tenantId, usageDaily.day], set: { evaluations: sql`${usageDaily.evaluations} + 1` } });
  }).catch((err: unknown) => {
    if (idempotencyKey && String((err as { message?: string }).message ?? err).includes('idempotency_key')) {
      throw new ApiError(409, 'idempotency_conflict', 'A request with this Idempotency-Key is already being processed');
    }
    throw err;
  });

  // Counters and the idempotency cache are best-effort: a Valkey hiccup must not fail a signup.
  if (!testInput) await incrementVelocity(deps.kv, velocityCounters).catch((err) => deps.log.warn({ err }, 'velocity increment failed'));
  await countEvaluation(deps.kv, tenant, now).catch((err) => deps.log.warn({ err }, 'quota increment failed'));
  if (idem) {
    await deps.kv
      .set(`idem:${tenant.id}:${idempotencyKey}`, JSON.stringify({ requestHash: idem.requestHash, response }), IDEMPOTENCY_TTL)
      .catch(() => {});
  }
  return response;
}

/** The over-cap response: same shape as a scored one, `score: null` and `quota_exceeded: true`. */
function quotaExceeded(tenant: TenantContext, body: EvaluateBody, now: Date): Record<string, unknown> {
  const { shadowMode } = decide({ score: 0, thresholds: tenant.settings.thresholds, shadowMode: tenant.settings.shadow_mode, enforcementEnabled: tenant.enforcement });
  return {
    signup_id: null,
    score: null,
    action: 'allow',
    recommended_action: 'allow',
    shadow_mode: shadowMode,
    thresholds: tenant.settings.thresholds,
    reasons: [],
    linked_signups: [],
    // Keep the durable device cookie alive so linkage resumes once scoring does.
    device_id: isUuid(body.device_id_cookie) ? body.device_id_cookie.toLowerCase() : randomUUID(),
    signals: {},
    ruleset_version: CURRENT_RULESET_VERSION,
    evaluated_at: now.toISOString(),
    quota_exceeded: true,
  };
}

/** What enrichment would have returned for a test input: no lookups, no links, fixed counts. */
function fixedEnrichment(t: TestInput): [boolean | null, number | null, IpIntel, LinkageResult, VelocityCounts] {
  const { email, network, velocity } = t.signals;
  const intel: IpIntel = { asn: null, asnOrg: null, asnClass: 'unknown', country: null, tor: network.tor, datacenter: network.datacenter, vpnProxy: network.vpnProxy };
  return [email.mxValid, email.domainAgeDays, intel, { links: [], sequentialMatch: false }, { ...velocity, deviceIdCount: velocity.device24h, fingerprintCount: null }];
}

function behaviourSignals(token: TokenOutcome): Signals['behaviour'] {
  const base = { tokenExpired: false, tokenReplay: false, tokenInvalid: false, tokenIpMismatch: false, tokenUaMismatch: false, timeToSubmitMs: null, interaction: null };
  switch (token.state) {
    case 'invalid':
      return { ...base, tokenInvalid: true };
    case 'expired':
      return { ...base, tokenExpired: true };
    case 'valid':
      return {
        ...base,
        tokenReplay: token.replay,
        tokenIpMismatch: token.ipMismatch === true,
        tokenUaMismatch: token.uaMismatch,
        timeToSubmitMs: token.timeToSubmitMs,
        interaction: token.interaction,
      };
    default:
      return base;
  }
}

function isAllowlistedDomain(canonical: string, rawEmail: string, list: ReadonlySet<string>): boolean {
  if (list.size === 0) return false;
  const raw = rawEmail.trim().toLowerCase().split('@').pop() ?? '';
  for (const d of [canonical, raw]) {
    for (let x = d; x.includes('.'); x = x.slice(x.indexOf('.') + 1)) if (list.has(x)) return true;
  }
  return false;
}

function dedupe(ids: StoredIdentifier[]): StoredIdentifier[] {
  const seen = new Set<string>();
  return ids.filter((i) => {
    const k = `${i.kind}:${i.hash.toString('hex')}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
}

export function apiReasons(result: Pick<EngineResult, 'reasons'>) {
  return result.reasons.map((r) => ({ code: r.code, points: r.points, message: r.message, ...(r.details && { details: r.details }) }));
}

function apiLinked(l: LinkedSignup) {
  return {
    signup_id: l.signupId,
    ...(l.externalUserId && { external_user_id: l.externalUserId }),
    created_at: l.createdAt.toISOString(),
    status: l.status,
    matched_on: l.matchedOn,
  };
}

async function recordSecurityEvent(db: Db, tenantId: string, e: { kind: string; detail: Record<string, unknown> }) {
  await withTenant(db, tenantId, (tx) => tx.insert(securityEvents).values({ id: newId('se'), tenantId, ...e }));
}

async function checkIdempotency(
  kv: Kv,
  tenantId: string,
  key: string,
  body: EvaluateBody,
): Promise<{ requestHash: string; response: Record<string, unknown> | null }> {
  const requestHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const cached = await kv.get(`idem:${tenantId}:${key}`).catch(() => null);
  if (!cached) return { requestHash, response: null };
  const parsed = JSON.parse(cached) as { requestHash: string; response: Record<string, unknown> };
  if (parsed.requestHash !== requestHash) {
    throw new ApiError(409, 'idempotency_conflict', 'Idempotency-Key was reused with a different request body');
  }
  return { requestHash, response: parsed.response as Record<string, unknown> };
}
