# 14. Signal Analysis — What Goes in the MVP and What Waits

**Status:** research draft, web-verified 22 September 2026. Sources in §14.7. This document decides which of the sixteen candidate signals TrialGuard collects in the MVP, which come later, and which it should never collect. It feeds the rule catalogue (§7), the client-token spec (§8), the data sources (§9) and the scope (§3), and lists the changes those documents need in §14.6.

## 14.1 The question each signal has to answer

TrialGuard's job is narrow: *has this person had a trial here before?* A signal is only worth collecting if it helps answer that question **at signup time**, for a **single customer's data**, in **under ~300 ms**, without a black-box vendor score. Every candidate is rated on six criteria:

| Criterion | What it measures | Why it matters |
|---|---|---|
| **Linkage power** | If two signups share this value, how likely are they the same person? | This is the product. Only strong linkage can justify `restrict` (the linkage gate, §7.1) |
| **Evasion cost** | What does an abuser have to do to change the value? | Free-to-change signals (email, IP via VPN) catch only lazy abusers; expensive-to-change signals (card, phone) catch determined ones |
| **False-positive risk** | How often do two *different* honest people share the value? | Shared IPs, shared family devices, identical corporate laptops |
| **Collection cost** | Latency, vendor fees, engineering effort | The MVP budget is one paid vendor (§9.8) |
| **Privacy / legal burden** | GDPR basis, special-category data, consent requirements | Anything needing explicit consent at signup kills conversion and is out |
| **Availability** | Can we actually get it from a web signup form? | Some signals only exist after login, payment, or on mobile |

Ratings use **High / Medium / Low** with the direction stated so that "High" is always the good direction for TrialGuard.

## 14.2 Verdict table

