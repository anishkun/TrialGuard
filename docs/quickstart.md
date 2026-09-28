# Quickstart — Score your first signup in under an hour

> **Draft written before the product exists.** This is the integration experience we are committing to build. If a step here feels heavy, fix the product, not the doc. Once shipped, this file becomes the public quickstart and its code samples run in CI.

TrialGuard scores a signup for the likelihood that it's a repeat free-trial user and tells you whether to **allow**, **verify**, or **restrict** — with the reasons. You stay in control: TrialGuard recommends, your code decides.

Three steps:

1. Add one script tag to your signup page.
2. Call one endpoint from your backend when the form is submitted.
3. Act on `action`.

New accounts start in **shadow mode** — you get real scores, but `action` is always `allow` until you turn enforcement on. Ship it to production today with zero risk.

---

## Step 0 — Get your keys

Sign up at the dashboard and copy two keys from **Settings → API keys**:

| Key | Prefix | Where it lives |
|-----|--------|----------------|
| Publishable key | `tg_pk_test_…` / `tg_pk_live_…` | Your frontend. Safe to expose |
| Secret key | `tg_sk_test_…` / `tg_sk_live_…` | Your backend only. Never in a browser |

Use `test` keys until you're ready; they hit the sandbox and never affect your live data. With a test key, emails such as `verify@trialguard.test` and `restrict@trialguard.test` return a fixed score, so you can build your `verify` and `restrict` handling before any real traffic arrives. The full list is in [Test mode](https://docs.trialguard.dev/guides/test-mode/).

## Step 1 — Add the browser SDK

On the page with your signup form:

```html
<script src="https://js.trialguard.dev/v1/trialguard.js" async></script>
<script>
  window.tgq = window.tgq || [];
  tgq.push(['init', { publishableKey: 'tg_pk_test_…' }]);
</script>
```

Or with npm:

```bash
npm install @trialguard/sdk
```

```js
import TrialGuard from '@trialguard/sdk';
TrialGuard.init({ publishableKey: 'tg_pk_test_…' });
```

The SDK is ~21 KB gzipped (most of it the open-source FingerprintJS and BotD libraries), loads asynchronously, never blocks your page, and never blocks your form. It makes no requests to anyone but TrialGuard. It collects device signals and fetches a short-lived token in the background.

When the user submits, include the token in your request to your backend:

```js
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  // Resolves immediately if ready; null if the SDK failed. The typeof check covers the CDN script
  // being blocked (ad blocker), when there is no TrialGuard at all.
  const clientToken = typeof TrialGuard === 'undefined' ? null : await TrialGuard.getToken();
  await fetch('/api/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, tg_token: clientToken }),
  });
});
```

`getToken()` never throws and never hangs — if anything went wrong (ad blocker, network, consent not given), it resolves `null` and your signup proceeds. TrialGuard still scores the signup using server-side signals.

<details>
<summary>Using a consent-management platform?</summary>

