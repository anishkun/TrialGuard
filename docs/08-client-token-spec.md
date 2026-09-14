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
     │                                 │      {email, ip, ua, client_token}│
     │                                 │                                   │
     │                                 │ 6. verify signature, lookup tid,  │
     │                                 │    check not consumed, not expired│
     │                                 │    compare ip/ua, mark consumed   │
     │                                 │                                   │
     │                                 │──── {score, action, reasons} ────►│
```

The SDK obtains the token **at page load**, not at submit, so that form-submit latency is unaffected and so that `page_loaded_at → submit` timing can be measured server-side (issue time vs. evaluate time) without trusting the client's clock.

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
| `iph` | Salted hash of the IP that requested the token (v4: full address; v6: /64) |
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
| Prefix is `tgct_v1` | `400 invalid_client_token` |
| Signature valid for the calling tenant's secret | `400 invalid_client_token` (forgery attempt — also logged and surfaced in the dashboard as a security event) |
| `ten` matches the calling tenant | `400 invalid_client_token` |
| `exp` not passed | Treated as **absent** token: `DEVICE_SDK_ABSENT` fires, plus reason `BEHAVIOUR_TOKEN_EXPIRED` (0 points, informational). Evaluation proceeds |
| `tid` exists in pending store | `400 invalid_client_token` (should not happen for a validly signed token; indicates store loss — alert) |
| `tid` not already consumed | Reason `BEHAVIOUR_TOKEN_REPLAY` (+30, proposed +50). Evaluation **proceeds** using the stored signals, so the score reflects both the replay and whatever else is known |
| `iph` matches evaluate-time IP (v4: same /24; v6: same /48) | Reason `BEHAVIOUR_TOKEN_IP_MISMATCH` (+15). Proceeds |
| `uah` matches evaluate-time UA | Reason `BEHAVIOUR_TOKEN_UA_MISMATCH` (+15, new code — add to spec). Proceeds |

Then: mark `tid` consumed (atomically — `UPDATE … WHERE consumed_at IS NULL` or Redis `SET NX`), load the stored signals, compute `time_to_submit_ms = evaluated_at − iat`, and evaluate.

**Principle:** malformed or forged tokens are rejected as client errors (the customer's integration is broken or someone is attacking the customer's backend). Semantically suspicious but well-formed tokens (expired, replayed, mismatched) are *scored*, not rejected — they are evidence.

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
