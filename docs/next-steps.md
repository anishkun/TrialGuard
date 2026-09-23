# Next steps

Status of the build and what to pick up next. Updated 24 September 2026, after the worker, dashboard, docs site and infrastructure landed. Design decisions and deviations are logged in [15-architecture.md §15.16](15-architecture.md).

## Built and verified

Everything below is covered by tests that pass locally: 247 tests (230 JavaScript, 17 Python). 10 of them run in a real browser.

| Area | Where | How it is verified |
|---|---|---|
| Risk engine, rulesets | `packages/engine` | §7.3 scenarios as fixtures, versioned rulesets, drift test for embedded YAML |
| Enrichment | `packages/enrichment` | Unit tests plus a live run against the real upstream lists |
| Database, RLS, roles | `packages/db`, migrations 0001–0002 | Cross-tenant read, write and delete denied under PGlite with real Postgres semantics |
| API | `apps/api` | End-to-end tests, a real-browser quickstart run, both server SDKs run against it |
| Browser SDK | `packages/sdk-browser` | Unit tests, a real Chrome run, a bundle-size budget (21 KB gzipped) |
| Node and Python SDKs | `packages/sdk-node`, `sdks/python` | Unit tests, contract tests against `api/openapi.yaml`, live API tests |
| Worker | `apps/worker` | Every job tested against PGlite and fake upstreams |
| Dashboard | `apps/dashboard` | Data-layer tests, plus a 7-step real-browser journey that includes cross-organisation isolation |
| Docs site | `apps/docs` | Build test: every page present, every reason code documented, no third-party requests |
| Infrastructure | `infra/` | `tofu fmt` and `tofu validate` (OpenTofu 1.12.6, AWS provider 6.x) |

## Unverified: check first next session

These were written but could not be exercised on the development machine.

1. **Docker images.** Docker Desktop was not running, so `docker build --target api|worker|dashboard` has never run locally. CI's `images` job builds them; check its result on PR #1. Points most likely to break:
   - the `pnpm install --filter` subsets;
   - `tsx` resolving workspace TypeScript inside the image;
   - the dashboard's standalone output paths.
2. **BullMQ against real Valkey.** `apps/worker/test/worker.test.ts` includes an end-to-end queue test that is skipped without `VALKEY_URL`. CI runs it with a Valkey service container. Confirm it passes. Locally: `docker compose up -d` and `VALKEY_URL=redis://localhost:6379 pnpm --filter @trialguard/worker test`.
3. **Real Postgres.** Every database test uses PGlite. Run the full stack once against `docker compose` Postgres:
   - migrate, with the login-role creation;
   - API, worker and dashboard on `postgres.js`;
   - `SET LOCAL` under a real connection pool.
4. **AWS.** The infrastructure has passed validation but has never been applied. First `tofu apply` in a sandbox account:
   - ACM validation;
   - the CloudFront to ALB `origin-*` hostnames;
   - that the `CloudFront-Viewer-JA4-Fingerprint` header actually reaches the API;
   - ECS secrets with `:username::` JSON keys;
   - the migrate task creating roles on RDS (`rds.force_ssl=1`).
5. **Deploy workflow.** `.github/workflows/deploy.yml` has never run. It needs an OIDC deploy role and the repository variables `AWS_ROLE_ARN`, `AWS_REGION`, `DOMAIN` and `TOFU_BACKEND_BUCKET`.
6. **Safari and WebKit.** The Safari 7-day storage case is simulated in Chrome by wiping script storage. It has not been tested in WebKit itself; that needs a Playwright WebKit download or a Mac.
7. **Python 3.9.** Tested locally on 3.12. CI's `python-sdk` job runs 3.9 and 3.13.

## Still to build

In rough priority order for design partners:

1. **Free-tier quota** (§11.2). Over 2,000 evaluations a month, return `allow` with a `quota_exceeded` warning header, never a 4xx. The counter already exists (`tenants.evaluations_this_period`); the API contract needs a nullable `score` or a separate field.
2. **Billing** (§15.9). Stripe Checkout and Customer Portal, usage meters reported by the worker, and plan changes from webhooks updating `tenants.plan`. Design partners are on Growth for free until then.
3. **Observability** (NFR-6.3). OpenTelemetry traces and metrics:
   - latency per enrichment step;
   - provider error rate;
   - cache hit rate;
   - list staleness.
   Plus CloudWatch alarms, and GlitchTip or Sentry with PII scrubbing. Logs already go to CloudWatch.
4. **Rate limits across tasks.** `@fastify/rate-limit` keeps state per process; point it at Valkey.
5. **IPinfo Lite token.** Without it, ASN, country and `IP_GEO_TZ_MISMATCH` never fire. Set `ipinfo_token` in OpenTofu or `IPINFO_TOKEN` for the worker.
6. **Paid VPN/proxy vendor.** Run the §9.1 bake-off (IPinfo Privacy against MaxMind Anonymous IP), then implement an `IpIntelProvider` for the winner. `LayeredIpIntel` already takes it as its second argument.
7. **Staging environment.** `infra/envs/staging`, the same modules with smaller sizes.
8. **Dashboard follow-ups:**
   - CSV export (FR-6.7, Growth plan);
   - the onboarding checklist that polls for the first token and first signup;
   - security events (forged tokens) surfaced, which are already logged;
   - teams and roles, which are deferred.
9. **Email verification on dashboard sign-up.** Better Auth supports it but it needs a transactional-email sub-processor, which has not been chosen.
10. **WAF** in front of CloudFront, and a staging-to-production promotion flow.

## Open decisions for the team

- US or EU region for launch. Default is `eu-central-1`; switching is one variable.
- Stripe or Lago for billing.
- GlitchTip (self-hosted) or Sentry SaaS for errors.
- Whether `LINK_COUNT_3PLUS` and the rounding rule (§7, changed during the build) match what the design partners expect.
