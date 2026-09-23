# @trialguard/sdk (browser)

The browser half of [TrialGuard](https://trialguard.dev). On your signup page it collects device signals and a short-lived, signed client token. Your backend forwards the token when it scores the signup.

## Install

With a script tag (async, never blocks your page):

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

## Send the token with the signup

```js
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const clientToken = await TrialGuard.getToken(); // string, or null if anything went wrong
  await fetch('/api/signup', { method: 'POST', body: JSON.stringify({ email, password, tg_token: clientToken }) });
});
```

`getToken()` never throws and never hangs. It resolves as soon as the token is ready, waits at most 1.5 s while one is being prepared, and resolves `null` in any of these cases:
- an ad blocker got in the way;
- the network failed;
- the SDK is waiting for consent.

Your signup always goes through, and TrialGuard still scores it from server-side signals.

With the script tag, `tgq.push(['getToken', (token) => { … }])` works before the script has loaded.

## Consent

Configure without starting, then start when your consent platform says yes:

```js
TrialGuard.init({ publishableKey: 'tg_pk_…', autoInit: false });
// later
TrialGuard.init();
```

Until then the SDK collects nothing, stores nothing and makes no request.

## What it collects

The SDK collects:
- A random device identifier, kept in `localStorage` and a first-party cookie (`tg_did_js`).
- 13 browser characteristics used for a fingerprint: canvas, WebGL renderer, audio, fonts, timezone, languages, platform, CPU cores, memory, touch support, colour depth, colour gamut and maths precision.
- Automation markers (`navigator.webdriver` and the BotD verdict).
- Whether the user interacted with the page before submitting.

It never collects form contents, browsing history, location, or anything that needs a permission prompt. It talks only to TrialGuard. The bundled open-source libraries (FingerprintJS, BotD) have their default usage-statistics request turned off.

Safari deletes script-written storage after 7 days. Have your backend set the `tg_did` cookie from the evaluate response, as described in the quickstart.

## API

| Call | What it does |
|---|---|
| `init(options)` | Configure and start. Options: `publishableKey` (required), `autoInit` (default `true`), `tokenTimeoutMs` (default 1500), `apiBase`, `debug` |
| `init()` | Start a configured SDK (consent granted) |
| `getToken()` | `Promise<string \| null>`; never rejects |
| `destroy()` | Stop listening and forget the token (single-page apps unmounting the signup view) |
