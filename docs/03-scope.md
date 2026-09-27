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
| **Device / browser** | Client-side fingerprint from the SDK (canvas, WebGL, audio context, fonts, screen, timezone, language, user-agent), persistent first-party identifier **dual-written**: SDK localStorage + JS cookie *and* a server-set `HttpOnly` cookie on the customer's domain (Safari caps JS-written storage at 7 days — see §14.3.4), fingerprint seen on prior trials |
| **Cross-signup linkage** | Any exact match on: normalised email, device identifier, fingerprint hash, IP + user-agent combination, (optional) phone hash, (optional) recovery-email hash, (optional) payment-method fingerprint supplied by the customer |
| **Velocity** | Signups per device / IP / IP subnet / email domain in 1 h and 24 h windows — counters over identifiers already stored; catches account farming that linkage-to-expired-trial misses (§14.3.10) |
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
| **Face / biometric verification** | Biometric identifiers are GDPR Art. 9 special-category data and require explicit consent (and, in Illinois, written BIPA consent with statutory damages). Never collected, in any version. Customers may wire a biometric vendor behind our `verify` action themselves (§14.3.8) |
| **WebAuthn / passkeys as a signal** | Credential IDs are unique per credential and the spec prevents a relying party from detecting existing credentials — zero linkage power by design (§14.3.14). Customers may offer a passkey as a `verify` step; TrialGuard has nothing to build |
| **Phone line-type / VoIP detection** | Needs the raw number (not a hash) and a per-lookup vendor; v1.1 after the second legal pass (§14.3.2) |
| **Mobile SDKs (iOS / Android)** | Web-first; most PLG trials start on web |
| **Enterprise features:** SSO, audit logs, SLA, on-prem, regional data residency | Not needed for design partners |
| **Automatic enforcement inside the customer's product** | TrialGuard returns a recommendation; the customer's code acts on it |

## 3.4 Explicitly deferred (future scope)

Ordered roughly by expected priority after MVP:

1. **v1.1 signal additions** (§14.5) — phone line-type (non-fixed VoIP), card BIN prepaid/virtual, a scoring rule for the TLS (JA4) fingerprint (the hash itself is collected in the MVP via CloudFront, §15.4), HTTP header order, `verification_failed` feedback outcome.
2. **Adaptive / learned scoring** — train on feedback data; per-customer calibration; learned fuzzy fingerprint matching.
3. **Email digital footprint / minimum email age** — vendor-backed mitigating signal for consumer addresses; only if shadow-mode data shows the `verify` band is too wide (§14.3.16).
4. **Behavioural pattern detection** — trial-usage patterns that look like extraction (e.g. burn all credits in 1 hour, then abandon); recovery/verification patterns on post-signup events.
5. **Additional events** — referral claim, coupon redemption, credit grant, plan downgrade — scored with the same engine; impossible-travel on login events.
6. **Opt-in cross-customer identity graph** — with explicit legal basis, hashing, and consent framework.
7. **Mobile SDKs.**
8. **Enterprise tier** — SSO, audit logs, data residency, SLA.
9. **Broader "SaaS growth-abuse prevention platform"** positioning.

*Velocity rules were originally deferred here and were promoted into the MVP by the signal analysis (§14.3.10).*

## 3.5 MVP boundaries summary

| In MVP | Out of MVP |
|--------|------------|
| Signup-time scoring API | ML models |
| Email / IP / device / linkage / velocity signals | Cross-customer identity graph |
| Server-set device cookie (survives Safari's 7-day cap) | Face / biometric verification, passkeys as a signal |
| Rule-based weighted score | Performing OTP / CAPTCHA |
| `allow` / `verify` / `restrict` recommendation | Payment fraud |
| Shadow mode | Referral / coupon abuse |
| Feedback endpoint | Mobile SDKs |
| JS + Node + Python SDKs | Enterprise / SSO / on-prem |
| Minimal dashboard | In-session monitoring |
