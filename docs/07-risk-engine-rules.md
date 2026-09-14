# 7. Risk Engine — Rule Catalogue v0

**Status:** design draft. These weights are informed guesses; they exist so we have something concrete to test against design-partner data in shadow mode. Every number here is expected to change. What should *not* change without discussion is the structure: category caps, the linkage gate, and the "device is one thing" rule.

Ruleset version: `2026-09-14.1`

## 7.1 Scoring model

```
raw   = Σ  min(category_sum, category_cap)   over categories
score = clamp(raw, 0, 100)
score = apply_gate(score)
```

### Categories and caps

| Category | Cap | Rationale |
|----------|-----|-----------|
| EMAIL | 40 | Email signals alone are never proof; a disposable address is suspicious, not conclusive |
| NETWORK | 30 | IP is the weakest identifier — shared, rotated, and VPNs are normal for privacy-conscious users |
| DEVICE | 30 | Device *anomalies* (headless etc.). Device *linkage* is in LINKAGE |
| LINKAGE | 80 | The core of the product. Only linkage can push a signup to `restrict` on its own |
| BEHAVIOUR | 30 | Token tampering and bot-like timing |
| MITIGATING | −30 (floor) | Negative rules; prevent honest signals being ignored |

### The linkage gate

> **If no LINKAGE rule and no "hard" rule fired, `score` is capped at 65.**

"Hard" rules: `DEVICE_HEADLESS`, `BEHAVIOUR_TOKEN_REPLAY`, `BEHAVIOUR_TOKEN_IP_MISMATCH`, `BEHAVIOUR_TOKEN_UA_MISMATCH`.

Rationale: a disposable email on a VPN with a fresh browser is *suspicious* but it is also exactly what a privacy-conscious first-time user looks like. Static signals alone should be able to trigger `verify`, never `restrict`. Only evidence that this person (or this automation) has been here before — or is actively tampering — justifies `restrict`.

### "Device is one thing"

`device_id` (persistent cookie/localStorage) and `fingerprint` both describe the same physical device. They are **not** independent evidence. When both link to the same prior signup, take the **larger** of the two and add a small `LINK_DEVICE_BOTH` bonus instead of summing them. This is what keeps a shared family laptop at `verify` rather than `restrict` (see scenario S8).

### Independence for `LINK_MULTI_CATEGORY`

Identifier categories for the purpose of the multi-category bonus:

| Category | Identifiers |
|----------|-------------|
| identity | `email_normalized`, `phone` |
| device | `device_id`, `fingerprint` |
| network | `ip_ua` |
| payment | `payment_fingerprint` |

The bonus fires when links to the **same** prior signup come from ≥ 2 different categories.

### Link status weighting

Each linkage rule's points depend on the status of the prior signup it links to:

| Prior signup status | Multiplier |
|---------------------|------------|
| `trial_expired` (no conversion) | 1.0 |
| `confirmed_abuse` | 1.0 |
| `trial_active` | 0.5 — could be a legitimate second workspace, or an abuser doubling up |
| `converted_to_paid` | 0 — and triggers `LINK_TO_PAYING_ACCOUNT` mitigation |
| `confirmed_legit` | 0 — customer told us this person is fine |

The tables below show points at multiplier 1.0.

### Default thresholds

| Action | Score |
|--------|-------|
| `allow` | 0–49 |
| `verify` | 50–79 |
| `restrict` | 80–100 |

## 7.2 Rules

### EMAIL (cap 40)

