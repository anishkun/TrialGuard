# 16. Build status: what the MVP set out to build, and what is built

**Status as of 28 September 2026.** Everything below is on `main`, and CI passes. There are 310 tests: 292 JavaScript and 18 Python.
- **What was planned:** [03-scope.md](03-scope.md) §3.2, [04-requirements.md](04-requirements.md) and [11-pricing.md](11-pricing.md) §11.4.
- **How it was built:** [15-architecture.md](15-architecture.md), with every deviation logged in §15.16.
- **What to do next:** [next-steps.md](next-steps.md).

Status key:
- **Built:** implemented and covered by automated tests.
- **Built, needs AWS:** implemented and validated, but never run on AWS.
- **Partial:** part of the requirement is in; the table says which part.
- **Not built:** open. The reason is in the table.

## 16.1 Summary

| | |
|---|---|
| MVP scope items (§3.2) | All built. ASN and country need an IPinfo token to switch on |
| Must functional requirements (27) | 26 built; FR-2.3 partial (ASN and country need the IPinfo token, and the paid VPN vendor is still to be chosen) |
| Should functional requirements (10) | All built |
| Could functional requirements (3) | CSV export built, per-customer weights partial, Go/Ruby/PHP SDKs not built |
| Non-functional requirements (28) | 26 built (4 of them need a first AWS deploy to confirm); NFR-4.1 partial; NFR-1.4 (100 evaluations/s) handled on a CI runner, but the latency tail is too noisy there to judge; still to measure on staging |
| Not in the MVP plan, but needed to launch (§11.4) | Free-tier quota, Stripe billing, telemetry and alarms, staging, WAF, promotion deploys |
| Blocked on something outside the code | AWS account, Stripe account, IPinfo token, VPN vendor bake-off, email provider, iOS devices for the Safari checks (issue #5) |

## 16.2 MVP scope (§3.2), item by item

| Scope item | Status | Where |
|---|---|---|
| `POST /v1/signups/evaluate`: score, action, reasons, linked signups, `signup_id` | Built | `apps/api`, `packages/engine` |
| Shadow mode per customer | Built | engine `decide`, dashboard settings |
| **Email signals:** disposable domain, plus and dot normalisation, free vs corporate, domain age (RDAP), MX validity, alias patterns | Built | `packages/enrichment`, `packages/linkage` |
| **Network signals:** datacenter, VPN/proxy and Tor reputation (open lists), IP seen on prior trials | Built | `packages/enrichment` |
| **Network signals:** ASN, country | Partial: built, but off until an IPinfo Lite token is set | `ipinfo_token` / `IPINFO_TOKEN` |
| **Device signals:** fingerprint (13 components), dual-written first-party identifier, server-set `HttpOnly` cookie | Built | `packages/sdk-browser`, `setDeviceCookie` in the SDKs |
| **Cross-signup linkage:** email, device, fingerprint, IP+UA, optional phone, recovery email, payment fingerprint | Built | `packages/linkage`, `apps/api/src/evaluate/linkage.ts` |
| **Velocity:** device, IP, subnet and email domain in 1 h and 24 h windows | Built | `apps/api/src/evaluate/velocity.ts` |
| **Behaviour (light):** time to submit, SDK present, headless markers, interaction beacon | Built | SDK + client token |
| Rule-based weighted score, per-customer thresholds, single-tenant scope | Built | versioned YAML rulesets, row-level security |
| Feedback endpoint | Built | `POST /v1/signups/{id}/feedback` |
| Browser SDK (script tag and npm); Node and Python SDKs | Built | 21 KB gzipped; fail-open server SDKs |
| **Dashboard:** keys, thresholds, shadow mode, signup log, overrides, basic stats | Built | `apps/dashboard` |
| Multi-tenant, API-key auth; docs site with quickstart and API reference; test mode | Built | live and test tenants per organisation; `apps/docs` |

## 16.3 Functional requirements (§4)

M = Must, S = Should, C = Could.

| ID | | Requirement (short) | Status | Notes |
|---|---|---|---|---|
| FR-1.1 | M | Evaluate endpoint with optional fields | Built | |
| FR-1.2 | M | Response shape | Built | `score` is `null` only on the Free-plan cap (§11.2) |
| FR-1.3 | M | Works without the SDK; absence is a mild signal | Built | `DEVICE_SDK_ABSENT`; `sdk_absent_neutral` setting for server-only customers |
| FR-1.4 | S | Idempotency key | Built | |
| FR-1.5 | S | `dry_run` | Built | not counted towards the quota |
| FR-2.1 | M | Email normalisation | Built | |
| FR-2.2 | M | Domain classes plus MX | Built | |
| FR-2.3 | M | IP: DC/VPN/proxy/Tor, ASN, country | Partial | ASN and country need the IPinfo token; the paid VPN vendor is still to be chosen |
| FR-2.4 | M | Fingerprint hash and persistent identifier | Built | |
| FR-2.5 | S | Automation and headless markers | Built | BotD plus our own checks |
| FR-2.6 | S | Time on page in the token | Built | |
| FR-2.7 | S | Signed token | Built | HMAC per tenant; forged tokens are scored, not rejected |
| FR-3.1 | M | Hashed identifiers per tenant | Built | per-tenant salt |
| FR-3.2 | M | `linked_signups[]` | Built | |
| FR-3.3 | M | Linkage scoped to the tenant | Built | enforced by row-level security |
| FR-3.4 | M | Paying vs expired-trial links | Built | status multipliers, `LINK_TO_PAYING_ACCOUNT` |
| FR-4.1 | M | 0–100 weighted score | Built | |
| FR-4.2 | M | Reason code and text per rule | Built | integer points that sum to the score |
| FR-4.3 | M | Thresholds via dashboard or API | Built | |
| FR-4.4 | M | Shadow mode | Built | |
| FR-4.5 | S | Allow-lists for domains and IP ranges | Built | Starter and above |
| FR-4.6 | C | Rule weights per customer | Partial | velocity thresholds and the SDK-absent rule are configurable; a per-rule weight editor is deferred (docs/10) |
| FR-5.1 | M | Feedback endpoint | Built | |
| FR-5.2 | M | Feedback in precision/recall | Built | dashboard accuracy box |
| FR-5.3 | S | Links to `confirmed_legit` stop counting | Built | multiplier 0 |
| FR-6.1 | M | Sign-up, organisation, live and test keys, revoke | Built | key roll with a 24-hour grace period |
| FR-6.2 | M | Signup list with filters | Built | |
| FR-6.3 | M | Detail view with every signal and rule | Built | |
| FR-6.4 | M | Mark legit or abuse | Built | |
| FR-6.5 | S | Stats: per day, top reasons, precision/recall | Built | |
| FR-6.6 | M | Thresholds, shadow mode, allow-lists | Built | with a live preview of the effect |
| FR-6.7 | C | CSV export | Built | Growth and above; emails masked |
| FR-7.1 | M | CDN and npm browser SDK | Built, needs AWS | CDN bucket and distribution are in the infrastructure; npm publishing not done yet |
| FR-7.2 | M | Node and Python SDKs | Built | contract tests against `api/openapi.yaml`; not yet published to npm or PyPI |
| FR-7.3 | M | Quickstart under 60 minutes | Built | onboarding checklist in the dashboard |
| FR-7.4 | S | Test mode with deterministic scores for documented inputs | Built | with a test key, `<name>@trialguard.test` scores fixed signals through the real engine (`packages/engine/src/test-inputs.ts`); the docs table (Guides → Test mode) is generated by running the engine |
| FR-7.5 | C | Go, Ruby, PHP SDKs | Not built | Could; not planned for the MVP |
| FR-8.1 | M | Delete by id and by email | Built | also in the dashboard |
| FR-8.2 | M | Raw PII only within retention | Built | purge job every 15 minutes |
| FR-8.3 | S | Retention per tenant | Built | capped by plan |

## 16.4 Non-functional requirements (§4)

| ID | Requirement (short) | Status | Notes |
|---|---|---|---|
| NFR-1.1 | p95 < 300 ms, p99 < 800 ms | Built, needs AWS | measured p95 10 ms locally; p95 and p99 alarms in place |
| NFR-1.2 | Cached, time-limited lookups that degrade | Built | per-step metrics and error counts |
| NFR-1.3 | SDK < 50 KB, non-blocking | Built | 21 KB gzipped, checked by a test |
| NFR-1.4 | 100 evaluations per second per tenant | Partial | One API process on a GitHub runner, with real Postgres and Valkey, answers every request at 100/s for one tenant with a median of about 8 ms. But p99 ranged from 69 to 1,274 ms across six runs of the same code (four met NFR-1.1, two missed), so the runner can't give the verdict. At 200/s through one process (two tenants at 100/s each) it collapses. The production plan's 0.5 vCPU tasks have half the CPU of that process, so they need measuring on staging (`pnpm load-test`, `.github/workflows/load.yml`) |
| NFR-2.1 | 99.9% target | Built, needs AWS | multi-AZ switch, health checks, alarms |
| NFR-2.2 | SDK timeout and fail-open | Built | |
| NFR-2.3 | Daily backups with point-in-time recovery | Built, needs AWS | RDS 14-day recovery window |
| NFR-3.1 | TLS 1.2+ | Built, needs AWS | CloudFront `TLSv1.2_2021` |
| NFR-3.2 | Hashed, revocable, prefixed keys | Built | |
| NFR-3.3 | Isolation at the data layer | Built | row-level security, verified on real Postgres |
| NFR-3.4 | PII encrypted, identifiers salted | Built | per-tenant data key under KMS |
| NFR-3.5 | Signed client token | Built | |
| NFR-3.6 | Rate limit per key | Built | shared across API tasks through Valkey |
| NFR-4.1 | Processor role, DPA | Partial | DPA outline in `docs/legal`; needs counsel |
| NFR-4.2 | Data minimisation, no cross-tenant sharing | Built | |
| NFR-4.3 | Deletion within 30 days | Built | immediate, through the API |
| NFR-4.4 | Documented fingerprinting, consent-gated init | Built | `autoInit: false`; disclosure text in `docs/legal` |
| NFR-4.5 | Single disclosed region | Built | `eu-central-1` by default |
| NFR-5.1 | Fully explainable score | Built | |
| NFR-5.2 | Country never scored on its own | Built | only as IP country ≠ browser timezone |
| NFR-5.3 | Defaults lean to few false positives | Built | shadow mode on by default |
| NFR-6.1 | Declarative, versioned rules | Built | |
| NFR-6.2 | Ruleset version on every evaluation | Built | re-scoring loads the stored version |
| NFR-6.3 | Health checks and metrics | Built | `/health`, OpenTelemetry export, CloudWatch alarms |
| NFR-6.4 | List refresh without downtime | Built | S3 publish, in-memory swap |
| NFR-7.1 | Consistent error codes | Built | |
| NFR-7.2 | Versioned `/v1` | Built | |
| NFR-7.3 | Quickstart tested in CI | Built | `apps/api/test/quickstart.test.ts` runs the Node, Python, cURL, feedback and deletion blocks from `docs/quickstart.md` against the real API; the browser test builds its page from the doc's HTML and submit blocks |

## 16.5 Built beyond §3, because launch needs it

§11.4 lists what pricing requires the code to support. None of it was in the §3 MVP list, and all of it is now built:

| Item | Status |
|---|---|
| Free-tier quota: over 2,000 a month, `allow` with `score: null` and a warning, never a 4xx | Built |
| Feature flags per plan: enforcement, allow-lists, retention, CSV export | Built |
| Stripe Checkout, Customer Portal, webhooks setting the plan | Built; not yet run against a real Stripe account |
| Overage reported to Stripe from daily usage | Built |
| Plan changes: upgrades immediate | Built (Starter to Growth) |
| Plan changes: downgrades at period end | **Not built** (needs a Stripe subscription schedule) |
| Seats per plan | **Not built** (single-owner organisations in the MVP) |

Operations work that the MVP needs before real traffic:

| Item | Status |
|---|---|
| Staging environment (same stack, smaller) | Built, needs AWS |
| Production deploys promote the images staging ran | Built, needs AWS |
| WAF on API and dashboard | Built, needs AWS |
| Alarms (latency, errors, resources, job and webhook failures) | Built, needs AWS |
| Metrics, traces, PII-scrubbed error reporting | Built; verified against a real exporter and a real error envelope |
| Dashboard onboarding checklist and security-events screen | Built |

## 16.6 What is left for the MVP

In the order they unblock design partners:

1. **Deploy.** A first `tofu apply` of staging, then production, and a first run of the deploy workflow. Needs an AWS account and an OIDC deploy role.
2. **Turn on the rest of the network signals.** Set the IPinfo Lite token. Then run the §9.1 VPN vendor bake-off and plug in the winner.
3. **Billing for real.** A Stripe test-mode run in staging: checkout, upgrade, cancellation, a day of metered usage.
4. **Load test against staging** (NFR-1.4). The harness exists. Runner results are informational, because the latency tail varies too much there. Size the Fargate tasks from a staging run, and tune the load-shedding cap from it.
5. **Publish the SDKs** to npm and PyPI, and the browser bundle to the CDN (the deploy workflow does the CDN).
6. **Self-serve downgrades** and switching new sign-ups to the Free plan once billing is live.
7. **Email verification** on dashboard sign-up, after choosing an email provider.
8. **Safari on iOS** and the real 7-day wipe (issue #5). WebKit runs in CI, and macOS Safari has been checked by hand.
9. **Legal:** counsel review of the DPA and disclosures.
