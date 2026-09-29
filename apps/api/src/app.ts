import cors from '@fastify/cors';
import rateLimit, { type RateLimitPluginOptions } from '@fastify/rate-limit';
import { and, eq, inArray, sql } from 'drizzle-orm';
import Fastify, { type FastifyInstance, type FastifyRequest, type FastifyServerOptions } from 'fastify';
import { newId } from '@trialguard/crypto';
import { feedback, signupIdentifiers, signups, tenants, withTenant, type Db } from '@trialguard/db';
import type { IpIntelProvider, MxResolver, ReferenceData } from '@trialguard/enrichment';
import { hashIdentifier, normaliseEmail } from '@trialguard/linkage';
import { ApiError, notFound } from './errors.ts';
import { evaluateSignup, type DomainAgeSource, type EvaluateBody } from './evaluate/pipeline.ts';
import { issueClientToken, recordInteraction, type ClientSignalsBody } from './evaluate/token.ts';
import { type Kv, parseSettings, PLAN_FEATURES, SettingsPatchSchema, type Tenancy, type TenantContext } from '@trialguard/core';
import { inSpan, instruments, reportError } from '@trialguard/telemetry';
import { loadContract } from './openapi.ts';
import { signupRecord } from './records.ts';
import { NEVER_SHED, type Shedder } from './shedding.ts';

export interface AppDeps {
  db: Db;
  kv: Kv;
  tenancy: Tenancy;
  reference: () => ReferenceData;
  ipIntel: () => IpIntelProvider;
  mx: MxResolver;
  domainAge: DomainAgeSource;
  now?: () => Date;
  logger?: boolean | object;
  /** Proxy hops to trust for the client IP (production: 2, CloudFront + load balancer). */
  trustProxy?: boolean | number;
  rateLimits?: { evaluatePerMinute: number; clientTokensPerIpPerMinute: number };
  /** Valkey for rate-limit counters, shared by every API task. Unset: per-process (dev, tests). */
  rateLimitRedis?: RateLimitPluginOptions['redis'];
  /** Refuses a share of scoring requests when the process falls behind. Unset: never sheds. */
  shedder?: Shedder;
}

type KeyScope = 'secret' | 'publishable';

declare module 'fastify' {
  interface FastifyRequest {
    tenant: TenantContext;
  }
  interface FastifyContextConfig {
    auth?: KeyScope;
    /** A scoring endpoint: shed under overload (the SDKs fail open on it). */
    shed?: boolean;
  }
}

