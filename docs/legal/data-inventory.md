# Data Inventory

What TrialGuard processes on behalf of a customer, why, in what form, and for how long. This is the factual basis for the LIA, the DPA, and the customer disclosure. **Engineering owns keeping this accurate.**

## Data elements

| Data element | Source | Purpose | Stored as | Raw retention | Hash retention |
|--------------|--------|---------|-----------|---------------|----------------|
| Email address | Customer backend | Classification (disposable / free / corporate), normalisation, linkage | Raw (encrypted at rest) + salted hash of normalised form | `retention_days` (default 90) | Until signup deleted |
| Email domain metadata (MX, age, class) | Public DNS / RDAP | Classification | Derived, non-personal | Cached 7 days | — |
| IP address | Customer backend (connection IP) | Network classification, linkage, token binding | Raw (encrypted at rest) + salted hash | `retention_days` | Until signup deleted |
| IP metadata (ASN, class, country) | Third-party IP intelligence | Classification | Derived | Cached 24 h | — |
| User-agent string | Customer backend / SDK | Device classification, IP+UA linkage | Raw | `retention_days` | Hash of IP+UA until deleted |
| Device identifier | SDK (random UUID in localStorage + JS cookie) **and** a first-party `HttpOnly` cookie `tg_did` set by the **customer's** backend on its own domain from the `evaluate` response, sent back as `device_id_cookie` | Linkage | Salted hash only — raw UUID is never stored server-side; the raw value exists only in the API response and in the end user's browser as the customer's first-party cookie | — | Until signup deleted |
| Fingerprint components: exactly these 13 — canvas, WebGL vendor/renderer, audio, fonts, timezone, languages, platform, hardware concurrency, device memory, touch support, colour depth, colour gamut, math precision | SDK | Fingerprint hash | **Discarded** after hashing; only the composite hash is stored | Not stored | Until signup deleted |
| Velocity counters | Derived by TrialGuard from the hashes above (device, fingerprint, IP, IP subnet, email domain) | Account-farming detection | Integer counters keyed on existing hashes, in cache | TTL 1 h / 24 h (expire automatically) | — |
| TLS client fingerprint (JA4) | Computed by our CDN (CloudFront) from the browser's TLS handshake with `/v1/client-tokens` | Automation / tampering evidence; future linkage corroboration | Hash of the JA4 string (describes the browser software, not the person) | `retention_days` | — |
| Timezone | SDK | Geo/TZ mismatch rule | Raw (low sensitivity) | `retention_days` | — |
| Automation markers (webdriver flag, plugin count, etc.) | SDK | Headless detection | Boolean flags | `retention_days` | — |
| Behavioural timing (page load → submit, interaction present) | SDK | Bot-like behaviour | Integers/booleans | `retention_days` | — |
| Phone number | Customer backend (optional) | Linkage | **Salted hash only** — raw never stored | Not stored | Until signup deleted |
| Recovery / secondary email | Customer backend (optional) | Linkage | Salted hash of normalised form only — raw never stored | Not stored | Until signup deleted |
| Payment-method fingerprint | Customer backend (optional; opaque PSP token) | Linkage | Salted hash only | Not stored | Until signup deleted |
| `external_user_id` | Customer backend (optional) | Cross-reference in dashboard | Raw | Until signup deleted | — |
| `metadata` key/values | Customer backend (optional) | Display only | Raw | Until signup deleted | — |
| Score, action, reasons, linked signup IDs | Derived by TrialGuard | The service output | Derived | Until signup deleted | — |
| Feedback outcomes | Customer | Calibration; linkage weighting | Enum + optional note | Until signup deleted | — |

## What we deliberately do not collect

- Names, addresses, dates of birth, or any profile data beyond email.
- Raw fingerprint components (hashed client-side or on receipt, then discarded).
- Precise geolocation (country only, derived from IP).
- Browsing history, page content, form field values other than email.
- Card numbers or any PCI data (only the PSP's opaque fingerprint, if the customer chooses to send it).
- Biometric data of any kind (face, voice, keystroke biometrics). Never — GDPR Art. 9 special category; see §14.3.8 of the signal analysis.
- WebAuthn / passkey credential identifiers. They are useless for linkage by design and are never requested.
- Requests from the end user's browser to any third party. The SDK talks only to TrialGuard. The open-source FingerprintJS and BotD libraries it bundles send an "installation statistics" request to their vendor's CDN by default; the SDK always disables this (`monitoring: false`, enforced by test).
- Fingerprint components beyond the 13 used for the composite (screen resolution, storage flags, plugins, etc. are never sent).
- Cross-customer linkages. Hashes are salted **per tenant**, so the same email at two customers produces two different hashes and cannot be joined even internally.

## Hashing

- Algorithm: HMAC-SHA-256 with a per-tenant secret salt held in a KMS. Rotating a tenant's salt invalidates their linkage history (documented trade-off).
- Rationale for per-tenant salt: makes cross-tenant joins impossible by construction, which is our strongest structural privacy argument and the basis for "no cross-customer graph" being verifiable rather than merely promised.

## Retention lifecycle

```
t = 0            signup evaluated; raw email/IP/UA stored (encrypted), hashes stored
t = retention    raw email, IP, UA, timezone, behaviour deleted; hashes + score + reasons remain
on DELETE        everything for the signup removed, including hashes and feedback
on tenant close  all tenant data deleted within 30 days; salt destroyed
```

## Sub-processors (expected for MVP)

| Sub-processor | Purpose | Data sent | Region |
|---------------|---------|-----------|--------|
| Amazon Web Services (§15.10) | Compute, database, cache, key management, CDN | All of the above at rest | EU, `eu-central-1` Frankfurt (single region, disclosed); CloudFront edge locations terminate TLS for the SDK and `/v1/client-tokens` |
| IP intelligence provider (TBD) | ASN / VPN / datacenter classification | IP address only | Provider-dependent |
| Error monitoring (self-hosted GlitchTip on our AWS account, or Sentry SaaS — decide before launch) | Crash reporting | Scrubbed — no PII in error payloads | EU |
| Transactional email (TBD) | Dashboard account emails to the **customer**, not to end users | Customer staff email | TBD |

End-user data is never sent to analytics, advertising, or marketing tools.

## Flagged for the next revision (v1.1, not MVP)

- **Phone line-type lookup** (`PHONE_VOIP_NONFIXED`, §14.3.2) would require sending the **raw E.164 number** to a phone-intelligence sub-processor (e.g. Twilio Lookup) transiently, rather than only storing a hash. This adds a sub-processor row, changes the phone-number row above from "raw never stored" to "raw processed in memory, never stored", and needs a line in the customer disclosure. Not included in the MVP inventory.
- **Email digital-footprint lookup** (§14.3.16) would send the raw email address to a third-party enrichment vendor that probes other platforms. Same treatment; deferred.
