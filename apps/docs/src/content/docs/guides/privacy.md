---
title: Privacy and consent
description: What TrialGuard collects, how it is stored, and how to gate the browser script on consent.
---

TrialGuard processes signup data on your behalf, as your processor. A data processing agreement is available.

## What is collected

- **From your backend:**
  - the email address, IP address and user-agent;
  - optionally a phone number, a recovery email and your payment provider's card fingerprint.

  Phone, recovery email and card fingerprint are stored only as hashes.
- **From the browser script:**
  - a random device identifier;
  - 13 browser characteristics used for a fingerprint;
  - automation markers;
  - whether the person interacted with the page.

  Fingerprint components are hashed, and the originals discarded, the moment they arrive.

Never collected: form contents, names, precise location, browsing history, biometrics, card numbers.

## How it is stored

- **Encryption.** The raw email, IP address and user-agent are encrypted with a key unique to your account. They are deleted after your retention period, 90 days by default and configurable in the dashboard.
- **Hashing.** Identifiers used to recognise repeat signups are hashed with a key unique to your account. The same email at another TrialGuard customer produces a different hash, so data can never be matched across customers, not even by TrialGuard.
- **Location.** Everything is stored in the EU (Frankfurt).
- **Third parties.** Neither the browser script nor these docs make requests to anyone but TrialGuard.

## Consent

If your cookie banner must approve the browser script first, configure it without starting it:

```js
TrialGuard.init({ publishableKey: 'tg_pk_…', autoInit: false });
// when consent is granted:
TrialGuard.init();
```

Until then the script collects and stores nothing. Signups from people who decline are still scored from server-side signals. To stop a missing script counting against them, turn on *Treat a missing browser script as neutral* in Settings, Scoring.

## Deleting a person's data

Use Settings, Allow-lists and data in the dashboard, or the API:

```bash
curl -X POST https://api.trialguard.dev/v1/signups/delete-by-email \
  -H "Authorization: Bearer tg_sk_live_…" -H "Content-Type: application/json" \
  -d '{"email":"person@example.com"}'
```

Deletion matches every spelling of the same inbox, such as `p.e.r.s.o.n+x@gmail.com`, and removes all signals, hashes and feedback for those signups.
