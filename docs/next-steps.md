# Next steps

Status of the build and what to pick up next. Updated 28 September 2026, after test mode (FR-7.4) and running the quickstart's code blocks in CI (NFR-7.3) landed. Design decisions and deviations are logged in [15-architecture.md §15.16](15-architecture.md). For planned against built, requirement by requirement, see [16-build-status.md](16-build-status.md).

## Built and verified

310 tests pass locally (292 JavaScript, 18 Python). 19 of them run in a real browser (the SDK suite in both Chrome and WebKit), and 4 need a real Valkey (they run in CI).

| Area | Where | How it is verified |
|---|---|---|
| Risk engine, rulesets | `packages/engine` | §7.3 scenarios as fixtures, versioned rulesets, drift test for embedded YAML |
| Enrichment | `packages/enrichment` | Unit tests plus a live run against the real upstream lists |
| Database, RLS, roles | `packages/db`, migrations 0001–0004 | Cross-tenant read, write and delete denied under PGlite; a run against real Postgres (below) |
| API | `apps/api` | End-to-end tests, a real-browser quickstart run, both server SDKs run against it |
| Free-tier quota | `apps/api/src/evaluate/quota.ts` | Cap, reset at the UTC month, test/live separation, dry runs, paid plans uncapped |
| Rate limits across tasks | `apps/api` | Two API instances sharing one Valkey share one limit (CI) |
| Browser SDK | `packages/sdk-browser` | Unit tests, a real Chrome run, a bundle-size budget (21 KB gzipped) |
| Node and Python SDKs | `packages/sdk-node`, `sdks/python` | Unit tests, contract tests against `api/openapi.yaml`, live API tests |
| Worker | `apps/worker` | Every job tested against PGlite and fake upstreams; BullMQ against real Valkey (CI) |
| Billing | `apps/dashboard/lib/billing.ts`, `report-usage` job | Checkout, portal, upgrade, webhook signature, out-of-order and superseded events, meter reporting, against an in-memory Stripe |
| Telemetry | `packages/telemetry` | Metrics per step in-process; a real OTLP export and a real Sentry envelope, checked for PII |
| Dashboard | `apps/dashboard` | Data-layer tests, plus an 11-step real-browser journey: onboarding checklist, CSV export, security events, billing page, cross-organisation isolation |
| Docs site | `apps/docs` | Build test: every page present, every reason code documented, the test-mode table matches the engine, no third-party requests |
| Test mode (FR-7.4) | `packages/engine/src/test-inputs.ts`, `apps/api` | Each input reaches its documented action; the API returns the engine's score whatever else is sent; nothing links or counts; live keys unaffected |
| Quickstart (NFR-7.3) | `docs/quickstart.md` | Its Node, Python, cURL, feedback and deletion blocks run against the real API, and its browser blocks in Chrome, including with the SDK script blocked |
| Infrastructure | `infra/` | `tofu fmt` and `tofu validate` for staging and production (OpenTofu 1.12.6, AWS provider 6.x) |

Found by running the quickstart's own code blocks (28 September), and fixed in the doc:
- The browser `fetch` sent JSON without a `Content-Type`, so an Express backend got an empty body.
- With the CDN script blocked (ad blocker), `TrialGuard.getToken()` threw after `preventDefault()`, so the signup never went through.
- The Python block used `os.environ` without `import os`.
- The cURL body's `…` placeholders are sent as invalid UTF-8 by Git Bash's curl on Windows; they are ASCII now.

Verified on 25 September, and no longer open:
- **Real Postgres and Valkey.** With `docker compose`, the stack ran against real Postgres and Valkey:
  - migrations and login roles;
  - API, worker and dashboard on `postgres.js`, as `tg_api`, `tg_worker` and `tg_dashboard`;
  - 60 concurrent evaluations across two tenants with no cross-tenant reads, deletion, the purge job;
  - dashboard sign-up in Chrome.
- **Docker images.** All three images start and serve against compose. The API and worker images used to build but crash on start (tsx resolution). CI now starts each image instead of only building it.
- **BullMQ against real Valkey.** The test was silently skipped in CI (Turbo dropped `VALKEY_URL`); it now runs.
- **Python 3.9.** CI's matrix passes on 3.9 and 3.13.

## Unverified: needs an AWS account or a Mac