| Code | Points | Fires when | Notes |
|------|--------|------------|-------|
| `EMAIL_DISPOSABLE` | +40 | Domain is on the disposable/temp-mail list, or matches disposable heuristics (catch-all + no website + < 90 days old) | Hits the cap alone by design — disposable email is the single strongest static signal |
| `EMAIL_NO_MX` | +25 | Domain has no valid MX record | Cannot receive mail → verification will fail anyway |
| `EMAIL_DOMAIN_NEW` | +20 | Domain registered < 30 days ago (WHOIS/RDAP) | Abusers register cheap domains for catch-all aliases. Skip for well-known providers |
| `EMAIL_PATTERN_SEQUENTIAL` | +15 | Local part matches `^(.+?)\d{1,3}$` and the base (`alice` from `alice7`) matches a prior signup's local part | `alice1`, `alice2`… Weak on its own; strong with linkage |
| `EMAIL_PLUS_ALIAS` | +10 | Contains `+` in local part | Legitimate people use plus-addressing to track spam. Only meaningful alongside linkage on the normalised address |
| `EMAIL_FREE_PROVIDER` | +5 | Gmail, Outlook, Yahoo, Proton, iCloud, etc. | Very weak; most honest users are here too. Included so that corporate email gets a *relative* discount |
| `EMAIL_CORPORATE` | −10 | Domain is not free/disposable, has valid MX, and is > 1 year old | Mitigating. Corporate identities are expensive to fake at scale |

**Normalisation** (applied before hashing and before linkage; not itself a rule):
- Lowercase; trim whitespace
- Gmail / Googlemail: remove dots from local part, strip `+suffix`, treat `googlemail.com` = `gmail.com`
- Outlook / Hotmail / Live, Proton, Fastmail, iCloud, Yahoo: strip `+suffix` (dots preserved)
- Known alias domains mapped to canonical (e.g. `pm.me` → `protonmail.com`)

### NETWORK (cap 30)

| Code | Points | Fires when | Notes |
|------|--------|------------|-------|
| `IP_TOR` | +25 | IP is a known Tor exit node | |
| `IP_DATACENTER` | +20 | ASN is hosting/cloud (AWS, GCP, Hetzner, DigitalOcean, …) | Humans rarely sign up from a datacenter; scripts do |
| `IP_VPN_PROXY` | +15 | IP classified as commercial VPN or proxy | Common among honest privacy-conscious users; kept moderate |
| `IP_GEO_TZ_MISMATCH` | +10 | IP country's timezone offsets do not include the browser-reported timezone | Suggests VPN even when not on the VPN list. Requires SDK |
| `IP_ASN_SHARED` | 0 (modifier) | ASN is a mobile carrier (CGNAT) or education network | Halves the points of `LINK_IP_UA_EXPIRED_TRIAL`. Surfaced as a reason so the customer sees why an IP link was discounted |

Country is **never** a standalone rule (NFR-5.2).

### DEVICE (cap 30)

| Code | Points | Fires when | Notes |
|------|--------|------------|-------|
| `DEVICE_HEADLESS` | +30 | `navigator.webdriver === true`, or headless UA string, or known headless canvas/WebGL signatures | Hard rule (lifts the gate). Automation, not a human |
| `DEVICE_UA_PLATFORM_MISMATCH` | +15 | UA claims one OS, `navigator.platform` / client-hints claim another | UA spoofing |
| `DEVICE_SDK_ABSENT` | +10 | No `client_token` in the request | Mild. Server-only integrations are legitimate; the score just has less to work with. Customers can zero this via settings if they intentionally run without the SDK |
| `DEVICE_STORAGE_BLOCKED` | +5 | SDK ran but could not persist a device id (cookies/localStorage blocked) | Weak; private browsing is normal |

### LINKAGE (cap 80)

Points shown at multiplier 1.0 (prior signup is `trial_expired` or `confirmed_abuse`).

