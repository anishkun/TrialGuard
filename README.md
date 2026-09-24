# TrialGuard

**Free-trial abuse prevention for SaaS.** An API + SDK that scores new signups for the likelihood that they are a repeat free-trial user, so the product can decide to **Allow**, **Verify**, or **Restrict** — without pretending to be certain.

```
New signup → collect signals → risk engine → 87% abuse probability → Allow / Verify / Restrict
```

## Documents

### Product definition

| # | Document | Contents |
|---|----------|----------|
| 1 | [Problem](docs/01-problem.md) | What the problem is, who has it, why it matters |
| 2 | [Product Goal & Target Users](docs/02-product-goal-and-users.md) | Goal, success metrics, customer and user personas |
| 3 | [Scope & MVP](docs/03-scope.md) | What the MVP will do, won't do, and what is deferred |
| 4 | [Requirements](docs/04-requirements.md) | Functional and non-functional requirements |
| 5 | [Feasibility Analysis](docs/05-feasibility.md) | Technical, business, and operational feasibility |
| 6 | [Risk Analysis](docs/06-risks.md) | Technical, business, and privacy/legal risks with mitigations |

### Pre-build work (stack-agnostic)

| Document | Contents |
|----------|----------|
| [API contract](api/openapi.yaml) | OpenAPI 3.1 spec — the single source of truth for request/response shapes and reason codes |
| [Quickstart](docs/quickstart.md) | The integration guide written *before* the product exists — the developer experience we're committing to |
| [Risk Engine Rules v0](docs/07-risk-engine-rules.md) | Rule catalogue with weights, category caps, the linkage gate, 19 worked scenarios (future test fixtures), velocity rules, open questions, calibration plan |
| [Client Token Spec](docs/08-client-token-spec.md) | Format, signing, verification order, replay/binding checks, threat model, server-set device cookie (dual-write) |
| [Data Sources](docs/09-data-sources.md) | IP-intelligence vendor evaluation, disposable-email lists, RDAP domain age, refresh/degradation strategy |
| [Dashboard Wireframes](docs/10-dashboard-wireframes.md) | Six MVP screens as text wireframes, with the rationale for every element |
| [Pricing & Packaging](docs/11-pricing.md) | Tier proposal, gating that the code must support, design-partner terms |
| [Naming & Availability](docs/12-naming.md) | npm/domain availability check, trademark to-dos, repo rename note |
| [Competitors & Technologies](docs/13-competitors-and-technologies.md) | Web-verified (Sept 2026): how SEON, IPQualityScore, Fingerprint, Castle, Sift, and four niche trial-abuse startups (Trueguard, ShieldLabs, Rupt, Verisoul) work step by step, with published pricing; every technique rated easy / moderate / hard / out of reach; implications for positioning, pricing, and naming; plain-language glossary |
| [Signal Analysis](docs/14-signal-analysis.md) | Web-verified (Sept 2026): all 16 candidate signals rated on linkage power, evasion cost, false-positive risk, cost and privacy burden; MVP vs v1.1 / v1.x / v2 / never; promotes velocity into the MVP, requires a server-set device cookie (Safari 7-day cap), rules out face verification and passkeys as signals; lists the edits needed in the other docs |
| [Legal & privacy drafts](docs/legal/README.md) | Data inventory, legitimate-interest assessment, customer-facing disclosure text, DPA outline, questions for counsel |
| [Customer interview guide](docs/research/interview-guide.md) | Discovery script, scoring rubric, notes template |

### Architecture

| Document | Contents |
|----------|----------|
| [Build Status](docs/16-build-status.md) | What the MVP set out to build (scope §3, requirements §4, pricing §11.4) against what is built, requirement by requirement, and what is left |
| [Next Steps](docs/next-steps.md) | What is verified, what still needs AWS or a Mac, and the build queue |
| [Architecture & Tech Stack](docs/15-architecture.md) | TypeScript modular monolith (Fastify, PostgreSQL with row-level security, Valkey, BullMQ) on AWS `eu-central-1`; every MVP signal mapped to the open-source component it reuses (FingerprintJS v5 MIT, BotD, IPinfo Lite, X4BNet VPN lists, disposable-email lists, free CloudFront JA4); what we build ourselves and why (rule engine, linkage, token); `evaluate` latency budget; data model; licence register (no AGPL/SSPL/BSL); requirement traceability; scale path to cells, Citus, ClickHouse and learned scoring |

