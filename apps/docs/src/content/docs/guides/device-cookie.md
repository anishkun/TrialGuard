---
title: The device cookie
description: Why your backend sets tg_did, and how to do it in any framework.
---

`evaluate` returns a `device_id`. Set it as a cookie on **your** signup response, and pass it back as `device_id_cookie` on later calls:

```
Set-Cookie: tg_did=<device_id>; Max-Age=34560000; Path=/; Secure; HttpOnly; SameSite=Lax
```

## Why

Safari, and every browser on iOS, deletes anything a script writes after **7 days** without a visit. That covers `localStorage` and cookies set by JavaScript, and 7 days is shorter than most trials. Someone cycling trials comes back after the trial ends, by which time the browser script's own identifier is gone.

A cookie set by your **server** is exempt and lasts 400 days. That one line is the difference between recognising a returning device on iOS and not.

The cookie must be set from your own domain. A subdomain that points at a third party through a CNAME gets the 7-day cap too.

## With the SDKs

Node: `tg.setDeviceCookie(res, result.deviceId)` works with Express, Fastify, Node `http`, Fetch `Response` (Next.js route handlers, Hono, Remix) and Next.js `NextResponse`. `tg.getDeviceCookie(req)` reads it back.

Python: `tg.set_device_cookie(response, result.device_id)` works with Flask, Django and FastAPI or Starlette. `tg.get_device_cookie(request)` reads it back.

## When both copies exist and disagree

If the browser script's identifier and your cookie differ, TrialGuard trusts the cookie, links on both, and adds `DEVICE_ID_CONFLICT` (+10). That usually means someone cleared their browser storage. A value in `device_id_cookie` that is not a valid identifier is ignored, never rejected, because the end user controls it.
