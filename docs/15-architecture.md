# 15. Architecture & Tech Stack

**Status:** decision draft, 23 September 2026. Licences and vendor features were checked on that date (sources in §15.17). What was actually built, and where it deviates from this plan, is in §15.16. This is the first document that is **not** stack-agnostic. It turns the scope (§3), requirements (§4), rule catalogue (§7), client-token spec (§8), data sources (§9), pricing gates (§11) and signal set (§14.4) into concrete components.

**Guiding constraints**

1. **Two engineers, 10–14 weeks** to design-partner release (§5.1.3). Boring, well-documented components only.
2. **Reuse over build.** If a maintained open-source project with a permissive licence already does the job, use it. We build only what is specific to TrialGuard: the rule engine, linkage, the token, and the glue.
3. **No AGPL, SSPL or BSL code in anything we ship** (API, SDKs, dashboard). Copyleft-by-network licences would leak into the customer's integration or force us to open the service.
4. **Designed to grow without a rewrite.** The MVP is a modular monolith whose module boundaries match the later split points (§15.11).
5. **Latency and failure contract.** `evaluate` must hit p95 < 300 ms at 100 rps per tenant (NFR-1.1, NFR-1.4). Every external lookup has a timeout and degrades to `unknown` (NFR-1.2). The server SDKs fail open (NFR-2.2).

---

## 15.1 Decisions at a glance

| Layer | Choice |
|---|---|
| Language | **TypeScript on Node.js 22 LTS** everywhere except the Python SDK |
| Repo | Monorepo: **pnpm workspaces + Turborepo** |
| Architecture style | **Modular monolith:** one API service (horizontally scaled, no state of its own), one background worker, one dashboard |
| API framework | **Fastify** with Ajv request/response validation generated from `api/openapi.yaml` |
| Database | **PostgreSQL 16** with **row-level security** per tenant; **Drizzle ORM** + drizzle-kit migrations |
| Cache / counters / token store | **Valkey** (BSD-licensed Redis fork), API-compatible with every Redis client |
| Jobs | **BullMQ** on Valkey |
| Browser SDK | Our own thin SDK over **`@fingerprintjs/fingerprintjs` v5 (MIT)** components and **`@fingerprintjs/botd` (MIT)**; bundled with **tsup** |
| Rule engine | **Built in-house:** pure TS functions + a versioned YAML ruleset validated with **Zod** |
| IP data | **IPinfo Lite** (free, country + ASN) + **X4BNet lists_vpn** + cloud ranges + Tor list + **one paid VPN/proxy vendor** (bake-off, §9.1) |
| Email data | `disposable-email-domains` + `disposable/disposable` + `mailchecker` lists, a curated free-provider list, DNS MX, RDAP (with `tldts` for the public suffix list) |
| TLS fingerprint | **CloudFront JA4 header** (free) in front of `/v1/client-tokens` |
| Dashboard | **Next.js** + **shadcn/ui** + **TanStack Table** + **Recharts** |
| Dashboard auth | **Better Auth** (MIT, self-hosted) with the organization plugin |
| Billing | **Stripe Billing** (usage meters, Checkout, Customer Portal) |
| Docs | **Astro Starlight** + **Scalar** API reference from `openapi.yaml` |
| Server SDKs | Generated types (**openapi-typescript**, **datamodel-code-generator**) + thin hand-written clients (fetch / **httpx**) |
| Hosting | **AWS `eu-central-1`**: ECS Fargate, RDS PostgreSQL, ElastiCache (Valkey), KMS, S3, CloudFront |
| IaC / CI | **OpenTofu** + **GitHub Actions** |
| Observability | **pino** logs + **OpenTelemetry** → Grafana stack; **GlitchTip** (or Sentry) for errors, PII scrubbed |
| Testing | **Vitest**, **Testcontainers**, **Playwright**, **Schemathesis**, **Spectral**, **k6**, **size-limit** |

### Why TypeScript and not Go or Python

- The browser SDK, the Node SDK and the dashboard must be JavaScript/TypeScript anyway. With one language, the engine, the OpenAPI-generated types and the S1–S19 fixtures are shared by the API, the dashboard (rule explanations, "what-if" re-scoring) and the SDK tests.
- The hot path is I/O-bound: a Postgres query, a Valkey round-trip and cached lookups. Node's event loop handles that comfortably inside the 300 ms budget. The CPU work (HMAC, a few hundred rule evaluations) is microseconds.
- Go would be faster per core, but it costs a second language on a two-person team. If one module ever becomes CPU-bound (fuzzy fingerprint matching in v2 is the likely candidate), it can move to its own service in Go or Rust behind the same interface.

### Why a modular monolith

Microservices would give us independent deploys and scaling that we don't need at 5 tenants, and cost a network hop in a 300 ms budget. A monolith with enforced module boundaries (each module exports an interface; lint rules forbid reaching into another module's internals) keeps the later split cheap.

---

## 15.2 Component diagram

```
                         ┌──────────────────────── AWS eu-central-1 ────────────────────────┐
 End-user browser        │                                                                   │
 ┌───────────────┐       │  CloudFront                                                       │
 │ Customer page │──SDK──┼─► js.trialguard.dev  (S3: trialguard.js)                          │
 │ + SDK         │       │                                                                   │
 │               │──POST─┼─► api.trialguard.dev ──(adds CloudFront-Viewer-JA4-Fingerprint)─┐ │
 └───────────────┘ /v1/client-tokens                                                     │ │
                         │                                                                ▼ │
 Customer backend        │   ┌───────────────── ECS Fargate ─────────────────┐              │
 ┌───────────────┐ POST  │   │  apps/api  (Fastify, N tasks, no local state) │◄─────────────┘
 │ Node / Python │──/v1/─┼──►│   ├─ tenancy   (API keys, RLS session)        │
 │ server SDK    │evaluate   │   ├─ token     (HMAC, claim, bind checks)     │
 └───────────────┘       │   │   ├─ enrichment(email, IP, MX, RDAP cache)    │──► IP vendor API
                         │   │   ├─ linkage   (identifier lookups)           │    (150 ms, cached)
 Dashboard users         │   │   ├─ velocity  (counters)                     │
 ┌───────────────┐       │   │   ├─ engine    (pure rules, YAML ruleset)     │
 │ Browser       │──────►│   │   ├─ billing   (quota, flags, Stripe meters)  │
 └───────────────┘       │   │   └─ internal routes for dashboard            │
                         │   ├───────────────────────────────────────────────┤
                         │   │  apps/dashboard (Next.js + Better Auth)       │──► internal API
                         │   ├───────────────────────────────────────────────┤
                         │   │  apps/worker (BullMQ)                         │──► RDAP, list
                         │   │   list refresh · RDAP · retention purge ·     │    upstreams,
                         │   │   usage → Stripe · deletion fan-out           │    Stripe
                         │   └───────────────────────────────────────────────┘
                         │        │                  │                │
                         │        ▼                  ▼                ▼
                         │   RDS PostgreSQL     ElastiCache        KMS (tenant salts,
                         │   (RLS, PITR)        Valkey             token secrets, PII DEKs)
                         └───────────────────────────────────────────────────────────────────┘
```