| Code | Points | Fires when | Notes |
|------|--------|------------|-------|
| `LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL` | +50 | Normalised email hash matches a prior signup | `alice+2@gmail.com` after `alice@gmail.com`. Near-certain same person |
| `LINK_PAYMENT_FINGERPRINT_EXPIRED_TRIAL` | +50 | Customer-supplied payment fingerprint matches | Same card. Near-certain |
| `LINK_DEVICE_ID_EXPIRED_TRIAL` | +45 | Persistent device id matches | Same browser profile, cookies not cleared |
| `LINK_PHONE_EXPIRED_TRIAL` | +40 | Phone hash matches | Phones are harder to rotate than emails |
| `LINK_FINGERPRINT_EXPIRED_TRIAL` | +30 | Fingerprint hash matches | Lower than device id: fingerprints collide across identical corporate laptops and drift across browser updates |
| `LINK_DEVICE_BOTH` | +10 | Both device id and fingerprint match the same prior signup | Applied **instead of** summing the two (see "device is one thing"). Effective device contribution: max(45, 30) + 10 = 55 |
| `LINK_IP_UA_EXPIRED_TRIAL` | +15 | IP + user-agent pair matches | Weakest link. Halved by `IP_ASN_SHARED`. Zero if the IP is on the tenant allow-list |
| `LINK_MULTI_CATEGORY` | +15 | ≥ 2 identifier categories link to the **same** prior signup | Independent corroboration |
| `LINK_COUNT_3PLUS` | +20 | Links (any identifier) to ≥ 3 distinct prior expired/abuse signups | Serial behaviour |
| `LINK_TO_PAYING_ACCOUNT` | −20 | Any identifier links to a `converted_to_paid` signup | Mitigating. This is an existing customer, not an abuser — perhaps a second workspace |

### BEHAVIOUR (cap 30)

| Code | Points | Fires when | Notes |
|------|--------|------------|-------|
| `BEHAVIOUR_TOKEN_REPLAY` | +30 | `client_token` was already consumed by a previous evaluation | Hard rule. Someone is reusing a captured token |
| `BEHAVIOUR_TOKEN_IP_MISMATCH` | +15 | IP at token issue ≠ IP at evaluate, beyond same-/24 (v4) or /48 (v6) tolerance | Hard rule. Mobile networks hop IPs, hence the tolerance |
| `BEHAVIOUR_TOKEN_UA_MISMATCH` | +15 | User-agent at token issue ≠ user-agent at evaluate | Hard rule. Token was moved to a different client |
| `BEHAVIOUR_TOKEN_EXPIRED` | 0 | Token older than 15 min | Informational only; evaluation proceeds as if the SDK were absent (`DEVICE_SDK_ABSENT` fires). See client-token spec §8.4 |
| `BEHAVIOUR_FAST_SUBMIT` | +15 | Page load → submit < 3 000 ms | Humans take longer to fill a form. Skip if the customer's form is autofill-friendly and they set the threshold lower |
| `BEHAVIOUR_NO_INTERACTION` | +10 | SDK observed no pointer/keyboard events before submit | |

### ALLOW-LIST (short-circuit)

