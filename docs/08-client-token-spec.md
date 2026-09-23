# 8. Client Token Specification

**Status:** design draft, stack-agnostic. Defines the token the browser SDK obtains and the customer's backend forwards in `POST /signups/evaluate`. Addresses risk T-5 (token spoofing) and requirement FR-2.7.

## 8.1 Goals

1. **Proof the SDK ran.** A backend request carrying a valid token proves the browser executed our script and submitted device signals.
2. **Unforgeable without the SDK.** A script that never loaded the SDK cannot construct a token that passes.
3. **Single use.** Replaying a captured token is detectable (`BEHAVIOUR_TOKEN_REPLAY`).
4. **Bound to context.** A token issued to one IP/UA and evaluated from another is detectable (`BEHAVIOUR_TOKEN_IP_MISMATCH`).
5. **Short-lived.** Limits the window for capture-and-reuse.
6. **Opaque to the customer.** No parsing on the customer's side; forward as-is.
7. **No PII in the token.** Anything the customer's frontend can see, a user can see.

## 8.2 Flow

```
Browser (SDK)                     TrialGuard                        Customer backend
     │                                 │                                   │
     │ 1. page load: generate/read     │                                   │
     │    device_id, collect signals   │                                   │
     │                                 │                                   │
     │ 2. POST /client-tokens ────────►│ 3. hash signals, store            │
     │    Authorization: tg_pk_…       │    pending record {tid, sig_hash, │
     │    {signals, page_loaded_at}    │    ip, ua_hash, issued_at}        │
     │                                 │                                   │
     │◄──────── {client_token} ────────│                                   │
     │                                 │                                   │
     │ 4. user submits form            │                                   │
     │    frontend sends token ────────┼──────────────────────────────────►│
     │    along with the form          │                                   │
     │                                 │                                   │
     │                                 │◄──── 5. POST /signups/evaluate ───│
     │                                 │      Authorization: tg_sk_…       │
     │                                 │      {email, ip, ua, client_token,│
     │                                 │       device_id_cookie?}          │
     │                                 │                                   │
     │                                 │ 6. verify signature, lookup tid,  │
     │                                 │    check not consumed, not expired│
     │                                 │    compare ip/ua, mark consumed   │
     │                                 │                                   │
     │                                 │── {score, action, reasons,        │
     │                                 │    device_id} ───────────────────►│
     │                                 │                                   │
     │◄── 7. signup response with Set-Cookie: tg_did=<device_id> ──────────│
     │       (HttpOnly, 400 days, customer's own domain — see §8.9)        │
```

**Interaction beacon.** Because the token is issued at page load, the SDK reports the first pointer/keyboard event separately: `POST /client-tokens/interaction {client_token}` (publishable key, `fetch` with `keepalive`), which marks the pending record. `BEHAVIOUR_NO_INTERACTION` fires when the token was issued but no beacon arrived before evaluation.

The SDK obtains the token **at page load**, not at submit, so that form-submit latency is unaffected and so that `page_loaded_at → submit` timing can be measured server-side (issue time vs. evaluate time) without trusting the client's clock.

Step 7 is the customer's one line of extra integration: setting the returned `device_id` as a first-party `HttpOnly` cookie so it survives Safari's 7-day cap on script-written storage (§8.9).

## 8.3 Token format

```
tgct_v1.<payload_b64url>.<signature_b64url>
```

| Part | Content |
|------|---------|
| `tgct_v1` | Type + version prefix. Allows format changes without ambiguity |
| `payload` | Base64url of a compact JSON object (below) |
| `signature` | Base64url of HMAC-SHA-256 over `"tgct_v1." + payload_b64url` using a **server-side secret per tenant** (not the API key) |

### Payload

```json
{
  "tid": "ct_01J7Q4M2X8ABCDEF",
  "ten": "ten_8f3k2",
  "iat": 1757845325,
  "exp": 1757846225,
  "iph": "5f1a…",
  "uah": "e09d…"
}
```

| Field | Meaning |
|-------|---------|
| `tid` | Token ID. Primary key of the pending record; the consumed flag lives there |
| `ten` | Tenant ID. Prevents a token from tenant A being evaluated by tenant B's secret key |
| `iat` / `exp` | Issued / expires (Unix seconds). TTL **15 minutes** |
| `iph` | Salted hash of the **prefix** of the IP that requested the token (v4: /24; v6: /48). Hashing the prefix rather than the full address is what makes the §8.4 tolerance check possible: a hash cannot be compared "within the same /24" |
| `uah` | Salted hash of the requesting user-agent |

The payload deliberately contains **no device signals** — those are stored server-side against `tid` and never leave TrialGuard. The token is a receipt, not a container.

### Why HMAC and not a JWT library / asymmetric signatures

- The only verifier is TrialGuard itself, so a shared secret is sufficient and simpler than key distribution.
- Avoids JWT's algorithm-confusion pitfalls and `alg: none`.
- Per-tenant secrets mean a leaked secret affects one tenant.
- Length: ~250 bytes. Fits comfortably in a hidden form field or JSON body.