Load with `autoInit: false` and call `TrialGuard.init()` when consent is granted. See the [consent guide](#) and the [privacy disclosure text](legal/privacy-disclosure-for-customers.md) you can add to your policy.
</details>

## Step 2 — Evaluate the signup from your backend

Call `POST /v1/signups/evaluate` with the email, the client's IP, the user-agent, and the token. Do this **before** you create the account (or right after, if you prefer to act asynchronously).

### Node.js

```bash
npm install @trialguard/node
```

```js
import { TrialGuard } from '@trialguard/node';

const tg = new TrialGuard({ secretKey: process.env.TRIALGUARD_SECRET_KEY });

app.post('/api/signup', async (req, res) => {
  const { email, password, tg_token } = req.body;

  const result = await tg.signups.evaluate({
    email,
    ip: req.ip,                       // make sure this is the real client IP behind your proxy
    userAgent: req.get('user-agent'),
    clientToken: tg_token,            // may be null — that's fine
    deviceIdCookie: req.cookies.tg_did, // undefined on first visit — that's fine too
    externalUserId: null,             // set this after you create the user, via feedback
  });

  tg.setDeviceCookie(res, result.deviceId); // one line — see "Why the cookie?" below

  // result.action is 'allow' | 'verify' | 'restrict'
  // result.score is 0–100
  // result.reasons is an array of { code, points, message }
  // result.signupId — keep this on the user record for feedback later

  switch (result.action) {
    case 'allow':
      return createUserAndStartTrial(email, password, { tgSignupId: result.signupId });
    case 'verify':
      return createUserPendingVerification(email, password, { tgSignupId: result.signupId });
    case 'restrict':
      return res.status(403).json({ error: 'Please contact support to start your trial.' });
  }
});
```

### Python

```bash
pip install trialguard
```

```python
import os
from trialguard import TrialGuard

tg = TrialGuard(secret_key=os.environ["TRIALGUARD_SECRET_KEY"])

@app.post("/api/signup")
def signup():
    body = request.get_json()
    result = tg.signups.evaluate(
        email=body["email"],
        ip=request.remote_addr,
        user_agent=request.headers.get("User-Agent"),
        client_token=body.get("tg_token"),
        device_id_cookie=request.cookies.get("tg_did"),
    )

    if result.action == "allow":
        resp = create_user_and_start_trial(body, tg_signup_id=result.signup_id)
    elif result.action == "verify":
        resp = create_user_pending_verification(body, tg_signup_id=result.signup_id)
    else:
        resp = make_response({"error": "Please contact support to start your trial."}, 403)

    tg.set_device_cookie(resp, result.device_id)  # one line — see "Why the cookie?" below
    return resp
```

### Why the cookie?

`evaluate` returns a `device_id`. The helper sets it as a first-party cookie on **your** domain:

```
Set-Cookie: tg_did=<device_id>; Max-Age=34560000; Path=/; Secure; HttpOnly; SameSite=Lax
```

Safari (and every browser on iOS) deletes anything a script writes — localStorage, JS cookies — after **7 days** without a visit, which is shorter than a trial. A cookie set by your server is exempt and lasts 400 days. Skip this line and the SDK's device identifier still works on Chrome and Firefox, but on Safari a trial cycler comes back looking like a brand-new device. It has to be set from your own origin (not a subdomain CNAMEd to a third party) or Safari applies the 7-day cap anyway.

If you don't use the helper, set the cookie yourself with exactly those attributes and pass its value back as `device_id_cookie` on later calls.

### cURL (any language)

```bash
curl -X POST https://api.trialguard.dev/v1/signups/evaluate \
  -H "Authorization: Bearer tg_sk_test_…" \
  -H "Content-Type: application/json" \
  -d '{
    "email": "alice+trial2@gmail.com",
    "ip": "203.0.113.42",
    "user_agent": "Mozilla/5.0 ...",
    "client_token": "tgct_v1....",
    "device_id_cookie": "3f9c2a1e-7b4d-4e8a-9c1f-2d5e6a7b8c9d"
  }'
```

```json
{
  "signup_id": "sg_01J7Q4M2X8",
  "score": 92,
  "action": "allow",
  "shadow_mode": true,
  "recommended_action": "restrict",
  "reasons": [
    { "code": "LINK_EMAIL_NORMALIZED_EXPIRED_TRIAL", "points": 50, "message": "Normalised email matches a prior trial that expired without converting" },
    { "code": "LINK_DEVICE_ID_EXPIRED_TRIAL", "points": 45, "message": "Persistent device identifier seen on a prior expired trial" },
    { "code": "LINK_MULTI_CATEGORY", "points": 15, "message": "Two or more independent identifier categories link to the same prior signup" },
    { "code": "LINK_IDENTITY_GRADE", "points": 15, "message": "An identity-grade identifier links to a prior expired trial" },
    { "code": "EMAIL_PLUS_ALIAS", "points": 10, "message": "Email uses plus-addressing" },
    { "code": "EMAIL_FREE_PROVIDER", "points": 5, "message": "Email is on a free consumer provider" }
  ],
  "linked_signups": [
    { "signup_id": "sg_01J5ABCD12", "created_at": "2026-07-02T09:14:31Z", "status": "trial_expired", "matched_on": ["email_normalized", "device_id"] }
  ],
  "device_id": "3f9c2a1e-7b4d-4e8a-9c1f-2d5e6a7b8c9d",
  "ruleset_version": "2026-09-22.1"
}
```

Note `shadow_mode: true` — `action` is `allow` but `recommended_action` shows what would have happened.

### Fail open

The SDKs default to a **1-second timeout**, which includes one automatic retry. If TrialGuard can't be reached they return `{ action: 'allow', score: null, failedOpen: true }` (Python: `failed_open=True`), with the cause in `error`. Pass `onError` / `on_error` to log these. Your signups never depend on our uptime. Override with `timeoutMs` if you want.

### Free-plan cap

On the Free plan, after 2,000 evaluations in a calendar month (UTC; dry runs don't count), the API still answers `200` with `action: "allow"`, `score: null` and `quota_exceeded: true` (SDKs: `quotaExceeded` / `quota_exceeded`), plus a `TrialGuard-Warning: quota_exceeded` header. Those signups are not scored or stored, so they can't be linked later. Test and live keys each have their own 2,000. Paid plans are never capped; usage over the plan's allowance is billed.

## Step 3 — Close the loop

Tell TrialGuard what happened. This is optional but it's what makes the scores get better *for you*, and it's how the dashboard shows precision/recall on your own data.

```js
// when the trial converts:
await tg.signups.feedback(user.tgSignupId, { outcome: 'converted_to_paid' });

// when you confirm an abuser (support ticket, manual review):
await tg.signups.feedback(user.tgSignupId, { outcome: 'confirmed_abuse' });

// when you confirm a false positive:
await tg.signups.feedback(user.tgSignupId, { outcome: 'confirmed_legit' });

// optional, but the best way to tune the `verify` band on your own data:
await tg.signups.feedback(user.tgSignupId, { outcome: 'verification_passed' }); // or 'verification_failed'
```

Trials are assumed expired after your configured trial length (default 14 days) unless you send `converted_to_paid` or `trial_active`.

## Step 4 — Turn on enforcement (when you're ready)

Run in shadow mode for a week or two. In the dashboard, look at **Signups → Would have been restricted** and spot-check them. When you're comfortable:

1. **Settings → Shadow mode → Off**
2. Adjust thresholds if you want (defaults: `verify` at 50, `restrict` at 80).
3. Add your own domains/IPs to the allow-list so your team never gets flagged.

Start by acting only on `verify` (e.g. require email confirmation or a phone number) and leave `restrict` handling as "route to support". Move to hard blocks only once your false-positive rate in the dashboard is where you want it.

## Handling `verify` and `restrict` — what we recommend

| Action | Suggested handling |
|--------|--------------------|
| `allow` | Create the account, start the trial. |
| `verify` | Create the account but gate the trial behind one extra step: confirmed email, phone OTP, or card on file. Most legitimate users pass in seconds; most abusers drop off. |
| `restrict` | Don't auto-start the trial. Show a friendly message with a support contact. Review in the dashboard — one click marks it legit and you can start the trial manually. |

Never show the score or reasons to the end user.

## Deleting user data

When a user asks you to delete their data, propagate it:

```js
await tg.signups.delete(user.tgSignupId);
// or, if you don't have the id:
await tg.signups.deleteByEmail(user.email);
```

## What's next

- [API reference](../api/openapi.yaml)
- [How scoring works](07-risk-engine-rules.md) — every rule, every weight
- [Privacy disclosure text](legal/privacy-disclosure-for-customers.md) for your policy
- Framework guides: Next.js, Express, Django, FastAPI, Rails, Laravel *(to be written)*
- Auth-provider guides: Clerk, Auth0, Supabase Auth, Firebase Auth *(to be written)*