const STATUS_OUTCOMES = new Set(['confirmed_abuse', 'confirmed_legit', 'converted_to_paid', 'trial_expired', 'trial_active']);

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const now = deps.now ?? (() => new Date());
  const app = Fastify({
    logger: deps.logger ?? false,
    trustProxy: (deps.trustProxy ?? false) as FastifyServerOptions['trustProxy'],
    genReqId: () => newId('req'),
    bodyLimit: 256 * 1024,
    ajv: { customOptions: { strict: false, removeAdditional: false, coerceTypes: false } },
  });

  const contract = loadContract();
  for (const schema of contract.components) app.addSchema(schema);

  app.decorateRequest('tenant', null as unknown as TenantContext);

  // --- Errors: every error body matches api/openapi.yaml `Error` ---
  app.setErrorHandler((err, req, reply) => {
    const requestId = req.id;
    if (err instanceof ApiError) {
      return reply.status(err.statusCode).send({ error: { code: err.code, message: err.message, ...(err.param && { param: err.param }), request_id: requestId } });
    }
    const e = err as { validation?: Array<{ instancePath?: string; params?: { missingProperty?: string } }>; statusCode?: number; message: string };
    if (e.validation) {
      const first = e.validation[0];
      const param = first?.params?.missingProperty ?? first?.instancePath?.replace(/^\//, '').replaceAll('/', '.') ?? undefined;
      return reply.status(400).send({ error: { code: 'invalid_request', message: e.message, ...(param && { param }), request_id: requestId } });
    }
    if (e.statusCode === 429) {
      return reply.status(429).send({ error: { code: 'rate_limited', message: 'Rate limit exceeded', request_id: requestId } });
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.status(e.statusCode).send({ error: { code: 'invalid_request', message: e.message, request_id: requestId } });
    }
    req.log.error({ err }, 'unhandled error');
    reportError(err, { route: req.routeOptions.url ?? 'unmatched' });
    return reply.status(500).send({ error: { code: 'internal_error', message: 'Unexpected error. Fail open on the client.', request_id: requestId } });
  });

  // --- Metrics: latency by route template (never the raw URL: it carries signup ids) ---
  app.addHook('onResponse', async (req, reply) => {
    instruments().httpDuration.record(reply.elapsedTime, { route: req.routeOptions.url ?? 'unmatched', method: req.method, status: reply.statusCode });
  });

  // --- Load shedding, before any work (src/shedding.ts) ---
  const shedder = deps.shedder ?? NEVER_SHED;
  app.addHook('onRequest', async (req, reply) => {
    if (!req.routeOptions.config.shed || req.method === 'OPTIONS') return;
    // The client gave up while this waited in the queue: nobody will read the answer.
    if (req.raw.socket?.destroyed) {
      instruments().shed.add(1, { reason: 'client_gone' });
      return reply.hijack();
    }
    if (shedder.shouldShed()) {
      instruments().shed.add(1, { reason: 'overloaded' });
      reply.header('retry-after', '1');
      throw new ApiError(503, 'overloaded', 'Temporarily overloaded. Fail open on the client and do not retry.');
    }
  });

  // --- Auth: bearer API key → tenant context. Scope per route (NFR-3.2) ---
  app.addHook('onRequest', async (req) => {
    const scope = req.routeOptions.config.auth;
    if (!scope || req.method === 'OPTIONS') return;
    const header = req.headers.authorization ?? '';
    const presented = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const key = presented ? await deps.tenancy.resolveKey(presented) : null;
    if (!key) throw new ApiError(401, 'unauthorized', 'Missing, invalid or revoked API key');
    if (key.kind !== scope) {
      throw new ApiError(401, 'key_scope_insufficient', scope === 'secret' ? 'This endpoint needs a secret key (tg_sk_…)' : 'This endpoint needs a publishable key (tg_pk_…)');
    }
    req.tenant = await deps.tenancy.context(key.tenantId);
  });

  // With Valkey, every API task counts against the same limit; if Valkey fails, requests pass.
  await app.register(rateLimit, {
    global: false,
    ...(deps.rateLimitRedis && { redis: deps.rateLimitRedis, nameSpace: 'rl:', skipOnError: true }),
  });
  const limits = deps.rateLimits ?? { evaluatePerMinute: 12_000, clientTokensPerIpPerMinute: 30 };
  const perTenant = (req: FastifyRequest) => req.tenant?.id ?? req.ip;

  // The dashboard's onboarding checklist ticks "SDK installed" off this. Written once per tenant
  // and remembered per process, so the browser endpoint does no database write after the first.
  const firstTokenMarked = new Set<string>();
  const markFirstClientToken = (tenantId: string) => {
    if (firstTokenMarked.has(tenantId)) return;
    firstTokenMarked.add(tenantId);
    withTenant(deps.db, tenantId, (tx) =>
      tx.execute(sql`update tenants set first_client_token_at = now() where id = ${tenantId} and first_client_token_at is null`),
    ).catch((err) => {
      firstTokenMarked.delete(tenantId);
      app.log.warn({ err, tenant: tenantId }, 'could not record the first client token');
    });
  };

  // --- Browser-facing endpoints (publishable key, CORS) ---
  await app.register(
    async (browser) => {
      await browser.register(cors, { origin: true, methods: ['POST'], allowedHeaders: ['Authorization', 'Content-Type'], maxAge: 86400 });

      browser.post<{ Body: ClientSignalsBody }>(
        '/v1/client-tokens',
        {
          schema: { body: { $ref: 'ClientSignals#' } },
          config: { auth: 'publishable', shed: true, rateLimit: { max: limits.clientTokensPerIpPerMinute, timeWindow: 60_000, keyGenerator: (r) => r.ip } },
        },
        async (req) => {
          const ja4 = req.headers['cloudfront-viewer-ja4-fingerprint'];
          const issued = await issueClientToken(
            deps.kv,
            req.tenant,
            req.body,
            { ip: req.ip, userAgent: req.headers['user-agent'] ?? '', ja4: typeof ja4 === 'string' ? ja4 : null },
            now().getTime(),
          );
          markFirstClientToken(req.tenant.id);
          return issued;
        },
      );

      browser.post<{ Body: { client_token: string } }>(
        '/v1/client-tokens/interaction',
        {
          schema: { body: contract.bodies.recordClientInteraction },
          config: { auth: 'publishable', shed: true, rateLimit: { max: limits.clientTokensPerIpPerMinute * 2, timeWindow: 60_000, keyGenerator: (r) => r.ip } },
        },
        async (req, reply) => {
          await recordInteraction(deps.kv, req.tenant, req.body.client_token);
          return reply.status(204).send();
        },
      );
    },
  );

  // --- Server-side endpoints (secret key) ---
  const evalDeps = { db: deps.db, kv: deps.kv, reference: deps.reference, ipIntel: deps.ipIntel, mx: deps.mx, domainAge: deps.domainAge, now, log: app.log };

  app.post<{ Body: EvaluateBody; Headers: { 'idempotency-key'?: string } }>(
    '/v1/signups/evaluate',
    {
      schema: { body: { $ref: 'EvaluateRequest#' } },
      config: { auth: 'secret', shed: true, rateLimit: { max: limits.evaluatePerMinute, timeWindow: 60_000, keyGenerator: perTenant } },
    },
    async (req, reply) => {
      const key = req.headers['idempotency-key'];
      if (key !== undefined && (key.length === 0 || key.length > 255)) {
        throw new ApiError(400, 'invalid_request', 'Idempotency-Key must be 1–255 characters', 'Idempotency-Key');
      }
      const result = await inSpan('evaluate', { 'tg.mode': req.tenant.mode }, () => evaluateSignup(evalDeps, req.tenant, req.body, key));
      if (result.quota_exceeded) reply.header('TrialGuard-Warning', 'quota_exceeded');
      return result;
    },
  );

  app.get<{ Params: { signup_id: string } }>('/v1/signups/:signup_id', { config: { auth: 'secret' } }, async (req) => {
    const record = await withTenant(deps.db, req.tenant.id, (tx) => signupRecord(tx, req.params.signup_id, now()));
    if (!record) throw notFound();
    return record;
  });

  app.delete<{ Params: { signup_id: string } }>('/v1/signups/:signup_id', { config: { auth: 'secret' } }, async (req, reply) => {
    const deleted = await withTenant(deps.db, req.tenant.id, (tx) => tx.delete(signups).where(eq(signups.id, req.params.signup_id)).returning({ id: signups.id }));
    if (deleted.length === 0) throw notFound();
    return reply.status(204).send();
  });

  app.post<{ Params: { signup_id: string }; Body: { outcome: string; note?: string; source?: 'api' | 'dashboard' | 'automated' } }>(
    '/v1/signups/:signup_id/feedback',
    { schema: { body: { $ref: 'FeedbackRequest#' } }, config: { auth: 'secret' } },
    async (req) => {
      const { outcome, note, source } = req.body;
      const record = await withTenant(deps.db, req.tenant.id, async (tx) => {
        const [row] = await tx.select({ id: signups.id }).from(signups).where(eq(signups.id, req.params.signup_id));
        if (!row) return null;
        await tx.insert(feedback).values({ id: newId('fb'), tenantId: req.tenant.id, signupId: row.id, outcome, note: note ?? null, source: source ?? 'api', recordedAt: now() });
        // verification_* outcomes are recorded alongside status, never replacing it.
        if (STATUS_OUTCOMES.has(outcome)) {
          await tx.update(signups).set({ status: outcome as 'trial_active' }).where(eq(signups.id, row.id));
        }
        return signupRecord(tx, row.id, now());
      });
      if (!record) throw notFound();
      return record;
    },
  );

  app.post<{ Body: { email: string } }>(
    '/v1/signups/delete-by-email',
    { schema: { body: contract.bodies.deleteSignupsByEmail }, config: { auth: 'secret' } },
    async (req) => {
      const email = normaliseEmail(req.body.email);
      if (!email) throw new ApiError(400, 'invalid_email', 'email is not a valid address', 'email');
      const hash = hashIdentifier(req.tenant.salt, 'email_normalized', email.normalized);
      const ids = await withTenant(deps.db, req.tenant.id, async (tx) => {
        const matches = await tx
          .select({ id: signupIdentifiers.signupId })
          .from(signupIdentifiers)
          .where(and(eq(signupIdentifiers.tenantId, req.tenant.id), eq(signupIdentifiers.kind, 'email_normalized'), eq(signupIdentifiers.hash, hash)));
        const unique = [...new Set(matches.map((m) => m.id))];
        if (unique.length) await tx.delete(signups).where(inArray(signups.id, unique));
        return unique;
      });
      return { deleted_count: ids.length, deleted_signup_ids: ids };
    },
  );

  app.get('/v1/settings', { config: { auth: 'secret' } }, async (req) => req.tenant.settings);

  app.patch<{ Body: unknown }>('/v1/settings', { schema: { body: { $ref: 'SettingsUpdate#' } }, config: { auth: 'secret' } }, async (req) => {
    const patch = SettingsPatchSchema.safeParse(req.body);
    if (!patch.success) {
      const issue = patch.error.issues[0];
      throw new ApiError(400, 'invalid_request', issue?.message ?? 'invalid settings', issue?.path.join('.'));
    }
    const features = PLAN_FEATURES[req.tenant.plan];
    if ((patch.data.allowlist_email_domains?.length || patch.data.allowlist_ip_ranges?.length) && !features.allowlists) {
      throw new ApiError(400, 'invalid_request', 'Allow-lists are available on the Starter plan and above', 'allowlist_ip_ranges');
    }
    if (patch.data.retention_days && patch.data.retention_days > features.maxRetentionDays) {
      throw new ApiError(400, 'invalid_request', `Your plan allows at most ${features.maxRetentionDays} days of raw-data retention`, 'retention_days');
    }
    const merged = parseSettings({
      ...req.tenant.settings,
      ...patch.data,
      velocity: { ...req.tenant.settings.velocity, ...patch.data.velocity },
    });
    await withTenant(deps.db, req.tenant.id, (tx) => tx.update(tenants).set({ settings: merged }).where(eq(tenants.id, req.tenant.id)));
    deps.tenancy.invalidate(req.tenant.id);
    return merged;
  });

  // --- Health (no auth): list staleness is part of health (§9.9) ---
  app.get('/health', async (_req, reply) => {
    const ref = deps.reference();
    const [dbOk, kvOk] = await Promise.all([
      deps.db.execute(sql`select 1`).then(() => true, () => false),
      deps.kv.ping(),
    ]);
    const ok = dbOk && kvOk;
    return reply.status(ok ? 200 : 503).send({
      status: ok ? (ref.stale.length ? 'degraded' : 'ok') : 'unavailable',
      db: dbOk,
      kv: kvOk,
      reference: { counts: ref.counts, stale: ref.stale, updated: Object.fromEntries(Object.entries(ref.manifest).map(([f, m]) => [f, m.updatedAt])) },
    });
  });

  return app;
}
