---
title: How scoring works
description: Evidence, categories, caps and the linkage gate, in plain language.
---

TrialGuard answers one question at signup time: **has this person had a trial here before?** It never answers with certainty. It gives a score from 0 to 100 and the evidence behind it.

## Evidence adds up

Each rule that fires adds points and appears as a reason on the response. Rules fall into categories:

| Category | Answers | Examples |
|---|---|---|
| Seen before (linkage) | Does this signup share an identifier with an earlier one here? | Same normalised email, same device, same payment card |
| Many signups at once (velocity) | Is someone creating accounts in bulk? | Three signups from one device in a day |
| Email | Is the address throwaway or brand new? | Disposable provider, domain registered last week |
| Network | Where is the connection coming from? | Tor, a data centre, a VPN |
| Device | Is this a real browser? | Headless automation, browser script missing |
| Behaviour | Is this a human, and is the token genuine? | Form filled in under 3 seconds, replayed token |
| Lowers risk | What makes this look honest? | Established company domain, link to a paying account |

## Caps keep any one kind of evidence from dominating

Each category has a cap. A disposable email, for example, can never be worth more than 40 points however many email rules fire. Linkage has the highest cap, because a match with an earlier trial is the strongest evidence there is.

## The linkage gate

Without evidence that this person has been here before, a score stops at **65**, which is `verify` and never `restrict`. Only three kinds of evidence can lift it:
- a linkage rule;
- a velocity rule;
- a hard rule, such as a headless browser or a forged or replayed token.

A disposable email on a VPN from a fresh browser is suspicious. It is also exactly what a privacy-conscious first-time user looks like. The gate means you ask such a person to verify rather than turning them away.

## Status of earlier signups matters

A match with an earlier signup counts in full when that trial expired unused or you marked it as abuse. It counts half while the earlier trial is still active. It counts nothing when the earlier account became a paying customer or you marked it legit. Your feedback changes future scores: see [Close the loop](/quickstart/#step-3--close-the-loop).

## Thresholds and shadow mode

The default thresholds are `verify` from 50 and `restrict` from 80. You set your own in the dashboard, which previews how the last 30 days would have been sorted. In shadow mode, `action` is always `allow` and `recommended_action` shows what would have happened.

Every rule, with its current weight, is on the [reason codes](/concepts/reason-codes/) page.