| # | Signal | Linkage power | Evasion cost | FP risk (low = good) | Collection cost (low = good) | Privacy burden (low = good) | Verdict |
|---|---|---|---|---|---|---|---|
| 1 | Email | High (normalised) | Low | Low | Low | Low | **MVP — core** |
| 2 | Phone number | High | Medium–High | Low | Low (hash pass-through) / Low (line type, $0.008) | Medium | **MVP — pass-through hash**; line-type check in v1.1 |
| 3 | Public IP | Low | Low | High | Low (one vendor) | Low | **MVP — corroboration only** |
| 4 | Device ID (persistent first-party identifier) | High (when present) | Low (clear cookies) | Medium (shared devices) | Low | Low | **MVP — core, but must be a server-set cookie** (§14.3.4) |
| 5 | Browser / device characteristics (fingerprint) | Medium | Medium | Medium | Medium | Low–Medium | **MVP — corroboration**, honest about ~40–60% accuracy without server-side ML |
| 6 | Cookies / local storage | — | — | — | — | — | Same thing as #4; not a separate signal |
| 7 | Payment-method fingerprint | Very high | High | Very low | Zero (customer supplies Stripe's `card.fingerprint`) | Low | **MVP — pass-through**, weight raised |
| 8 | Face verification | High | Very high | Low | Very high | **Special category** | **Never** (§14.3.8) |
| 9 | Signup behaviour (timing, interaction, headless) | None (anomaly, not linkage) | Medium | Low–Medium | Low (in SDK) | Low | **MVP — light**; keystroke/mouse dynamics later |
| 10 | Account-creation velocity | Medium (farming pattern) | Medium | Low if windows are sane | Very low (counters over data we already store) | Low | **Promote to MVP** (§14.3.10) — reverses §3.4 item 2 |
| 11 | API / request behaviour | None (tampering, not linkage) | High | Very low | Low (already in token spec) | Low | **MVP — the token checks only**; broader request-pattern analysis later |
| 12 | Referral graph | Medium | Medium | Medium | Medium (new event type) | Low | **v2** — with the "additional events" work |
| 13 | Location / time patterns | Low | Low | High | Low | Low | **MVP — only the IP-geo vs timezone mismatch**; impossible-travel needs login events, later |
| 14 | WebAuthn / passkey credential | **None** by design | — | — | — | — | **Never as a signal** (§14.3.14); optionally a `verify` method the customer offers |
| 15 | Recovery / verification patterns | Medium | Medium | Low | Medium (needs post-signup events) | Low | **v1.x** — after event ingestion beyond signup exists |
| 16 | *(added)* Email digital footprint / email age | Medium (mitigating) | High | Low | Medium (vendor, per lookup) | Medium | **v1.x** — only if feedback shows too many `verify` on honest consumer signups |

Summary: **the MVP collects 1, 2 (hash), 3, 4, 5, 7 (pass-through), 9 (light), 10 (basic), 11 (token checks), 13 (timezone mismatch).** Everything else is deferred or excluded. This is the existing scope (§3.2) plus velocity, plus one structural fix to how the device ID is stored.

## 14.3 Signal-by-signal analysis

### 14.3.1 Email — MVP core

What we verified: nothing new needed — disposable-domain lists, MX checks and RDAP domain age are already covered in §9.2–9.5.

**Decision:** unchanged. Normalised-email linkage (`LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL`, +50) remains the single most valuable rule because it costs nothing and catches the most common lazy pattern (`alice+2@gmail.com`).

**Known limit:** an abuser who registers a fresh Gmail account defeats every email rule. That is fine — email is the *cheapest* signal to collect and the *cheapest* to evade, so it is the floor, not the ceiling. The device, payment and phone signals exist to catch what email misses.

**Not in MVP — digital footprint.** SEON's Email API checks whether an address is registered on 290+ platforms (Gravatar, LinkedIn, Spotify, …), returns breach history, and estimates a *minimum email age* from the earliest breach it appears in. That is a genuinely useful **mitigating** signal — an address that is ten years old and on LinkedIn is almost never a trial abuser — but it is a paid per-lookup vendor, it probes third-party sites with the user's email (a data-minimisation question for the LIA), and it mainly helps reduce `verify` on honest consumers rather than catch abusers. Revisit in v1.x if shadow-mode data shows the `verify` band is too wide on `@gmail.com` signups.

### 14.3.2 Phone number — MVP pass-through, line type in v1.1

What we verified: Twilio Lookup's Line Type Intelligence returns `mobile`, `landline`, `fixedVoip`, `nonFixedVoip`, `tollFree`, etc., billed at **$0.008 per request** (basic formatting/validation is free), and Twilio itself markets it for flagging non-fixed VoIP numbers on fraudulent signups.

**Decision, MVP:** accept a **customer-supplied phone hash** (E.164-normalised, SHA-256 with the tenant salt — same treatment as email) for linkage only, exactly as §3.2 already says. Phones are materially harder to rotate than emails, which is why `LINK_PHONE_EXPIRED_TRIAL` sits at +40.

**Decision, v1.1:** add a `PHONE_VOIP_NONFIXED` rule (+20, NETWORK-style cap) backed by a line-type lookup. Non-fixed VoIP (Google Voice, TextNow, Burner) is the phone equivalent of a disposable email. At $0.008 it is cheap enough, but it requires the raw number rather than a hash, which changes the data inventory — so it waits for the second legal pass rather than the first.

**Never:** TrialGuard sending OTPs. §3.3 already says this; nothing found contradicts it.

### 14.3.3 Public IP — MVP, corroboration only

What we verified: Chrome's **IP Protection** (proxying IPs in Incognito) was announced for a 2025 rollout and then **retired in October 2025** along with other Privacy Sandbox APIs; even as designed it only ever applied to *third-party* contexts, never to the first-party site the user is visiting. Consequence: the customer's own signup endpoint keeps seeing the real client IP (or the VPN's), and there is no browser-driven cliff coming for the IP signal.

**Decision:** unchanged. IP stays capped at 30 in NETWORK and `LINK_IP_UA_*` stays the weakest link (+15, halved on CGNAT/education ASNs, zero if allow-listed). Scenarios S2, S10 and S11 are the reason: coworking spaces, campuses and mobile carriers make IP-only linkage a false-positive generator.

**One addition worth making in the MVP:** store the **/24 (v4) or /48 (v6)** prefix alongside the exact IP so that velocity counters (§14.3.10) can group by subnet. This is a schema field, not a rule.

### 14.3.4 Device ID (persistent first-party identifier) — MVP core, with a required design change

What we verified: Safari's ITP caps cookies **set by JavaScript** (`document.cookie`) at **seven days**, and applies the same seven-day cap to all script-writable storage — localStorage, IndexedDB, sessionStorage, service-worker caches. The clock is seven days of Safari use *without visiting the site*. Cookies set by the **server via `Set-Cookie` on a first-party response are exempt** and keep their full TTL, with one exception introduced in Safari 16.4: server-set cookies are also capped at 7 days if the setting host is behind a CNAME to a third party.

Why this matters more for TrialGuard than for analytics vendors: **trials last 7–30 days.** A device ID written by the SDK into localStorage on day 0 is gone on Safari by day 7 if the person doesn't come back — which is exactly what a trial cycler does. The most important linkage window (signup → trial expiry → re-signup) is the window where a JS-only identifier is guaranteed to have evaporated on Safari and iOS (every iOS browser uses WebKit). Firefox's Total Cookie Protection partitions by top-level site but does not expire first-party storage, and Chrome has no equivalent cap.

**Decision:** the device ID must be **dual-written**:

1. The SDK writes it to localStorage and a JS cookie as today (works for Chrome/Firefox/Edge and gives an immediate value for the `client_token`).
2. The **`POST /v1/signups/evaluate` response returns the canonical `device_id`**, and the server SDKs expose a one-line helper that sets it as a **first-party, `HttpOnly`, `Secure`, `SameSite=Lax`, 400-day cookie on the customer's own domain** (`tg_did`). The customer's backend forwards that cookie on the signup response. On subsequent visits the customer's backend sends the cookie value in the evaluate request (`device_id_cookie` field). Whichever of the two identifiers is present wins; if both are present and disagree, that is itself a signal (`DEVICE_ID_CONFLICT`, +10 — the user cleared site data but the HttpOnly cookie survived, or vice versa).

This is the single biggest accuracy improvement available in the MVP and it costs one response field, one helper function and one paragraph in the quickstart. **It is a change to the client-token spec (§8) and the API contract.** Note the CNAME caveat: the cookie must be set from the customer's actual origin, not from a TrialGuard-hosted subdomain CNAMEd to us — which we were never planning, but the quickstart should say so.

**Cookies / local storage (signal #6)** are not a separate signal; they are the storage mechanism for this one. `DEVICE_STORAGE_BLOCKED` (+5) stays as the "SDK ran but could not persist" anomaly.

### 14.3.5 Browser / device characteristics (fingerprint) — MVP, corroboration

What we verified: Fingerprint (the company) states that its open-source **FingerprintJS** achieves roughly **40–60% accuracy** at recognising returning visitors, versus **99.5%** for its commercial product; the gap comes from server-side processing, machine learning over signal history, and fusing fingerprints with cookies and other identifiers — not from collecting more browser attributes. §13 already established that fingerprints do not survive a switch between browsers on the same machine.

**Decision:** unchanged weight (`LINK_FINGERPRINT_EXPIRED_TRIAL` +30, and "device is one thing" merges it with the device ID). The number to plan around is the open-source one: a hand-built canvas/WebGL/fonts/screen/timezone hash will drift on browser updates and collide on identical corporate laptops. That is precisely why the rule catalogue gives it 30 and not 45, and why it can only reach `restrict` in combination with another category. Do not spend MVP engineering trying to close the gap to 99.5%; the way to close it is the server-set cookie above plus, later, learned fuzzy matching over feedback data (§3.4 item 1).

**MVP collection set** (already in §3.2): canvas hash, WebGL vendor/renderer, font list, screen dimensions and DPR, timezone, languages, user-agent + client hints, hardware concurrency, touch support, `navigator.webdriver`. Add **audio-context hash** (cheap, stable, standard in FingerprintJS) and **storage-quota bucket** (a rough incognito indicator). Do **not** collect anything requiring a permission prompt (geolocation, media devices, Bluetooth).

**Two extra things to compute server-side, not client-side**, because they are the parts that resist spoofing: the TLS/HTTP fingerprint (JA4 or equivalent) of the connection that hit the token endpoint, and the HTTP header order. These are cheap if the token endpoint sits behind a proxy that exposes them and they are the first things a headless-browser abuser fails to fake. Mark as **MVP-optional** — include if the hosting layer exposes them for free, otherwise v1.1.

*Update (§15.4, 23 Sept 2026):* the chosen hosting layer does expose it. CloudFront adds a `CloudFront-Viewer-JA4-Fingerprint` header at no extra fee, so the JA4 hash is **collected and stored in the MVP**. No scoring rule uses it until shadow-mode data shows its collision rate. HTTP header order stays v1.1.

### 14.3.6 Cookies / local storage

See §14.3.4. Not a separate signal.

### 14.3.7 Payment-method fingerprint — MVP pass-through, weight raised

What we verified: Stripe's `payment_method.card.fingerprint` is a **unique identifier for a given card number within a Stripe account**; it stays the same across different Customer objects and different tokens for the same card, and Stripe's own support page recommends storing it to detect duplicate cards across users. It differs between Stripe accounts (and between a platform and its connected accounts), which is fine for TrialGuard because history is scoped per tenant anyway.

**Decision:** keep as a customer-supplied pass-through (`payment_fingerprint` on the evaluate request) and **resolve open question 2 from §7.3 in favour of the `LINK_IDENTITY_GRADE` +15 bonus**, so that S16 (same card, everything else fresh) lands at 85 → `restrict`. Rationale: a card is the most expensive identifier to rotate, and virtual-card services (Privacy.com, Revolut disposable cards) produce *different* fingerprints, so a match is near-certain the same person. Only a `converted_to_paid` link (multiplier 0) or `confirmed_legit` should override it.

**Not in MVP:** BIN-level signals (prepaid, virtual-card issuer BIN ranges) — a `CARD_PREPAID_OR_VIRTUAL` rule is a natural v1.1 addition for card-required trials, using the customer-supplied `card.funding` and first six digits, but it needs a BIN list and another data-inventory line.

### 14.3.8 Face verification — never

What we verified: under GDPR, biometric data processed to uniquely identify a person is **special-category data (Art. 9)**, prohibited by default and in practice requiring **explicit consent**; Illinois BIPA requires written consent before capture, carries **$1,000–$5,000 statutory damages per violation** with a private right of action, and has produced eight- and nine-figure settlements.

**Decision:** TrialGuard never collects, requests or stores biometric data — not in the MVP and not later. The reasons stack: it needs explicit consent at signup (conversion killer for a free trial), it turns every design partner into a BIPA/GDPR Art. 9 controller, it requires a specialist vendor with per-verification fees that exceed the value of a free trial, and it is *out of scope by design*: TrialGuard returns `verify` and the customer chooses the verification. Verisoul offers face match as a step-up; that is their bet, not ours. The customer can wire any step-up they like behind our `verify` action, including a face-match vendor, and report the outcome via feedback.

### 14.3.9 Signup behaviour — MVP light

Already in §3.2 and §7.2: page-load-to-submit time, presence of pointer/keyboard events, headless/automation markers. These are **anomaly** signals (is this a human?) not **linkage** signals (is this the same human?), which is why BEHAVIOUR is capped at 30 and only the hard tampering rules lift the gate.

**Decision:** unchanged for MVP. **Deferred:** keystroke dynamics and mouse-movement profiling. They are what Group B vendors mean by "behavioural biometrics"; they need a much larger SDK payload, a model trained per form layout, and — depending on jurisdiction — may themselves edge toward biometric-data territory. The three light checks catch scripted signups at a fraction of the cost; if feedback shows a bot pattern they miss, add `paste-detected-in-email-field` and `field-fill-order` before anything heavier.

### 14.3.10 Account-creation velocity — promote to MVP

§3.4 currently defers velocity rules. That should change, for three reasons:

1. **It is nearly free.** Velocity is a set of counters (Redis `INCR` with expiry) over identifiers we already store: device ID, fingerprint hash, IP, IP /24, email domain. No new data, no vendor, no SDK change.
2. **It catches what linkage-to-expired-trial misses.** An account farmer creates ten accounts in an hour. None of the prior nine have expired yet, so every link is to a `trial_active` signup at multiplier 0.5 (§7.1), and `LINK_COUNT_3PLUS` needs three *expired or abuse* links. The farmer scores lower than a single lazy cycler. Velocity fixes this exact hole.
3. **It is high precision when the windows are sane.** Three signups from one device ID in 24 hours is not a coworking space; it is one person.

**Proposed rules** (new category `VELOCITY`, cap 40, counts as LINKAGE for the purpose of the gate):

| Code | Points | Fires when |
|---|---|---|
| `VELOCITY_DEVICE_24H` | +35 | ≥ 3 signups from the same device ID *or* fingerprint in 24 h |
| `VELOCITY_IP_1H` | +20 | ≥ 5 signups from the same IP in 1 h — halved by `IP_ASN_SHARED`, zero if allow-listed |
| `VELOCITY_SUBNET_24H` | +10 | ≥ 20 signups from the same /24 in 24 h and ASN is hosting |
| `VELOCITY_EMAIL_DOMAIN_1H` | +15 | ≥ 10 signups from the same non-free domain in 1 h — skip free providers and allow-listed domains |

Windows and thresholds are per-tenant settings with those defaults; a B2B tool with 50 signups a day and a consumer app with 5,000 need different numbers. Add scenario **S18 — account farmer** (ten disposable emails, one device, one hour) to the fixtures and confirm it reaches `restrict`.

### 14.3.11 API / request behaviour — MVP token checks only

Already in §8 and §7.2: token replay, token IP mismatch (with /24 // /48 tolerance), token UA mismatch, token expiry. These are the tampering signals and they are the right ones for a signup-only product.

**Decision:** unchanged, and **resolve open question 1 from §7.3: `BEHAVIOUR_TOKEN_REPLAY` +50, BEHAVIOUR cap 50**, so S15 becomes `restrict`. A replayed token is an active attack, not an ambiguity.

**Deferred:** broader request-pattern analysis (rate of `evaluate` calls per API key, timing regularity, missing `Accept-Language`, ordering of headers). Most of that is the customer's WAF's job. The one exception that belongs to us is per-API-key rate anomaly alerts on the dashboard, which is an ops feature, not a scoring signal.

### 14.3.12 Referral graph — v2

A referral is a second event type (`referral_claim`) with its own linkage question: is the referrer the same person as the referee? The engine, identifiers and linkage store are all reusable; what is missing is event ingestion for non-signup events, which §3.4 item 4 already schedules. Nothing to add now except a note that the referral graph reuses the same hashed identifiers, so the data inventory does not grow.

### 14.3.13 Location / time patterns — MVP has the only part that works at signup

At signup there is exactly one location observation, so "patterns" reduce to a consistency check: does the IP's country match the browser's timezone (`IP_GEO_TZ_MISMATCH`, +10)? That is already in §7.2 and remains.

**Deferred:** impossible-travel and time-of-day anomalies need a *sequence* of observations from the same identity, which means login events. ShieldLabs sells this; it is a session-monitoring feature (§3.3 excludes in-session monitoring). Country is never a standalone rule (NFR-5.2) and this document does not change that.

### 14.3.14 WebAuthn / passkey credential — never as a signal

What we verified: a WebAuthn credential ID is generated by the authenticator **per credential**, and each credential is created for a specific relying party *and* user account. The protocol is deliberately designed so that a relying party **cannot discover whether an authenticator already holds a credential** without the user completing a signed ceremony — this is a privacy guarantee of the spec, not an implementation detail. Synced passkeys (iCloud Keychain, Google Password Manager) add nothing here: they sync a credential across a person's devices, they do not expose a device- or person-level identifier across accounts.

**Decision:** passkeys have **zero linkage power by construction** and are not a signal. The same person can create unlimited passkeys for unlimited accounts on the same phone and TrialGuard will never see a shared value. There is no v2 in which this changes.

What a passkey *can* be is a **cheap `verify` method** the customer offers instead of SMS OTP: it proves the user controls a real authenticator, which raises the cost of scripted farming a little. That is the customer's choice behind our `verify` action; TrialGuard has nothing to build. Remove it from any signal roadmap.

### 14.3.15 Recovery / verification patterns — v1.x

What these are: the email-verification link was never clicked; the OTP failed three times; a password reset was requested minutes after signup from a different device; the same recovery email is shared by five accounts. All are informative — the last one is a genuine linkage identifier — and all occur **after** signup, which the MVP does not observe.

**Decision:** v1.x, alongside the "additional events" work. Two cheap pieces can arrive earlier without new event ingestion:

- Extend the **feedback endpoint** with `verification_failed` / `verification_passed` outcomes. Costs one enum value, and it is the direct measure of whether the `verify` band is calibrated.
- Accept an optional **`recovery_email` hash** on the evaluate request, treated like a second email identifier for linkage. Costs one field. Very few customers collect it at signup, so it is low priority, but it is free to accept.

### 14.3.16 (Added) Email age / digital footprint — v1.x

Covered under §14.3.1. Listed separately because it is the one signal in the candidate list's *spirit* that is missing from it, and because it is the strongest **mitigating** signal available for consumer email addresses, which is where the MVP's false-positive risk concentrates.

## 14.4 The MVP signal set, restated

| Category | Signals | Source |
|---|---|---|
| **Email** | Normalised hash; disposable; no MX; domain age; sequential/plus patterns; free vs corporate | Lists, DNS, RDAP |
| **Phone** | Customer-supplied E.164 hash for linkage only | Customer |
| **Network** | IP; VPN/proxy/Tor/datacenter class; ASN type; country; /24 prefix | One IP vendor + open data |
| **Device** | Server-set HttpOnly device cookie **and** SDK localStorage/JS cookie; fingerprint hash; headless markers; UA/platform mismatch; storage blocked; ID conflict | SDK + server SDK helper |
| **Payment** | Customer-supplied Stripe `card.fingerprint` (or equivalent) | Customer |
| **Behaviour** | Load-to-submit time; interaction present; token replay/IP/UA checks | SDK + token endpoint |
| **Velocity** | Signups per device / IP / subnet / domain in 1 h and 24 h windows | Redis counters |
| **Consistency** | IP country vs browser timezone | Derived |

Zero new vendors versus §9.8. One new response field and one server-SDK helper (device cookie). One new rule category (velocity). Two open questions from §7.3 resolved.

## 14.5 Roadmap for the rest

| Phase | Signal work | Trigger to start |
|---|---|---|
| **v1.1** | Phone line-type (non-fixed VoIP) via Twilio Lookup or equivalent; card BIN prepaid/virtual; JA4 scoring rule (hash already collected in MVP, §15.4) and HTTP header order; `verification_failed` feedback outcome; `recovery_email` hash | First design partner in enforce mode |
| **v1.x** | Email digital footprint / minimum email age (vendor) as a mitigating signal; keystroke/paste heuristics; recovery-pattern rules on post-signup events | Shadow-mode data shows `verify` band > 15% of honest consumer signups, or bots slipping past the light behaviour checks |
| **v2** | Referral-claim and coupon events on the same engine; impossible-travel on login events; learned fuzzy fingerprint matching from feedback | Additional-events work (§3.4 item 4) |
| **Never** | Face / biometric verification; passkeys as an identifier; third-party opaque risk scores; cross-customer graph without the consent framework in §3.4 item 5 | — |

## 14.6 Changes required to existing documents

**Status: applied on 22 September 2026.** The table is kept as the record of what changed and where.

| Document | Change |
|---|---|
| §3 Scope | Move "velocity and account-farming rules" from §3.4 (deferred) into §3.2 (MVP). Add "server-set device cookie" to the Device row. Add "face verification" and "passkeys as identifier" to §3.3 with the reasons above |
| §7 Rules | Add `VELOCITY` category (cap 40, lifts the gate). Add `DEVICE_ID_CONFLICT` +10. Resolve OQ1: `BEHAVIOUR_TOKEN_REPLAY` +50, BEHAVIOUR cap 50. Resolve OQ2: add `LINK_IDENTITY_GRADE` +15. Add scenario S18 (account farmer). Bump ruleset version |
| §8 Client token spec | Add the dual-write device ID: `device_id` returned on evaluate; `tg_did` HttpOnly cookie contract; precedence and conflict rules; note the Safari 7-day cap as the rationale and the CNAME caveat |
| `api/openapi.yaml` | Add `device_id_cookie` and `recovery_email_hash` request fields; add `device_id` to the evaluate response; add `verification_failed` / `verification_passed` to the feedback enum; add velocity reason codes |
| Quickstart | One paragraph + one code line per server SDK: "set the returned `device_id` as an HttpOnly cookie on your response" |
| §9 Data sources | Add "Velocity counters — Redis, no vendor" row. Note Twilio Lookup Line Type Intelligence ($0.008/lookup) as the v1.1 phone vendor candidate |
| Legal data inventory | No new categories for MVP (velocity uses existing identifiers). Flag that v1.1 phone line-type needs the *raw* number transiently, not just a hash |

## 14.7 Sources

- Safari ITP 7-day cap on script-written cookies and storage, server-set cookie exemption, Safari 16.4 CNAME rule: [WebKit — Full Third-Party Cookie Blocking and More](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/), [Snowplow — Safari ITP update](https://snowplow.io/blog/tracking-cookies-length), [Stape — Safari ITP guide](https://stape.io/blog/safari-itp), [Datafly Signal — ITP 7-day cookies](https://www.dataflysignal.com/blog/itp-7-day-cookies-and-how-to-fix-them)
- FingerprintJS open-source 40–60% vs Fingerprint Pro 99.5% accuracy: [Fingerprint — accuracy explained](https://fingerprint.com/blog/fingerprintjs-fingerprint-pro-device-identification-accuracy-explained/), [Fingerprint Pro vs FingerprintJS](https://fingerprint.com/github/), [fingerprintjs on GitHub](https://github.com/fingerprintjs/fingerprintjs/)
- Stripe card fingerprint semantics: [Stripe support — detect duplicate cards](https://support.stripe.com/questions/how-can-i-detect-duplicate-cards-or-bank-accounts), [Stripe API discuss — fingerprints across platform/connected accounts](https://groups.google.com/a/lists.stripe.com/g/api-discuss/c/fAH1sgE2uAE), [UserJot — Stripe fingerprint field](https://userjot.com/blog/stripe-fingerprint-detect-fraud)
- Twilio Lookup Line Type Intelligence and pricing: [Twilio docs — Line Type Intelligence](https://www.twilio.com/docs/lookup/v2-api/line-type-intelligence), [Twilio Lookup pricing comparison 2026](https://www.1lookup.io/compare/twilio-lookup), [Twilio Lookup review 2026](https://saleshive.com/vendors/twilio-lookup)
- WebAuthn credential ID / user handle and the no-enumeration privacy property: [Corbado — WebAuthn User ID, User Handle & Credential ID](https://www.corbado.com/blog/webauthn-user-id-userhandle), [passwordless.id — WebAuthn FAQ](https://webauthn.passwordless.id/faq/), [MDN — Web Authentication API](https://developer.mozilla.org/en-US/docs/Web/API/Web_Authentication_API)
- Chrome IP Protection scope and retirement: [GoogleChrome/ip-protection README](https://github.com/GoogleChrome/ip-protection/blob/main/README.md), [The Hacker News — Chrome IP Protection in Incognito](https://thehackernews.com/2025/04/google-drops-cookie-prompt-in-chrome.html), [BrowserInsight — Chrome IP Protection explained](https://browserinsight.net/blog/chrome-ip-protection-explained)
- Biometric data under GDPR Art. 9 and BIPA: [American Bar Association — Biometric security and its legal implications](https://www.americanbar.org/groups/senior_lawyers/resources/voice-of-experience/2025-october/biometric-security-and-its-legal-implications/), [terms.law — Biometric data privacy FAQ 2026](https://terms.law/FAQ/privacy-data/biometric-data-privacy-faq.html)
- SEON email digital footprint and email-age estimation: [SEON — Email API docs](https://docs.seon.io/api-reference/email-api), [SEON — Digital footprint](https://docs.seon.io/getting-started/digital-footprint), [SEON — Email intelligence](https://seon.io/resources/email-intelligence-fraud-prevention/)