1. **AWS.** Staging and production pass validation but have never been applied. Apply staging first (infra/README.md). Things to check:
   - ACM validation;
   - the CloudFront to ALB `origin-*` hostnames;
   - that `CloudFront-Viewer-JA4-Fingerprint` reaches the API;
   - ECS secrets with `:username::` JSON keys;
   - the migrate task creating roles on RDS (`rds.force_ssl=1`);
   - the WAF rules not blocking the SDK or the dashboard;
   - that the alarms arrive.
2. **Deploy workflow.** `.github/workflows/deploy.yml` has never run. It needs an OIDC deploy role and the GitHub environments `staging` and `production` with the variables listed in its header. Production refuses to deploy a commit that staging has not run.
3. **Stripe for real.** Tested against an in-memory Stripe and Stripe's own signature code. Set up test mode as in infra/README.md "Billing" and run a checkout, an upgrade, a cancellation and a day of metered usage in staging.
4. **Safari on iOS, and the real 7-day timer.** Tracked in issue #5.
   - **WebKit** (Safari's engine) runs the browser SDK suite in CI next to Chrome. The storage wipe is simulated.
   - **macOS Safari** was checked by hand on 28 September (issue #5):
     - first and second visit;
     - the storage wipe that keeps the HttpOnly cookie (`DEVICE_ID_CONFLICT`, same device id);
     - a full wipe;
     - a relaunch;
     - private windows, with fingerprint linkage holding while fingerprinting protection is on for Private Browsing.
   - **Still open:**
     - iPhone and iPad Safari;
     - the `Secure` cookie on `http://localhost`;
     - the real 7-day wipe, which needs staging.

## Still to build

1. **IPinfo Lite token.** Without it, ASN, country and `IP_GEO_TZ_MISMATCH` never fire. Set `ipinfo_token` in OpenTofu or `IPINFO_TOKEN` for the worker.
2. **Paid VPN/proxy vendor.** Run the §9.1 bake-off (IPinfo Privacy against MaxMind Anonymous IP), then implement an `IpIntelProvider` for the winner. `LayeredIpIntel` already takes it as its second argument.
3. **Self-serve downgrades.** Growth to Starter at the end of the period (§11.4) needs a Stripe subscription schedule. Until then customers cancel in the portal or write to support.
4. **Plan for new sign-ups.** New organisations still start on Growth (design-partner terms, §11.5). Once billing is live, switch self-serve sign-ups to Free in `createOrganisation`.
5. **Email verification on dashboard sign-up.** Better Auth supports it, but it needs a transactional-email sub-processor, which has not been chosen.
6. **Grafana boards and alert rules** for the exported metrics: enrichment latency and errors per step, cache hit rate, reference staleness.
7. **Teams and roles** in the dashboard (deferred in docs/10).
8. **Load test against staging** (NFR-1.4). The harness is built: `pnpm load-test` against any API, and the `load` workflow on a Linux runner.
   - **Runner results:** one API process with real Postgres and Valkey, one tenant at 100/s. Every request was answered and the median was about 8 ms in every run.
     - The tail varies widely on shared runners: across six runs of the same code, p99 ranged from 69 to 1,274 ms. Four runs met NFR-1.1 and two missed it, with a clean API log.
     - So runner results are informational only. Staging gives the verdict.
   - **Past capacity (200/s through one process):**
     - Without load shedding, runs answered between 74% and 100% of requests, with p99 from 1.6 s to the 5 s client timeout.
     - With shedding, every request was answered. Between 72% and 94% were scored, the rest refused with a fast `503 overloaded`, which the SDKs fail open on. p99 was 0.7–1.6 s.
   - **Still to do:**
     - measure one 0.5 vCPU Fargate task, which has half the CPU of the runner's process, and size the tasks and autoscaling from that;
     - tune `SHED_MAX_INFLIGHT` from that measurement. At the default of 100, served requests under overload wait about 0.5 s at p50 and up to 1.6 s at p99. A lower cap sheds more and keeps them faster, but may shed during normal spikes.
9. **Publish the SDKs** to npm (`@trialguard/sdk`, `@trialguard/node`) and PyPI (`trialguard`).

## Open decisions for the team

- US or EU region for launch. Default is `eu-central-1`; switching is one variable.
- GlitchTip (self-hosted) or Sentry SaaS for errors. The code works with both; only the DSN differs.
- A transactional-email provider (blocks email verification).
- Whether `LINK_COUNT_3PLUS` and the rounding rule (§7, changed during the build) match what the design partners expect.
- Whether the CSV export should include raw emails. It masks them now, with `external_user_id` as the join key.