Reference data (IPinfo Lite MMDB, VPN/datacenter ranges, Tor exits, disposable lists) is downloaded by the worker to S3, then **loaded into each API task's memory** on start and on a refresh signal. Lookups are in-process and take microseconds. NFR-6.4 (refresh with no downtime) holds because each task swaps its in-memory set atomically.

---

## 15.3 Repository layout

```
apps/
  api/               Fastify service: /v1 public API + /internal dashboard routes
  worker/            BullMQ processors and schedules
  dashboard/         Next.js app
  docs/              Astro Starlight site + Scalar API reference
packages/
  contracts/         Types generated from api/openapi.yaml (openapi-typescript)
  engine/            Rules, ruleset YAML, Zod schema, S1–S19 fixtures
  enrichment/        EmailClassifier, IpIntelProvider, MxResolver, RdapClient (interfaces + impls + fakes)
  linkage/           Identifier hashing, normalisation, linkage queries
  db/                Drizzle schema, migrations, RLS policies, tenant-scoped client
  crypto/            HMAC, envelope encryption, KMS adapter (+ local fake)
  sdk-browser/       tg.js (npm + CDN build)
  sdk-node/          @trialguard/node
sdks/
  python/            trialguard (PyPI)
infra/               OpenTofu modules
api/openapi.yaml     Unchanged: the contract stays the source of truth
```

`api/openapi.yaml` stays the single source of truth. CI regenerates `packages/contracts` and the Python models from it and fails if the generated output differs from what's committed.

---

## 15.4 Signal → component map

Each MVP signal from §14.4, with where it comes from and what we reuse.