## Development

Node 22 and pnpm 10 (`corepack enable`). No Docker needed: without `DATABASE_URL` / `VALKEY_URL` the API runs on PGlite (real Postgres in WASM, row-level security enforced) and an in-process store.

```bash
pnpm install
pnpm refresh-data      # download disposable-email, Tor, VPN and datacenter lists into ./data
pnpm dev               # API on :8080; prints development API keys on first start
pnpm test              # every package: engine scenarios, RLS, end-to-end API
pnpm typecheck

# Python SDK
cd sdks/python && python -m venv .venv && .venv/bin/pip install -e ".[test]" && .venv/bin/python -m pytest
```

```bash
curl -s localhost:8080/v1/signups/evaluate \
  -H "Authorization: Bearer <test secret key>" -H 'Content-Type: application/json' \
  -d '{"email":"alice+trial2@gmail.com","ip":"203.0.113.42","user_agent":"Mozilla/5.0"}'
```

Against real Postgres + Valkey, with the worker and dashboard: see `docker-compose.yml` and `.env.example`. The dashboard's end-to-end test needs no Docker: `pnpm --filter @trialguard/dashboard test`.

| Path | What it is |
|---|---|
| `packages/engine` | The risk engine: pure rules, versioned YAML rulesets, the §7.3 scenarios as tests |
| `packages/linkage` | Email / phone / IP normalisation, per-tenant identifier hashing |
| `packages/crypto` | Client tokens (§8), API keys, envelope encryption, IDs |
| `packages/enrichment` | Open-data enrichment: disposable lists, MX, RDAP, IP ranges, MMDB, UA, timezone, fingerprint composite; `refresh-data` job |
| `packages/db` | SQL migrations with RLS policies, Drizzle schema, tenant-scoped transactions, PGlite for tests |
| `packages/sdk-browser` | `@trialguard/sdk`: the browser SDK (npm + CDN `trialguard.js` with the `tgq` async snippet), 21 KB gzipped |
| `packages/sdk-node` | `@trialguard/node`: Node server SDK. No dependencies, fail-open `evaluate`, `setDeviceCookie` for Express/Fastify/Next.js/Fetch |
| `sdks/python` | `trialguard`: Python server SDK, sync + async. Only dependency is `httpx`. `set_device_cookie` for Flask/Django/FastAPI |
| `packages/core` | Shared server code: tenancy and key resolution, settings and plan gates, provisioning, queues, key-value store, KMS or local key provider |
| `apps/api` | Fastify `/v1` API: evaluate, client tokens, feedback, deletion, settings, health. Real-browser test of the quickstart; both server SDKs tested against it |
| `apps/worker` | BullMQ worker: reference-list refresh and S3 publish, RDAP domain age, retention purge. `pnpm --filter @trialguard/worker job <name>` runs one job without Valkey |
| `apps/dashboard` | Next.js dashboard: overview, signups with the evidence track, one-click overrides, scoring, keys and data settings. Better Auth login. Real-browser end-to-end test |
| `apps/docs` | Astro Starlight docs. Quickstart, reason codes and SDK pages are generated from their sources; the Scalar API reference is rendered from `api/openapi.yaml`, self-hosted |
| `infra` | OpenTofu for AWS (VPC, RDS, Valkey, KMS, ECS Fargate, ALB, CloudFront with JA4, S3), plus one `Dockerfile` for the three images. See `infra/README.md` |

**Built:** every MVP component in `docs/15-architecture.md`. What is unverified and what to build next: [docs/next-steps.md](docs/next-steps.md).

## Key principle

> Do not promise 100% detection. Reduce false positives and improve the company's ability to identify *likely* repeat-trial abuse.