## 8.4 Verification at `/signups/evaluate`

In order; the first failure determines the outcome.

| Check | On failure |
|-------|------------|
| Prefix is `tgct_v1` | Reason `BEHAVIOUR_TOKEN_INVALID` (+50, hard rule); evaluated as if the SDK were absent |
| Signature valid for the calling tenant's secret | Reason `BEHAVIOUR_TOKEN_INVALID` (+50); forgery attempt, also logged and surfaced in the dashboard as a security event |
| `ten` matches the calling tenant | Reason `BEHAVIOUR_TOKEN_INVALID` (+50) |
| `exp` not passed | Treated as **absent** token: `DEVICE_SDK_ABSENT` fires, plus reason `BEHAVIOUR_TOKEN_EXPIRED` (0 points, informational). Evaluation proceeds |
| `tid` exists in pending store | Treated as **absent** token (`DEVICE_SDK_ABSENT`). Should not happen for a validly signed token; it indicates pending-store loss, so it raises an operational alert. It is not a client error |
| `tid` not already consumed | Reason `BEHAVIOUR_TOKEN_REPLAY` (+50). Evaluation **proceeds** using the stored signals, so the score reflects both the replay and whatever else is known |
| `iph` matches evaluate-time IP (v4: same /24; v6: same /48) — **compared only when both addresses are the same family** | Reason `BEHAVIOUR_TOKEN_IP_MISMATCH` (+15). Proceeds. If the token was issued over IPv4 and the signup arrives over IPv6 (or the reverse), the check is skipped. Dual-stack users routinely reach the customer's site and our API over different families (Happy Eyeballs), and flagging that would penalise honest users. Found by the real-browser test, 23 Sept 2026 |
| `uah` matches evaluate-time UA | Reason `BEHAVIOUR_TOKEN_UA_MISMATCH` (+15). Proceeds |

Then: mark `tid` consumed (atomically — `UPDATE … WHERE consumed_at IS NULL` or Redis `SET NX`), load the stored signals, compute `time_to_submit_ms = evaluated_at − iat`, and evaluate.

**Principle:** every token problem is *scored*, never rejected. The token travels through the end user's browser, so the end user controls it. If a bad token produced a `400`, the customer's server SDK would fail open (NFR-2.2) and an abuser could turn any signup into an `allow` by sending garbage. *(Changed 23 Sept 2026. The first draft rejected malformed/forged tokens with `400 invalid_client_token`.)* The same applies to `device_id_cookie`: a value that is not a UUID is ignored, not rejected.

## 8.5 Pending-token store

| Field | Notes |
|-------|-------|
| `tid` (PK) | |
| `tenant_id` | |
| `signals_json` | Device/behaviour signals as submitted, **minus** raw fingerprint components (already hashed on receipt) |
| `device_id_hash`, `fingerprint_hash` | Pre-computed |
| `ip_hash`, `ua_hash` | |
| `issued_at`, `expires_at` | |
| `consumed_at` | Null until consumed |
| `consumed_by_signup_id` | For dashboard cross-reference on replay |

Retention: unconsumed tokens deleted at `expires_at + 1 h`. Consumed tokens deleted after 24 h (long enough to detect replays of a token that was legitimately used). Redis with TTL is the natural fit; Postgres with a cleanup job works too.

## 8.6 Rate limiting `/client-tokens`

The publishable key is public, so this endpoint will be hit by scripts.

