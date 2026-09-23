---
title: Shadow mode and going live
description: See what would have been caught, then turn on enforcement when you trust it.
---

Every new account starts in shadow mode. TrialGuard scores and explains every signup, but `action` is always `allow`. The response still carries `recommended_action`, so you can log what would have happened.

## A safe way to go live

1. **Run in shadow mode for one or two weeks** on production traffic.
2. **Review what would have been restricted.** In the dashboard, open Overview and choose *Review what would have been restricted*. Open a few signups and read their reasons.
3. **Mark mistakes.** *Mark legit* on any honest signup that scored high. It takes one click, and links to that signup stop counting as evidence.
4. **Tune thresholds.** Settings, Scoring previews how the last 30 days would have been sorted as you move them.
5. **Turn shadow mode off**, and act on `verify` first: confirm the email, ask for a phone number, or take a card on file. Treat `restrict` as "route to support" until your false-positive rate in the dashboard is where you want it.

## Handling each action

| Action | Suggested handling |
|---|---|
| `allow` | Create the account and start the trial. |
| `verify` | Create the account, but gate the trial behind one extra step. Most honest users pass in seconds; most abusers leave. |
| `restrict` | Don't auto-start the trial. Show a friendly message with a support contact. |

Never show the score or reasons to the person signing up.
