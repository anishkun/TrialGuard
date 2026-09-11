# 3. Scope & MVP Definition

## 3.1 Scope principle

The MVP exists to answer one question with real customers: **"Does combining multiple weak signals into one calibrated score materially help a SaaS company catch repeat trialers without hurting honest signups?"**

Everything in the MVP serves that question. Everything else is deferred.

## 3.2 What the MVP WILL do

### Core: signup risk scoring

- **`POST /v1/signups/evaluate`** — the customer's backend sends signup signals; TrialGuard returns:
  - `score` (0–100) — abuse probability
  - `action` — `allow` | `verify` | `restrict`, based on the customer's configured thresholds
  - `reasons[]` — human-readable explanations (e.g. `"disposable email domain"`, `"device seen on 3 prior trials"`)
  - `linked_signups[]` — IDs of prior signups at the same customer that share strong signals
  - `signup_id` — for later feedback
- **Shadow mode** per customer — return scores but always recommend `allow`, so customers can evaluate before enforcing.

### Signals collected in the MVP

| Category | Signals |
|----------|---------|
| **Email** | Disposable / temporary domain, plus-addressing and dot-trick normalisation (Gmail), free vs. corporate domain, domain age (via DNS/WHOIS lookup), MX validity, common alias patterns |
| **Network** | IP address, IP reputation (datacenter / VPN / proxy / Tor), ASN, geo (country-level), IP seen on prior trials |
| **Device / browser** | Client-side fingerprint from the SDK (canvas, WebGL, fonts, screen, timezone, language, user-agent), persistent first-party identifier (localStorage + cookie), fingerprint seen on prior trials |
| **Cross-signup linkage** | Any exact match on: normalised email, device identifier, fingerprint hash, IP + user-agent combination, (optional) phone hash, (optional) payment-method fingerprint supplied by the customer |
| **Behavioural (light)** | Time from page load to submit, whether the SDK was present at all, whether headless/automation markers were detected |

### Risk engine

- **Rule-based, weighted scoring** — each signal contributes points; combined into a 0–100 score. No ML in the MVP; the rules are transparent and the weights are tunable.
- **Per-customer thresholds** for `verify` and `restrict` (defaults: `verify >= 50`, `restrict >= 80`).
- **Scoped to a single customer's data** — signup history at customer A is never used to score customer B in the MVP.

### Feedback loop

- **`POST /v1/signups/{id}/feedback`** — the customer reports the outcome: `confirmed_abuse`, `confirmed_legit`, `converted_to_paid`. Used to measure precision/recall and tune weights.

### SDK

- **JavaScript browser SDK** (`<script>` tag or npm) that collects device signals and returns an opaque `client_token` for the backend to forward.
- **Server SDKs:** Node.js and Python (thin wrappers around the REST API).

### Dashboard (minimal)

- API key management, thresholds, shadow-mode toggle.
- Signup log: list of evaluated signups with score, action, reasons, linked signups.
- Manual override on a signup (mark as legit / abuse).
- Basic stats: signups per day by action, top reasons.

### Platform

- Multi-tenant, API-key authenticated.
- Documentation site with quickstart and API reference.
- Sandbox / test mode with fake data.

## 3.3 What the MVP WILL NOT do

| Not in MVP | Reason |
|------------|--------|
| **Machine-learning models** | Need labelled data first; rules are transparent and good enough to validate the concept |
| **Cross-customer identity graph** (linking abusers across different customers) | Major privacy/legal implications and consent requirements; also requires scale to be useful |
| **Phone verification / OTP delivery** | Customers already have providers (Twilio etc.); TrialGuard *recommends* verification, it doesn't perform it |
| **Payment-method fraud checks** | Out of domain; customers use Stripe Radar etc. TrialGuard can *accept* a card fingerprint as a signal |
| **Bot / CAPTCHA protection** | Separate problem; can integrate later |
| **Login-time or in-session monitoring** | MVP scores at signup only |
| **Referral, coupon, or free-credit abuse** | Future scope — same engine, different events |
| **Account farming / bulk detection at scale** | Partially caught by linkage; dedicated velocity rules deferred |
| **Mobile SDKs (iOS / Android)** | Web-first; most PLG trials start on web |
| **Enterprise features:** SSO, audit logs, SLA, on-prem, regional data residency | Not needed for design partners |
| **Automatic enforcement inside the customer's product** | TrialGuard returns a recommendation; the customer's code acts on it |

## 3.4 Explicitly deferred (future scope)

Ordered roughly by expected priority after MVP:

1. **Adaptive / learned scoring** — train on feedback data; per-customer calibration.
2. **Velocity and account-farming rules** — N signups from one fingerprint/IP/ASN in a time window.
3. **Behavioural pattern detection** — trial-usage patterns that look like extraction (e.g. burn all credits in 1 hour, then abandon).
4. **Additional events** — referral claim, coupon redemption, credit grant, plan downgrade — scored with the same engine.
5. **Opt-in cross-customer identity graph** — with explicit legal basis, hashing, and consent framework.
6. **Mobile SDKs.**
7. **Enterprise tier** — SSO, audit logs, data residency, SLA.
8. **Broader "SaaS growth-abuse prevention platform"** positioning.

## 3.5 MVP boundaries summary

| In MVP | Out of MVP |
|--------|------------|
| Signup-time scoring API | ML models |
| Email / IP / device / linkage signals | Cross-customer identity graph |
| Rule-based weighted score | Performing OTP / CAPTCHA |
| `allow` / `verify` / `restrict` recommendation | Payment fraud |
| Shadow mode | Referral / coupon abuse |
| Feedback endpoint | Mobile SDKs |
| JS + Node + Python SDKs | Enterprise / SSO / on-prem |
| Minimal dashboard | In-session monitoring |