| Signal (§14.4) | Collected by | Reused component | Built in-house |
|---|---|---|---|
| Email normalised hash, plus/dot/alias | API `linkage` | none (see §15.16: the `free-email-domains` list turned out to include disposable providers) | Per-provider normalisation table (§7.2) and a curated free-provider list |
| Disposable domain | API `enrichment` (in-memory set) | **`disposable-email-domains`**, **`disposable/disposable`**, **`mailchecker`** lists, merged daily | Merge job, shrink/grow diff alerts (§9.9), internal false-positive allow-list |
| MX validity | API `enrichment` | Node `dns.promises.resolveMx` | 100 ms timeout, 7 d Valkey cache |
| Domain age | Worker | IANA RDAP bootstrap file + `fetch` | Async job, 30 d cache (§9.4) |
| Sequential local part | Engine | none | Rule function |
| Phone hash | Customer (pass-through) | none | HMAC with tenant salt |
| IP, /24 or /48 prefix | API | **`ipaddr.js`** (parse, CIDR) | Prefix derivation |
| ASN, country | API (in-memory MMDB) | **IPinfo Lite** MMDB (free, daily; CC BY-SA 4.0: attribution in docs) read with **`maxmind`** (npm); MaxMind GeoLite2 as alternative | none |
| Datacenter / hosting | API | **X4BNet `lists_vpn`** "datacenter" list (MIT), AWS/GCP/Azure/Cloudflare/DO/Hetzner/OVH/Linode published ranges | Refresh job, ASN-class heuristics for `IP_ASN_SHARED` (mobile / education) |
| VPN / proxy | API | Paid vendor (IPinfo Privacy **or** MaxMind Anonymous IP, from the §9.1 bake-off) behind `IpIntelProvider`; X4BNet VPN list as free fallback | Interface, 24 h cache, 5 min negative cache, 150 ms timeout |
| Tor | API | Tor Project bulk exit list (hourly) | Refresh job |
| Device ID (dual-write) | SDK + server SDK helper | none (it's a UUID) | localStorage + `tg_did_js`; `tg_did` HttpOnly cookie helper in both server SDKs; precedence/conflict logic (§8.9) |
| Fingerprint hash | SDK | **`@fingerprintjs/fingerprintjs` v5** (MIT): canvas, WebGL, audio, fonts, screen, hardware, languages, timezone, etc. | Our own stable composite hash over a chosen subset of its components (not its `visitorId`), plus storage-quota bucket |
| Headless / automation | SDK | **`@fingerprintjs/botd`** (MIT) | Our own marker list (§9.7): SwiftShader / Mesa renderer strings, UA fragments |
| UA / platform mismatch | API | **`ua-parser-js` pinned `^1`** (MIT) | Compare with client hints from the SDK |
| TLS fingerprint (JA4) | CloudFront → API | **CloudFront `CloudFront-Viewer-JA4-Fingerprint`** header (no extra fee) | Hash and store it on the pending-token record |
| Payment fingerprint | Customer (pass-through) | none | HMAC with tenant salt |
| Timing, interaction | SDK + server clock | none | `time_to_submit_ms = evaluated_at − iat` (§8.4) |
| Token replay / IP / UA | API `token` | Node `crypto` (HMAC-SHA-256, `timingSafeEqual`) | Token format (§8.3), atomic claim in Valkey (`SET tid NX`) |
| Velocity | API `velocity` | Valkey `INCR` + `EXPIRE` in a pipeline, `MGET` on read | Key scheme `{tenant}:{kind}:{hash}:{window}` (§9.7a) |
| IP country vs timezone | Engine | IANA timezone → country via **`countries-and-timezones`** (MIT) | Rule function |

**JA4 in the MVP.** §14.3.5 made the TLS fingerprint "MVP-optional: include if the hosting layer exposes it for free". CloudFront does. The MVP therefore **collects and stores** the JA4 hash on each client token and signup. **No scoring rule uses it yet.** A rule (candidate: a `ja4` identifier in the network category, plus a "UA claims Chrome, JA4 is a known non-browser library" anomaly) waits until shadow-mode data shows its collision rate. The JA4 only describes the browser → TrialGuard connection at `/client-tokens`; `evaluate` comes from the customer's server, so its JA4 is meaningless and is ignored.

---

## 15.5 The `evaluate` request path and latency budget

```
customer backend ─► api.trialguard.dev via the ALB (server-to-server; no CloudFront, no JA4)

 t≈0 ms   Fastify parses + validates body (Ajv, compiled from openapi.yaml)
 +2 ms    API key: SHA-256(key) → in-process LRU (60 s) → Valkey → Postgres
          open a transaction and SET LOCAL app.tenant_id  (RLS)
 +3 ms    client_token: prefix → HMAC (tenant secret, cached) → ten claim → exp
          → SET ct:{tid}:claimed NX  (replay check) → load pending record → IP /24 and UA hash compare
 ┌─ parallel, each with its own timeout ─────────────────────────────────────────────┐
 │ email: normalise, in-memory disposable/free sets, MX (Valkey cache | DNS ≤100 ms) │
 │        RDAP age: cache read only; on miss, enqueue job (§9.4)                     │
 │ ip:    in-memory MMDB + range sets; vendor (Valkey cache | HTTP ≤150 ms)          │
 │ linkage: ONE query: SELECT … FROM signup_identifiers WHERE tenant_id=$1 AND      │
 │          (kind,hash) IN (…)  JOIN signups for status  (index-only, ~5–15 ms)      │
 │ velocity: ONE Valkey MGET over ≤ 6 keys (~1 ms)                                   │
 └──────────────────────────────────────────────────────────── worst case ≈ 150 ms ─┘
 +<1 ms   engine.evaluate(signals, links, settings) → {score, reasons, ruleset_version}
          thresholds · shadow mode · plan gating (enforcement flag, quota)  — outside the engine
 +10 ms   INSERT signup, identifiers, evaluation record (one transaction); COMMIT
          Valkey pipeline: INCR velocity keys + usage counter
 → 200 {signup_id, score, action, reasons, linked_signups, device_id, …}
```

A typical cached request is **30–50 ms**. The worst case, a cold vendor call that times out, is under **~200 ms**, inside the 300 ms p95. `dry_run` skips the writes and the counters (FR-1.5). The idempotency key (FR-1.4) is a unique constraint on `(tenant_id, idempotency_key)` plus a 24 h Valkey response cache.

**Degradation.** If Valkey is unavailable, the token-replay check and velocity return `unknown` and their rules don't fire. The evaluation still succeeds. If Postgres is unavailable, the API returns 503 and the server SDKs fail open to `allow`. Both behaviours already appear in §9.7a and NFR-2.2.

---

## 15.6 Risk engine: built in-house on purpose

We looked at generic rules engines (`json-rules-engine`, GoRules/ZEN, Drools-style DSLs) and **did not adopt one**. §7's scoring model needs category caps, the linkage gate, "device is one thing" (max instead of sum), link-status multipliers, the identity-grade bonus and allow-list short-circuits. A generic engine can express these only through custom operators and post-processing. That would leave the real logic outside the engine, behind a layer of indirection, with worse error messages. The engine is roughly 400 lines of pure TypeScript.

Structure:

- `ruleset/2026-09-22.1.yaml`: weights, caps, thresholds, velocity windows, the list of hard rules. Validated at load with a **Zod** schema. A ruleset change is a config change plus a version bump (NFR-6.1).
- `rules/*.ts`: one pure function per rule, `(signals, links, settings, ruleset) → Reason | null`. No I/O (§7.5).
- `score.ts`: category sums, caps, gate, clamp.
- `fixtures/S01…S19.json` run by **Vitest**. Each has input signals, expected reasons and expected score. A failing scenario blocks merge.
- `rescore` CLI: re-runs a new ruleset over stored signals for calibration (§7.4). This is why the evaluation record stores the full signal snapshot as it was at scoring time, not only the outcome.

Later, when per-tenant rule weights arrive (FR-4.6), they are a merge of `tenant_settings.rule_overrides` over the YAML. The engine itself doesn't change.

---

## 15.7 Data model outline

All tables have `tenant_id` and an RLS policy `USING (tenant_id = current_setting('app.tenant_id')::uuid)`. The application role is **not** the table owner, so RLS cannot be bypassed by accident (NFR-3.3). Migrations run as a separate owner role.

| Table | Key columns | Notes |
|---|---|---|
| `tenants` | `id`, `mode` (`live`/`test`), `plan`, `feature_flags` jsonb, `salt_key_ref`, `token_secret_ref`, `retention_days`, `evaluations_this_period`, `period_reset_at` | Test and live are **separate tenant rows** under one organisation, so sandbox data never mixes with live linkage (FR-7.4). Plan fields as required by §11.4 |
| `organisations`, `users`, `members`, `sessions` | Better Auth schema | Dashboard identity; one org owns a live and a test tenant |
| `api_keys` | `id`, `tenant_id`, `kind` (`secret`/`publishable`), `prefix`, `sha256`, `last4`, `revoked_at` | Keys shown once; lookup by hash (NFR-3.2) |
| `tenant_settings` | thresholds, shadow mode, velocity overrides, `sdk_absent_weight` | FR-4.3/4.4 |
| `allowlists` | `kind` (`email_domain`/`ip_cidr`), `value` (`cidr` type for IPs) | FR-4.5 |
| `signups` | `id` (ULID), `status` (`trial_active`/`trial_expired`/`converted_to_paid`/`confirmed_abuse`/`confirmed_legit`), `score`, `action`, `recommended_action`, `reasons` jsonb, `linked_signup_ids`, `ruleset_version`, `signals` jsonb (hashed/derived only), `email_enc`, `ip_enc`, `ua_enc` bytea, `raw_purge_at`, `external_user_id`, `metadata`, `ja4_hash` | Raw fields encrypted with a per-tenant data key (envelope encryption, KMS); nulled by the retention job (FR-8.2) |
| `signup_identifiers` | `tenant_id`, `kind` (`email`, `phone`, `recovery_email`, `payment`, `device_id`, `fingerprint`, `ip_ua`), `hash` bytea(32), `signup_id` | **Index `(tenant_id, kind, hash)`**: the whole linkage feature is this index |
| `feedback` | `signup_id`, `outcome`, `note`, `source` (`api`/`dashboard`) | Updates `signups.status` in the same transaction (FR-5) |
| `security_events` | forged tokens, key misuse | Shown on the dashboard (§8.4) |
| `usage_periods` | per-tenant monthly totals | Source for Stripe meter events |

Valkey holds only derived or short-lived data: pending client tokens (TTL per §8.5), velocity counters, enrichment caches, rate-limit buckets, idempotency responses. Losing it loses no customer data.

**Hashing** follows the data inventory: HMAC-SHA-256 with a per-tenant salt. The salt is generated at tenant creation, stored encrypted by KMS, and cached in memory while decrypted. Cross-tenant joins are impossible by construction.

---

## 15.8 Browser SDK

| Concern | Decision |
|---|---|
| Fingerprint components | **`@fingerprintjs/fingerprintjs` v5** (MIT) `load().get()` gives the component set. We hash a **fixed, versioned subset** into our own `fp_v1` composite on the client, and send only the composite plus a few low-entropy fields the rules need (timezone, languages, platform, webdriver). Raw components never leave the browser, which matches the data inventory ("discarded after hashing"). **ThumbmarkJS** (MIT) is the documented fallback if the upstream changes licence again (FingerprintJS was BSL in v4 and is MIT again in v5). Pin the major version. |
| Bot / headless | **`@fingerprintjs/botd` v2** (MIT). It's in stability-only maintenance, so our own marker list in the SDK is the part we keep current (§9.7) |
| Device ID | `crypto.randomUUID()` → localStorage + `tg_did_js` cookie; `DEVICE_STORAGE_BLOCKED` if both writes fail |
| Timing / interaction | One passive `pointerdown`/`keydown` listener; the issue time is taken from the server (§8.2) |
| Token | `POST /v1/client-tokens` at page load, with `fetch` + `keepalive`; `429` and errors are silent (§8.6) |
| Consent mode | `autoInit: false` → nothing collected until `init()` (§8.7) |
| Build | **tsup** (esbuild) → ESM + IIFE builds; **size-limit** in CI enforces < 50 KB gzip (NFR-1.3); async load, never blocks render |
| Distribution | npm `@trialguard/sdk`; CDN `js.trialguard.dev/v1/trialguard.js` (S3 + CloudFront, immutable versioned paths); jsDelivr mirrors npm for free |

---

## 15.9 Dashboard, auth, billing, docs, SDKs

**Dashboard.** Next.js (App Router) with **shadcn/ui** components, **TanStack Table** for the signup log (server-side filtering and pagination, FR-6.2), **Recharts** for the stats screen (FR-6.5). It reads and writes only through the API's `/internal` routes. The dashboard has no database credentials for tenant data, so tenant isolation lives in exactly one place. The six screens in §10 map one-to-one to routes.

**Dashboard auth: Better Auth** (MIT). It runs inside the Next.js app and stores users, sessions and organisations in our own Postgres. We use email + password, magic link and Google login, plus the organization plugin for members, roles, invitations and seat limits (§11 seat gates). We keep user data out of a third-party identity processor, which saves a sub-processor row. The public API keys stay our own `tg_sk_*`/`tg_pk_*` scheme. It's about 50 lines, the prefixes are part of the contract (NFR-3.2), and it keeps the hot-path key lookup under our control. Clerk or Auth0 would work too, but they add a sub-processor and a per-MAU bill for no MVP benefit.

**Billing: Stripe Billing.** This is the one non-open-source platform choice, taken for pragmatic reasons. Checkout and the Customer Portal cover self-serve upgrades. Usage-based overage (§11.2) is reported by the worker as Stripe meter events from `usage_periods`. Plan changes arrive by webhook and update `tenants.plan` and `feature_flags` (§11.4). The Free-tier quota check is local (Valkey counter), so billing is never on the hot path. If pricing outgrows Stripe's model, **Lago** (open source) is the self-hosted alternative.

**Docs.** **Astro Starlight** for guides (the existing quickstart becomes the first page) and **Scalar** for the interactive API reference, rendered directly from `api/openapi.yaml`. Code blocks in the quickstart are extracted and run in CI against a test tenant (NFR-7.3). IPinfo Lite's CC BY-SA attribution goes on the docs site footer.

**Server SDKs.**

- Node: types from **openapi-typescript**, a hand-written client on native `fetch` (no dependency)
- Python: Pydantic models from **datamodel-code-generator**, a hand-written client on **httpx** (sync + async)

Both add what a generator can't:

- configurable timeout (default 1.5 s) and **fail-open to `allow`** (NFR-2.2)
- automatic retry with the idempotency key
- the **`tg_did` cookie helper**: read it from the framework's request, and write it to the response (Express/Fastify/Next.js for Node; Django/Flask/FastAPI for Python), per §8.9

Full SDK generators (Speakeasy, Stainless, openapi-generator) were considered. They produce much larger clients and still would not produce the fail-open and cookie behaviour, which is the part that matters.

---

## 15.10 Hosting, infrastructure and operations

**AWS, single region `eu-central-1` (Frankfurt).** NFR-4.5 asks for one disclosed region. EU is the default because it makes the GDPR story simplest for both EU and US customers. Switching to `us-east-1` is a variable in the IaC.

We chose AWS over a PaaS (Fly.io, Render, Railway) for three things a PaaS lacks:

- **KMS** for per-tenant salts and PII data keys
- the **free CloudFront JA4 header**
- a clean path to per-region cells (§15.11)

The price is more setup, which OpenTofu modules absorb once.

| Resource | MVP sizing | Notes |
|---|---|---|
| ECS Fargate: api | 2 × 0.5 vCPU / 1 GB, autoscale on CPU and p95 | Behind an ALB; `/v1/client-tokens` also fronted by CloudFront (JA4, edge TLS) |
| ECS Fargate: worker | 1 × 0.25 vCPU | BullMQ schedules: Tor hourly, lists daily, retention purge hourly, usage → Stripe hourly |
| ECS Fargate: dashboard | 1 × 0.5 vCPU | |
| RDS PostgreSQL 16 | db.t4g.medium, 7-day PITR, daily snapshot | Multi-AZ from the first paid customer (NFR-2.3) |
| ElastiCache for Valkey | cache.t4g.small | Replica added with Multi-AZ |
| KMS | 1 CMK per environment | Wraps tenant salts, token secrets, PII DEKs |
| S3 + CloudFront | SDK bundles, reference-data snapshots | |
| Secrets Manager | vendor keys, Stripe keys | |

Estimated **$250–500/month** before the IP vendor, inside the §5.2.5 envelope.

**Environments:** `dev` (docker-compose: Postgres, Valkey, local KMS fake), `staging` (a smaller copy on AWS), `prod`.

**CI/CD (GitHub Actions):**

- lint + typecheck
- Spectral on `openapi.yaml`
- regenerate contracts and diff
- Vitest (engine fixtures, units)
- Testcontainers integration tests
- Schemathesis against a running API
- Playwright SDK tests
- size-limit
- build images, then deploy to staging (automatic) and prod (manual approval)

**Observability:**

- **pino** JSON logs with PII redaction paths
- **OpenTelemetry** traces and metrics for request rate, latency per enrichment step, provider error and cache-hit rates, and list staleness (NFR-6.3, §9.9)
- Export to Grafana Cloud's free tier, or to self-hosted Prometheus/Loki/Tempo later
- Errors to **GlitchTip** (open source, Sentry-SDK compatible) or Sentry SaaS, with `beforeSend` scrubbing

**Testing summary.**

| Tool | Covers |
|---|---|
| Vitest | Engine fixtures S1–S19, normalisation, token crypto |
| Testcontainers | Real Postgres (RLS: a query without `app.tenant_id` must return nothing) + Valkey |
| Schemathesis | Property-based contract tests generated from `openapi.yaml` |
| Spectral | OpenAPI lint |
| Playwright | SDK in Chromium, **WebKit** and Firefox; WebKit test proves the `tg_did` server cookie survives when script storage is cleared |
| k6 | 100 rps per tenant, p95 < 300 ms, p99 < 800 ms, with the vendor mocked at its 150 ms timeout |
| size-limit | SDK bundle budget |

---

## 15.11 Scale path

Nothing below is built in the MVP. The MVP design avoids blocking any of it.

| Stage | Trigger | What changes | Why the MVP doesn't block it |
|---|---|---|---|
| **MVP** | design partners | As above. Single-AZ DB until the first paid tenant, then Multi-AZ | — |
| **Growth** | ~20+ tenants, sustained hundreds of rps, dashboard queries slowing | **PgBouncer** (transaction pooling; RLS uses `SET LOCAL`, so it's pooler-safe). **pg_partman** monthly partitions on `signups`. RDS read replica for the dashboard. Dashboard stats move to **ClickHouse**, fed by an evaluation event emitted after commit | Signups are append-mostly and time-ordered (ULIDs). Stats already come from one internal route |
| **Scale / enterprise** | data-residency requests (§11 Scale tier), one region's DB near its limit | **Cell architecture:** one full stack per region (`eu`, `us`), tenant pinned to a cell at creation, a thin global router/control plane for signup and billing. **Citus** (open source) distributing on `tenant_id` if one cell outgrows a single primary | Every table and every query is already keyed by `tenant_id`, which is exactly Citus's distribution column and the cell routing key |
| **v2: more events** | §3.4 item 5 (referral, coupon, credits, login) | A generic `POST /v1/events/evaluate`. The same engine with event-specific rulesets. **Redpanda** (Kafka API) event bus if volume demands async consumers | The engine is `(signals, links, settings) → score` and doesn't know about signups. Linkage is keyed by identifier kind, not event type |
| **v2: learned scoring** | months of feedback labels (§7.4, §13.11.5) | **LightGBM/XGBoost** trained offline on stored signal snapshots + feedback. Exported to ONNX and served in-process via **onnxruntime-node**. **SHAP** values turned into reasons so NFR-5.1 (every score explainable) still holds. Runs next to the rules in shadow mode first | Full signal snapshots and `ruleset_version` are stored from day one |
| **v2: fuzzy device matching** | feedback shows fingerprint drift is the main miss | Server-side weighted component matching (§13.11.3). Needs raw components kept, which changes the data inventory, so it's a legal decision first. Candidate for a separate Go/Rust service | Engine consumes "links", not hashes; a new link source plugs in |
| **Opt-in cross-customer graph** | §3.4 item 6, after the consent/legal framework | A **separate, consented pipeline** writing a second, *global* keyed hash for opted-in tenants only | Per-tenant salts stay untouched, so the "no cross-customer joins" guarantee in the data inventory stays true for everyone who hasn't opted in |

---

## 15.12 Considered and not adopted

| Option | Why not |
|---|---|
| Generic rules engine (json-rules-engine, GoRules ZEN) | Can't express caps / gate / "device is one thing" natively (§15.6) |
| Graph database (Neo4j, Neptune) | Per-tenant linkage is one indexed lookup; multi-hop clustering is a v2 question, and a recursive Postgres CTE covers it until then (§13.11.5) |
| Kafka / event bus in the MVP | No async consumers yet; BullMQ covers background work |
| Fingerprint Pro, Castle, IPQS as the device/risk layer | Paid per call, opaque scores, conflicts with §9's "no black-box scores" stance; would also make a competitor our main supplier (§13.2 Group C) |
| `ua-parser-js` v2 | AGPL-3.0 (v1.x stays MIT, so we pin `^1`) |
| JWT libraries for the client token | §8.3: single verifier, HMAC is simpler and avoids algorithm-confusion bugs |
| Keycloak / Zitadel / Unkey | More infrastructure than a two-person team needs for dashboard login and a key table |
| Kubernetes | ECS Fargate gives containers without a cluster to operate; revisit at the cell stage |
| Serverless (Lambda) for `evaluate` | Cold starts and per-invocation Postgres connections work against a p95 budget; in-memory reference data needs long-lived processes |
| SMTP mailbox probing, digital-footprint probing | §13.11.1: harms our IP reputation / legally uncomfortable; out of scope |

---

## 15.13 Licence register (shipped or runtime components)

| Component | Licence | Used for | Note |
|---|---|---|---|
| Node.js, TypeScript | MIT / Apache-2.0 | Runtime, language | |
| Fastify, Ajv | MIT | API | |
| PostgreSQL | PostgreSQL licence | Database | |
| Drizzle ORM | Apache-2.0 | DB access, migrations | |
| Valkey | BSD-3-Clause | Cache, counters, tokens | Chosen over Redis ≥ 7.4 (RSALv2/SSPL; Redis 8 adds AGPL, which rule 3 excludes) |
| BullMQ | MIT | Jobs | |
| rate-limiter-flexible | ISC | Rate limits | |
| Zod | MIT | Ruleset + config validation | |
| `@fingerprintjs/fingerprintjs` v5 | MIT | Fingerprint components | Pin major; v4 was BSL |
| `@fingerprintjs/botd` v2 | MIT | Headless detection | Maintenance-only upstream |
| ThumbmarkJS | MIT | Fallback fingerprint collector | Not bundled unless needed |
| `ua-parser-js` 1.x | MIT | UA parsing | **Do not upgrade to v2 (AGPL)** |
| `ipaddr.js` | MIT | IP parsing, CIDR | |
| `maxmind` (npm) | MIT | MMDB reader | |
| IPinfo Lite data | CC BY-SA 4.0 | ASN + country | Attribution required; data only, not linked code |
| X4BNet `lists_vpn` | MIT | VPN / datacenter ranges | |
| `disposable-email-domains` | CC0 | Disposable list | |
| `disposable/disposable` | MIT | Disposable list | |
| `mailchecker` | MIT | Disposable list | |
| `tldts` | MIT | Public suffix list for RDAP lookups | Replaces the planned `free-email-domains` (§15.16) |
| `@electric-sql/pglite` | Apache-2.0 / PostgreSQL | In-process Postgres for tests and zero-infra dev | Not used in production |
| `libphonenumber-js` | MIT | E.164 phone normalisation | |
| `yaml` | ISC | Ruleset and contract loading | |
| `countries-and-timezones` | MIT | TZ → country | |
| Next.js, React | MIT | Dashboard | |
| shadcn/ui, TanStack Table, Recharts | MIT | Dashboard UI | |
| Better Auth | MIT | Dashboard auth | |
| Astro Starlight, Scalar | MIT | Docs | |
| httpx, Pydantic | BSD-3 / MIT | Python SDK | |
| pino, OpenTelemetry JS | MIT / Apache-2.0 | Observability | |
| OpenTofu | MPL-2.0 | IaC (not shipped) | |
| GlitchTip | MIT | Error tracking (not shipped) | |

Rule: before any dependency is added, CI runs a licence check (**license-checker-rseidelsohn** for npm, **pip-licenses** for Python) that fails on AGPL, SSPL, BSL or unknown licences in production dependencies.

---

## 15.14 Traceability: MVP requirements → components

| Requirement | Component |
|---|---|
| FR-1.1–1.3 evaluate, missing token | `apps/api` evaluate route, `token` module (§15.5) |
| FR-1.4 idempotency / FR-1.5 dry run | Unique constraint + Valkey response cache; write-skip path |
| FR-2.1–2.3 email + IP enrichment | `packages/enrichment` (§15.4) |
| FR-2.4–2.7 SDK, fingerprint, device ID, headless, timing, signed token | `packages/sdk-browser` (§15.8), `token` module |
| FR-3.1–3.4 linkage, tenant scope, status | `signup_identifiers` index + RLS (§15.7), status multipliers in engine |
| FR-4.1–4.5 score, reasons, thresholds, shadow, allow-lists | `packages/engine` (§15.6) + settings layer |
| FR-5 feedback | `feedback` table, status update in same transaction |
| FR-6 dashboard | `apps/dashboard` + Better Auth + internal routes (§15.9) |
| FR-7 SDKs + docs + sandbox | `sdk-node`, `sdks/python`, Starlight + Scalar, test-mode tenants |
| FR-8 deletion + retention | Delete routes; worker retention purge nulls `*_enc` at `raw_purge_at` |
| NFR-1 latency, caching, timeouts | §15.5 budget; k6 in CI |
| NFR-2 availability, fail-open, backups | ECS autoscale, SDK fail-open, RDS PITR |
| NFR-3 TLS, hashed keys, RLS, encryption, signed token, rate limits | ALB/CloudFront TLS 1.2+, `api_keys.sha256`, RLS, KMS envelope, HMAC, rate-limiter-flexible |
| NFR-4 processor model, minimisation, region, consent mode | Single region `eu-central-1`, components hashed client-side, `autoInit:false` |
| NFR-5 explainability | Pure-rule engine; every point is a reason |
| NFR-6 versioned rules, reproducibility, metrics, list refresh | YAML ruleset + `ruleset_version` + stored signal snapshot; OTel; hot-swapped lists |
| NFR-7 errors, versioning, tested quickstart | OpenAPI-driven validation, `/v1`, quickstart in CI |

---

## 15.15 Changes required to existing documents

**Status: applied on 23 September 2026.**

| Document | Change |
|---|---|
| README | Added this document under a new "Architecture" section |
| §3.4 item 1 | TLS/HTTP fingerprint removed from the v1.1 list: the JA4 hash is collected in the MVP via CloudFront; a scoring rule for it stays v1.1 |
| §14.3.5 / §14.5 | Noted that the hosting layer (CloudFront) exposes JA4 for free, so it is collected in the MVP; HTTP header order stays v1.1 |
| Legal data inventory | Added the JA4 hash as a data element; filled in the sub-processor rows for hosting (AWS `eu-central-1`) and error monitoring |

---

## 15.16 Build log and deviations from this plan

Kept current as the build proceeds. **Status, 25 September 2026:** every component of this plan is built. That covers:
- the engine, enrichment, database, API and worker;
- the browser SDK and the Node and Python SDKs;
- the dashboard and the docs site;
- the OpenTofu infrastructure, with staging and production;
- Stripe billing, the Free-tier quota and the OpenTelemetry export.

There are 290 tests (272 JavaScript, 18 Python):
- 14 run in a real browser;
- 4 drive both server SDKs against the live API;
- 4 need a real Valkey and run in CI.

The whole stack has also run once against real Postgres and Valkey, and each Docker image has been started, not only built.

| Planned | Built instead | Why |
|---|---|---|
| Testcontainers for Postgres/Valkey tests | **PGlite** (Postgres compiled to WASM, Apache-2.0) in-process, switched to the `tg_app` role so RLS is really enforced; Valkey behind a small `Kv` interface with an in-memory implementation | Tests run in seconds with no Docker, including in CI. Testcontainers stays useful for a later real-Valkey integration suite. PGlite also gives a zero-infrastructure `pnpm dev` |
| `rate-limiter-flexible` | **`@fastify/rate-limit`** (MIT) | Native to Fastify, per-route config; same Redis/Valkey store option later |
| `free-email-domains` as the free-provider seed | A **curated 113-domain list** in `packages/enrichment/config/` | The npm list has 14k entries including disposable providers (`mailinator.com`), which would suppress `EMAIL_DISPOSABLE` and exempt throwaway domains from `EMAIL_DOMAIN_NEW` |
| Fingerprint composite hashed in the browser (§15.8) | Composite computed **server-side** at `/client-tokens` from a versioned stable subset (`fp1:`), raw components discarded immediately | Matches the API contract (`fingerprint_components`), and lets the component subset change without an SDK release. The data inventory's "discarded after hashing" still holds |
| RDAP in the BullMQ worker | `RdapClient` with an **in-process background queue** (deduped, concurrency 4), cache-only on the hot path | Worker not built yet; the hot-path contract (cache read, schedule on miss) is identical, so moving it is a wiring change |
| — | **`BEHAVIOUR_TOKEN_INVALID` (+50, hard rule), ruleset `2026-09-23.1`** | Security fix found while building: §8.4 rejected forged tokens with `400`, which the fail-open SDKs would turn into `allow`. Every token problem is now scored. §7, §8 and the OpenAPI contract updated |
| — | Rulesets are **loaded by version**; a rule absent from an old version never fires when re-scoring under it | NFR-6.2 reproducibility across ruleset changes |
| — | `POST /client-tokens/interaction` beacon | The token is issued at page load, so there was no way to report `BEHAVIOUR_NO_INTERACTION`. Added to the contract |
| — | Returned `device_id` is **cookie-first** | Returning the SDK value on a conflict would overwrite the surviving durable cookie (§8.9 updated) |
| — | Client-token `iph` hashes the **/24 or /48 prefix** | A full-address hash cannot support the §8.4 same-/24 tolerance (§8.3 updated) |
| — | Reason points are **integers, rounded toward zero** after multipliers | The API contract requires integers and reasons must sum exactly to the raw score. S18 is 86 rather than 88 (§7 updated) |
| npm package `@trialguard/js` | **`@trialguard/sdk`** | The quickstart already committed to this name |
| SDK < 50 KB | **21.3 KB gzipped** CDN bundle (FingerprintJS v5 + BotD + ~3 KB of our own), checked by a test | The quickstart's "~12 KB" was optimistic; corrected there |
| — | FingerprintJS and BotD loaded with **`monitoring: false`** | Both default to a request to `m1.openfpcdn.io` from the customer's page, a third party outside our sub-processor list. Disabled and enforced by test; recorded in the data inventory |
| — | SDK sends **only the 13 composite components** | Data minimisation; a test keeps the SDK list and the server's `fp1` list identical |
| Playwright with downloaded browsers | **`playwright-core` driving the installed Chrome or Edge** | No browser download. GitHub's Ubuntu runners ship Chrome, so the test runs in CI too. The test runs the whole quickstart for real: cross-origin page, `tgq` snippet, customer backend, HttpOnly cookie, a Safari-style storage wipe, API outage |
| — | Token IP binding compared **only within one IP family** | The real-browser test caught IPv6 page / IPv4 API flagging `BEHAVIOUR_TOKEN_IP_MISMATCH` on an honest user; dual-stack users hit this in production (§8.4 updated) |
| Server SDK types generated by openapi-typescript / datamodel-code-generator → Pydantic | **Hand-written types**, with **contract tests** that fail if a field the SDK sends is missing from `api/openapi.yaml` (and the reverse). Python uses **dataclasses**, not Pydantic | The public types are camelCase (Node) and hand-shaped anyway; a generator added a build step for little gain. Pydantic would clash with customers' own Pydantic v1/v2 pins; the Python SDK's only dependency is `httpx` |
| — | Server SDKs: `evaluate` **never throws** (fails open on network, timeout, 4xx and 5xx, reporting through `onError` / `on_error`); every other call throws | Quickstart promise and NFR-2.2. A 401 on evaluate still fails open, because a rotated key must not take signups down; it is reported, not swallowed |
| — | Python raises `TypeError` for an **unknown `evaluate` field** | A typo such as `userAgent=` would otherwise fail open forever without anyone noticing |
| — | Both SDKs **retry once**, inside the same 1 s budget, with the same auto-generated `Idempotency-Key` | Safe retries for transient 5xx / 429 / network errors. Writes without a key are never retried |
| — | Node `setDeviceCookie` supports Express, Fastify, Node `http`, Fetch `Response`/`Headers` and Next.js `NextResponse`; Python `set_device_cookie` covers Flask, Django, Starlette/FastAPI | The one extra line of integration the quickstart asks for has to work in whatever framework the customer uses |
| Dashboard reads through the API's `/internal` routes | Dashboard reads Postgres **directly as `tg_control`**, under the same row-level security | RLS already enforces isolation at the data layer, the stronger guarantee, and this saves an internal API surface. The tenant always comes from the session via `tg_tenants_for_user`, never from the request |
| Better Auth organisation plugin | Better Auth core plus our own `org_members` table | The MVP has single-owner organisations (docs/10 defers teams). The plugin's parallel membership model would have duplicated ours |
| — | Migration **0002**: `tg_control` role, Better Auth tables, key-roll grace period, `SECURITY DEFINER` purge function | The worker's cross-tenant purge goes through one narrow function, not a role that bypasses RLS (which RDS would not allow anyway) |
| — | Rulesets **embedded** in a generated module, with a drift test against the YAML files | The engine had to work inside a bundler (the dashboard). YAML stays the source of truth |
| — | Migrations moved to `@trialguard/db/migrate` | Keeps bundlers from tracing the migrations directory |
| — | `TRUST_PROXY` takes a **hop count** (2 in production) | Trusting every `X-Forwarded-For` entry behind CloudFront would let a client forge the IP its browser token is bound to |
| — | Rules a tenant switched off (weight 0) are **dropped from reasons** | Found by the `sdk_absent_neutral` test: a switched-off rule kept showing as a zero-point reason |
| — | Dashboard per-day buckets computed **in UTC** in SQL | Found by a test: session-timezone buckets did not line up with the UTC day grid |
| — | Better Auth and Scalar configured with **telemetry off, self-hosted assets, default fonts off** | Same rule as the SDK: nothing we serve makes third-party requests. The docs site test enforces it |
| — | `AwsKmsKeyProvider` with a fixed **encryption context**; IAM grants are conditioned on it | A wrapped key copied out of the database is useless without that context, and every unwrap is attributable in CloudTrail |
| — | `LINK_COUNT_3PLUS` fires at **≥ 2 prior** expired/abuse signups (this is the 3rd) | The §7.2 wording (≥ 3 prior) contradicted scenario S9 ("3rd round"); resolved in favour of the scenario |
| — | Free-tier quota is a **per-tenant Valkey counter per UTC month**; test and live each have 2,000; over it, `score: null` plus `quota_exceeded: true` in the body as well as the `TrialGuard-Warning` header | Billing stays off the hot path (§15.9). Separate test/live caps stop a test key being used as an unmetered live key. The body field lets the SDKs expose it without reading headers |
| Usage metered from `usage_periods` | **`usage_daily`** (tenant, UTC day), written in the evaluation transaction; the worker sends each completed day as one Stripe meter event, idempotent on tenant and day | Per-day rows make reporting restartable and deduplicable, and bound how late a day is reported |
| Stripe plan changes in both directions | Checkout (Free → paid), in-place **upgrade** Starter → Growth, and the Customer Portal; **downgrades are not self-serve yet** | §11.4 wants downgrades at period end, which needs a subscription schedule. Customers cancel in the portal or write to support until then |
| — | Webhooks **re-read the subscription** and apply its current state; a superseded subscription is ignored | Stripe delivers late, twice and out of order; this makes every replay harmless |
| OpenTelemetry auto-instrumentation | **Manual spans** per enrichment step, plus metrics through the OTel API (a no-op until an exporter is configured) | Auto-instrumenting ESM needs a loader hook, and postgres.js has no instrumentation. The spans that matter are the enrichment steps |
| GlitchTip or Sentry, open | **Sentry SDK** behind `SENTRY_DSN`, which GlitchTip also speaks; Sentry v11's data collection turned off category by category, and `beforeSend` scrubs emails, IPs, keys, bodies, headers and source context | The choice of service stays open. Checked against a real envelope: v11 collects user info, headers, bodies and frame context by default |
| — | Rate limits in **Valkey** when configured | Per-process limits let each API task allow the full limit |
| `envs/prod` as the root module | **`modules/stack`**, called by `envs/prod` and `envs/staging` with their own sizes and state | Staging is the same system at the smallest sizes; nothing is duplicated |
| — | WAF on `api.` has **only the known-bad-inputs group** | Signups from Tor, VPN and bad-reputation addresses must reach the API to be scored; body rules could break signup flows on customer metadata |
| — | Production deploys **promote** the images staging ran for the commit; they never build | Production only gets bytes that ran in staging first |
| — | **Load shedding** on `evaluate`, `client-tokens` and the interaction beacon: `503 overloaded` (new error code) past an in-flight cap or under event-loop lag; the SDKs fail open and do not retry it | Past capacity, one process otherwise answered at best 74% of requests, all too late |
| Rate limits fixed in code | `evaluate` defaults to **12,000/min per tenant** (was 6,000, exactly the NFR-1.4 rate); both limits are environment variables (`RATE_LIMIT_EVALUATE_PER_MINUTE`, `RATE_LIMIT_CLIENT_TOKENS_PER_IP_PER_MINUTE`) | A tenant at the target rate must never see a 429 |
| — | API and worker images run **from their app directory** | `node --import tsx` resolves tsx from the working directory, and pnpm installs it only per app; the images built but could not start. CI now starts each image |
| FR-7.4 "documented test inputs" | With a test key, **`<name>@trialguard.test`** scores fixed signals (`packages/engine/src/test-inputs.ts`) through the real engine: no enrichment, no linkage, no velocity, identifiers not stored. An unknown name is `400 invalid_email`; live keys treat the domain normally | Deterministic scores for building `verify`/`restrict` handling, without fixture signups linking to real test signups. The docs table is generated by running the engine, so it cannot drift |

**Measured:** 200 sequential evaluations against the real server with the live reference data (76k disposable domains, 35k datacenter ranges): p50 6.9 ms, p95 10.3 ms. That is with PGlite in-process, so a networked Postgres adds its round-trips; the budget is 300 ms.

**Load (29 September 2026, `scripts/load-test.mjs` on a GitHub runner, real Postgres and Valkey):**
- One API process answers every request at 100/s for one tenant, with a median of about 8 ms.
  - The tail is too noisy on shared runners to judge NFR-1.1: p99 ranged from 69 to 1,274 ms across six runs of the same code, with four passing.
  - Staging gives the verdict.
- It collapses at 200/s. Most of the CPU goes to the database client: postgres.js writes and Drizzle's query building (profiled on Windows). CPU per request, not I/O, sets the ceiling.
- The planned 0.5 vCPU tasks therefore need a staging measurement before sizing.
- **Load shedding** (`apps/api/src/shedding.ts`) refuses scoring requests with `503 overloaded` when too many are in flight per process (`SHED_MAX_INFLIGHT`, default 100) or the event loop lags (`SHED_EVENT_LOOP_LAG_MS`, default 100).
  - In the load test the queue formed waiting for the database pool, which leaves the event loop idle, so the in-flight cap is the signal that fired.
  - At 200/s every request was answered: 72–94% scored, the rest refused at once (p99 0.7–1.6 s). Without shedding, runs answered 74–100%, with p99 from 1.6 s to the 5 s timeout.
  - The SDKs fail open on `overloaded` and don't retry it.

**Known gaps to close before design partners** (details in [next-steps.md](next-steps.md)):
- A first `tofu apply` of staging, then production.
- The IPinfo Lite token, for ASN, country and `IP_GEO_TZ_MISMATCH`.
- The paid VPN vendor bake-off.
- Email verification on dashboard sign-up, once a transactional-email provider is chosen.

## 15.17 Sources

Checked 23 September 2026.

- FingerprintJS licence (MIT, v5 current): [github.com/fingerprintjs/fingerprintjs](https://github.com/fingerprintjs/fingerprintjs)
- BotD licence and maintenance status: [github.com/fingerprintjs/BotD](https://github.com/fingerprintjs/BotD)
- ThumbmarkJS licence: [github.com/thumbmarkjs/thumbmarkjs](https://github.com/thumbmarkjs/thumbmarkjs)
- ua-parser-js licence change (v1 MIT, v2 AGPL-3.0): [Socket: ua-parser-js drops MIT](https://socket.dev/blog/ua-parser-js-drops-mit-license), [ua-parser-js issue #680](https://github.com/faisalman/ua-parser-js/issues/680)
- IPinfo Lite free country + ASN database, CC BY-SA 4.0, daily updates: [ipinfo.io/lite](https://ipinfo.io/lite), [IPinfo Lite database docs](https://ipinfo.io/developers/ipinfo-lite-database)
- X4BNet VPN / datacenter lists (MIT, CI-rebuilt): [github.com/X4BNet/lists_vpn](https://github.com/X4BNet/lists_vpn)
- CloudFront JA4 header, no additional fee: [AWS: CloudFront launches JA4 fingerprinting](https://aws.amazon.com/about-aws/whats-new/2024/10/amazon-cloudfront-ja4-fingerprinting), [CloudFront request headers](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/adding-cloudfront-headers.html)
- Better Auth organization and API-key plugins: [Organization plugin](https://better-auth.com/docs/plugins/organization), [API Key plugin](https://better-auth.com/docs/plugins/api-key)