- Per publishable key: generous (e.g. 10× the tenant's expected signup rate), alert on breach.
- Per source IP: e.g. 30 tokens / minute. Above that, respond `429`. The SDK handles `429` silently — the form still works, the backend sees `DEVICE_SDK_ABSENT`.
- Never block the customer's page from functioning because of this endpoint.

## 8.7 Consent-gated mode

For customers whose counsel requires consent before fingerprinting:

```js
TrialGuard.load({ publishableKey: 'tg_pk_…', autoInit: false });
// later, when the CMP signals consent:
TrialGuard.init();
```

Before `init()`, the SDK collects nothing and requests no token. If the user never consents, the backend evaluates without a token (`DEVICE_SDK_ABSENT`, +10). Customers in this situation may set that rule's weight to 0 in settings so non-consenting users are not penalised for exercising a choice.

## 8.8 Threat model summary

| Threat | Mitigation |
|--------|------------|
| Forge a token without the SDK | HMAC with server-side secret; publishable key alone cannot sign |
| Capture a token from the page and reuse it | Single-use; replay is scored |
| Capture a token and use it from a bot on another host | IP/UA binding; mismatch is scored |
| Submit fake signals to `/client-tokens` (e.g. spoof `webdriver: false`) | Accepted — the SDK is untrusted by design. This only removes *positive* evidence; linkage signals (device id, fingerprint) still work or, if also faked, produce no links and the linkage gate keeps the score ≤ 65. Spoofed signals never *lower* a score below what server-side signals produce |
| Tamper with `page_loaded_at` to look human | Ignored for timing; server uses `iat` |
| Tenant A's token evaluated with tenant B's key | `ten` claim mismatch → rejected |
| Stolen per-tenant signing secret | Rotate via dashboard; outstanding tokens (≤ 15 min) become invalid — acceptable |
| Clear site data to reset the device id | The server-set `tg_did` cookie (§8.9) is HttpOnly and is not cleared by Safari's 7-day script-storage cap; a full "clear cookies" still removes it, at which point only the fingerprint remains. `DEVICE_ID_CONFLICT` fires when one identifier survived and the other was reset |

## 8.9 Device ID persistence — dual write

### The problem

The SDK's device id lives in localStorage and a JS-set cookie. **Safari (and every iOS browser, all of which use WebKit) caps cookies written by `document.cookie` and all script-writable storage — localStorage, IndexedDB, sessionStorage, service-worker caches — at seven days of Safari use without visiting the site.** Trials last 7–30 days, and a trial cycler by definition does not come back until the trial has expired. On Safari the SDK-only device id is therefore gone in exactly the window `LINK_DEVICE_ID_EXPIRED_TRIAL` needs. Firefox partitions storage by site but does not expire it; Chrome has no cap.

Cookies set by the **server via `Set-Cookie` on a first-party response are exempt** and keep their full lifetime. (Exception since Safari 16.4: server-set cookies are also capped at 7 days when the setting host is a CNAME to a third party — which is why the cookie must be set from the customer's own origin, never from a TrialGuard-hosted subdomain.)

Sources: §14.7 of the signal analysis.

### The contract

1. **Issue.** The SDK generates or reads `device_id` (random UUID v4) from localStorage / JS cookie `tg_did_js` and sends it in `POST /client-tokens` as today.
2. **Return.** `POST /signups/evaluate` returns `device_id` in the response — the canonical value TrialGuard has associated with this signup. It is the `device_id_cookie` value if the customer sent a valid one (the durable copy), else the SDK's value from the token, else a freshly generated UUID (so server-only integrations get a device id too, from the second visit onward). *(Cookie-first since 23 Sept 2026: returning the SDK value on a conflict would overwrite the surviving cookie with the value that was just reset.)*
3. **Set.** The customer's backend sets it as a cookie on its own signup response. The server SDKs provide a one-liner:

   ```
   Set-Cookie: tg_did=<uuid>; Max-Age=34560000; Path=/; Secure; HttpOnly; SameSite=Lax
   ```

   `Max-Age` 34 560 000 s = 400 days, the maximum Chrome honours. `HttpOnly` so page scripts (including our own SDK) cannot read it — the SDK does not need it; the backend does. `SameSite=Lax` so it is sent on top-level navigations to the signup page.
4. **Send back.** On a later signup from the same browser, the customer's backend reads `tg_did` from the request cookies and passes it as `device_id_cookie` on `evaluate`. The server SDK helpers read it from the framework's request object automatically when given one.
5. **Resolve.** TrialGuard compares the SDK value (from the token) and the cookie value:

   | SDK id | Cookie id | Linkage uses | Reason |
   |---|---|---|---|
   | present | absent | SDK id | — (first visit, or cookie never set: customer skipped step 3 — surfaced on the dashboard as an integration warning after N evaluations) |
   | absent | present | cookie id | — (SDK absent or storage cleared; `DEVICE_SDK_ABSENT` / `DEVICE_STORAGE_BLOCKED` may fire independently) |
   | present | present, equal | either | — |
   | present | present, different | **cookie id** | `DEVICE_ID_CONFLICT` +10. The cookie survived a site-data clear the SDK id did not (or vice versa). Also link on the SDK id as a secondary identifier so a partial reset never *loses* a link |
   | absent | absent | none | new UUID returned for the customer to set |

6. **Hashing and retention** are identical to the SDK device id: salted hash stored, raw UUID never stored server-side (the raw value exists only in the response and in the customer's cookie).

### Why the customer sets the cookie and not TrialGuard

TrialGuard's token endpoint is on `api.trialguard.dev`, a third-party origin from the user's point of view; a cookie it sets is a third-party cookie — blocked by Safari and Firefox outright and by Chrome for a growing share of users. A cookie set by the customer's own backend on the customer's own domain is a first-party cookie with no such restrictions. The one line of integration cost buys the difference between a device id that lasts a week on iOS and one that lasts a year.

### What it does not solve

- A full "clear all cookies and site data" removes it. Only the fingerprint (≈ 40–60% recall on its own) survives that.
- Incognito/private windows discard it at window close. `DEVICE_STORAGE_BLOCKED` may fire; the linkage gate keeps such signups at `verify` unless something else links them.
- A different browser on the same machine never had it. This is by design (§13: fingerprints do not survive a browser switch either).