| Code | Effect | Fires when |
|------|--------|------------|
| `ALLOWLIST_EMAIL_DOMAIN` | score forced to 0, action `allow` | Email domain is on the tenant allow-list (e.g. their own company, partners) |
| `ALLOWLIST_IP_RANGE` | `LINK_IP_UA_*` and all `IP_*` rules zeroed | IP is in an allow-listed CIDR (e.g. the customer's office, QA lab) |

## 7.3 Worked scenarios

Each scenario is a future test fixture. "Expected" is what the product *should* do; if the rules produce something else, the rules are wrong, not the expectation.

| # | Scenario | Rules fired | Raw → Score | Action | Expected? |
|---|----------|-------------|-------------|--------|-----------|
| S1 | **Corporate first-timer.** `bob@acme-corp.com`, office IP, SDK present, 25 s on form. No prior signups. | `EMAIL_CORPORATE` −10 | −10 → 0 | allow | ✅ |
| S2 | **Student on campus wifi.** `jane@gmail.com`, university ASN, IP+UA matches an expired trial from a different student. | `EMAIL_FREE_PROVIDER` +5, `IP_ASN_SHARED` (mod), `LINK_IP_UA_EXPIRED_TRIAL` +15 × 0.5 = +7 | 12 | allow | ✅ Shared network must not flag |
| S3 | **Privacy-conscious VPN user.** `sam@proton.me`, Mullvad IP, Brave browser (storage works), no links. | `EMAIL_FREE_PROVIDER` +5, `IP_VPN_PROXY` +15 | 20 | allow | ✅ |
| S4 | **Gmail plus-alias trial cycler.** `alice+trial2@gmail.com`, same laptop, home IP. `alice@gmail.com` had a trial that expired. | `LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL` +50, `LINK_DEVICE_ID_EXPIRED_TRIAL` +45, `LINK_FINGERPRINT_EXPIRED_TRIAL` (→ `LINK_DEVICE_BOTH` +10 instead), `LINK_IP_UA_EXPIRED_TRIAL` +15, `LINK_MULTI_CATEGORY` +15 → 135 capped 80; `EMAIL_PLUS_ALIAS` +10, `EMAIL_FREE_PROVIDER` +5 | 95 | restrict | ✅ |
| S5 | **Disposable email, fresh everything.** `x9f2@tempmail.io`, VPN, incognito, no links. | `EMAIL_DISPOSABLE` +40, `IP_VPN_PROXY` +15, `DEVICE_STORAGE_BLOCKED` +5 | 60 (gate cap 65 not hit) | verify | ✅ Suspicious but no evidence of *repeat*. Ask them to verify; do not block |
| S6 | **Same device, new provider.** `newname@outlook.com` from the same laptop and home IP as an expired trial. Cookies not cleared. | `LINK_DEVICE_ID` +45, `LINK_FINGERPRINT` → `LINK_DEVICE_BOTH` +10, `LINK_IP_UA` +15, `LINK_MULTI_CATEGORY` +15 (device + network) = 85 capped 80; `EMAIL_FREE_PROVIDER` +5 | 85 | restrict | ✅ |
| S7 | **Existing customer, second workspace.** `alice@gmail.com` again, same device, but her first account `converted_to_paid`. | Links at multiplier 0; `LINK_TO_PAYING_ACCOUNT` −20; `EMAIL_FREE_PROVIDER` +5 | −15 → 0 | allow | ✅ Paying customers are never flagged |
| S8 | **Shared family laptop.** Sibling signs up with their own `gmail.com` address from the same device an expired trial used. Different IP (they are at a café). | `LINK_DEVICE_ID` +45, `LINK_FINGERPRINT` → `LINK_DEVICE_BOTH` +10 = 55; `EMAIL_FREE_PROVIDER` +5 | 60 | verify | ✅ Genuinely ambiguous. `verify` (e.g. phone OTP) resolves it without blocking. If we summed device id + fingerprint this would wrongly be `restrict` |
| S9 | **Serial abuser, 3rd round.** Disposable email, Hetzner IP, headless Chrome, 800 ms submit, fingerprint matches two prior expired trials. | `EMAIL_DISPOSABLE` +40, `IP_DATACENTER` +20, `DEVICE_HEADLESS` +30, `BEHAVIOUR_FAST_SUBMIT` +15, `BEHAVIOUR_NO_INTERACTION` +10 (25 in cat), `LINK_FINGERPRINT` +30, `LINK_COUNT_3PLUS` +20 | 185 → 100 | restrict | ✅ |
| S10 | **Mobile CGNAT.** New user on a phone, carrier IP shared by thousands; IP+UA matches an expired trial. | `EMAIL_FREE_PROVIDER` +5, `IP_ASN_SHARED` (mod), `LINK_IP_UA` +15 × 0.5 = +7 | 12 | allow | ✅ |
| S11 | **Coworking space.** Two unrelated founders on the same wifi, both Chrome on Mac, both gmail. Second one signs up after the first one's trial expired. | `EMAIL_FREE_PROVIDER` +5, `LINK_IP_UA` +15 (business ASN, not halved) | 20 | allow | ✅ IP+UA alone is never enough |
| S12 | **Previously cleared false positive.** Customer marked signup `confirmed_legit` last month. Same person, same device, new email (they lost access to the old one). | Links at multiplier 0; `EMAIL_FREE_PROVIDER` +5 | 5 | allow | ✅ Feedback is respected |
| S13 | **Sequential local parts.** `john.doe2@gmail.com`; `john.doe1@gmail.com` had an expired trial; same device id; no fingerprint match (browser updated). | `LINK_DEVICE_ID` +45, `EMAIL_PATTERN_SEQUENTIAL` +15, `EMAIL_FREE_PROVIDER` +5 | 65 | verify | ✅ Probably abuse but a single device link + weak email pattern is not certain. Verify. (Adding an IP+UA match would push it to 80 → restrict) |
| S14 | **Server-only integration.** Customer has not installed the SDK. `carol@bigcorp.com`, residential IP, no links. | `DEVICE_SDK_ABSENT` +10, `EMAIL_CORPORATE` −10 | 0 | allow | ✅ Missing SDK never hurts honest users on its own |
| S15 | **Token replay attack.** Script captured a valid `client_token` and reuses it with a disposable email from a different IP. | `BEHAVIOUR_TOKEN_REPLAY` +30, `BEHAVIOUR_TOKEN_IP_MISMATCH` +15 (cat cap 30), `EMAIL_DISPOSABLE` +40 | 70 → hard rule lifts gate; still 70 | verify | ⚠️ Arguably should be `restrict`. Tampering is strong evidence. **Open question:** should `BEHAVIOUR_TOKEN_REPLAY` be +50, or should the behaviour cap be 50? Leaning towards +50 |
| S16 | **Payment fingerprint match, card-required trial.** New email, new device, VPN — but the same Stripe card fingerprint as an expired trial. | `LINK_PAYMENT_FINGERPRINT` +50, `IP_VPN_PROXY` +15, `EMAIL_FREE_PROVIDER` +5 | 70 | verify | ⚠️ Same card is near-certain same person. **Open question:** raise to +60, or add `LINK_MULTI_CATEGORY`-style bonus for any single "identity-grade" link (email/payment/phone)? Leaning towards a +15 `LINK_IDENTITY_GRADE` bonus, which would give 85 → restrict |
| S17 | **Shadow mode.** Any of the above, tenant in shadow mode. | as above | as above | `allow` (with `recommended_action` set) | ✅ |

### Open questions from the scenarios

1. **S15** — token replay is under-weighted. Proposal: `BEHAVIOUR_TOKEN_REPLAY` +50, BEHAVIOUR cap 50.
2. **S16** — a single identity-grade link (normalised email, payment, phone) should probably reach `restrict` with only mild corroboration. Proposal: new rule `LINK_IDENTITY_GRADE` +15 when any of those three fires.
3. Should `EMAIL_FREE_PROVIDER` exist at all? It adds 5 to almost every consumer signup and only functions as a relative discount for corporate. Alternative: drop it and make `EMAIL_CORPORATE` −15.
4. `DEVICE_SDK_ABSENT` — make it a per-tenant setting (default +10, server-only tenants set 0)?

## 7.4 Calibration plan

1. Ship this ruleset to design partners in **shadow mode**.
2. After 2–4 weeks, pull all evaluated signups with feedback (`confirmed_abuse`, `confirmed_legit`, `converted_to_paid`).
3. For each rule, compute: how often it fires, precision when it fires (share of `confirmed_abuse` among signups where it fired), and lift vs. base rate.
4. Compute overall precision/recall at thresholds 50 and 80. Targets: recall ≥ 60% at `verify`, false-positive rate ≤ 2% at `restrict`.
5. Adjust weights; bump `ruleset_version`; re-score historical signups offline and compare before re-releasing.
6. Every rule must retain a written rationale. If a rule's precision is below the base rate, remove it.

## 7.5 Implementation notes (stack-agnostic)

- Rules are pure functions: `(signals, links, settings) → Reason | null`. No I/O inside rules.
- Enrichment (email class, IP class, links) happens *before* rule evaluation, in parallel, with per-lookup timeouts. A timed-out enrichment yields `unknown` and the dependent rules simply do not fire.
- The engine returns `(score, reasons[], ruleset_version)`. Threshold application and shadow-mode logic sit outside the engine so the same score is reproducible regardless of tenant settings.
- Rule weights live in a versioned config (YAML/JSON) checked into the repo; tenant-level overrides (post-MVP) layer on top.
- The scenarios in 7.3 become the engine's test suite, expressed as fixtures: input signals + expected reasons + expected score.
