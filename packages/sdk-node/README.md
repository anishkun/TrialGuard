# @trialguard/node

Server SDK for [TrialGuard](https://trialguard.dev). It scores new signups for the likelihood that they are a repeat free-trial user and returns `allow`, `verify` or `restrict` along with the reasons.

```bash
npm install @trialguard/node
```

Requires Node 18+. It has no runtime dependencies and uses the native `fetch`.

## Evaluate a signup

```js
import { TrialGuard } from '@trialguard/node';

const tg = new TrialGuard({ secretKey: process.env.TRIALGUARD_SECRET_KEY });

app.post('/api/signup', async (req, res) => {
  const { email, password, tg_token } = req.body;

  const result = await tg.signups.evaluate({
    email,
    ip: req.ip,                              // the real client IP behind your proxy
    userAgent: req.get('user-agent'),
    clientToken: tg_token,                   // from TrialGuard.getToken() in the browser; null is fine
    deviceIdCookie: tg.getDeviceCookie(req), // undefined on a first visit is fine
  });

  tg.setDeviceCookie(res, result.deviceId);  // one line: see "Why the cookie?" in the quickstart

  switch (result.action) {
    case 'allow':    return createUserAndStartTrial(email, password, { tgSignupId: result.signupId });
    case 'verify':   return createUserPendingVerification(email, password, { tgSignupId: result.signupId });
    case 'restrict': return res.status(403).json({ error: 'Please contact support to start your trial.' });
  }
});
```

`setDeviceCookie` works with Express, Fastify, Node `http`, Fetch `Response`/`Headers` (Next.js route handlers, Hono, Remix) and Next.js `NextResponse`. For anything else, use `deviceCookieHeader(deviceId)`, which returns the exact `Set-Cookie` value.

## Fail-open

`signups.evaluate` never throws. If TrialGuard is unreachable, slow (1 s default budget, including one retry) or rejects the call, it resolves:

```js
{ action: 'allow', score: null, failedOpen: true, error: TrialGuardError }
```

Your signups never depend on TrialGuard's uptime. Pass `onError` to log or count these failures. Every other method (`feedback`, `get`, `delete`, `deleteByEmail`, `settings`) throws `TrialGuardError`, because those calls are not on your signup path.

## Close the loop, delete data

```js
await tg.signups.feedback(user.tgSignupId, { outcome: 'converted_to_paid' });
await tg.signups.feedback(user.tgSignupId, { outcome: 'confirmed_abuse' });
await tg.signups.delete(user.tgSignupId);
await tg.signups.deleteByEmail(user.email);
```
