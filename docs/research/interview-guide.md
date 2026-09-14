# Customer Discovery Interview Guide

**Goal:** validate that free-trial abuse is a felt, costly problem for our target segment; learn how they handle it today; test willingness to pay; recruit design partners.

**Who:** founders, heads of growth, or engineers who own signup at PLG SaaS companies with a free trial. Prioritise AI tools, devtools, email/SMS platforms, data-enrichment tools.

**How many:** 10 interviews before committing to the build; keep going during the build.

**Format:** 30 minutes, video call, one interviewer + one note-taker if possible. Record with permission.

**Rules:**
- Ask about the past and present, not the hypothetical future. "What did you do last time?" beats "Would you use…?"
- Don't pitch until the last 5 minutes. If you pitch early you'll only hear politeness.
- Follow the pain. If they light up on something unexpected, go there.
- Log every answer in `interviews/` using the template at the bottom.

---

## Section 1 — Context (3 min)

1. What does your product do, and how does someone start using it? (Free trial? Length? Card required? Freemium?)
2. Roughly how many signups a month?
3. What does a trial cost you? (Compute, credits, API calls, sends, support time — get a number if you can.)

## Section 2 — The problem (10 min)

4. Have you ever noticed the same person signing up more than once for a trial? How did you notice?
5. Tell me about the last time it happened. What did you do?
6. How often do you think it happens? Gut feel is fine. (Then:) How would you know?
7. What does it cost you when it happens? (Revenue, infra, support time, metrics confusion — probe for each.)
8. Has it ever caused a *second-order* problem — a bill spike, sender-reputation damage, a scraped dataset, an inflated growth number you had to walk back?
9. On a scale of "annoying" to "we've had meetings about it" — where is this for you?

## Section 3 — Current solution (7 min)

10. What do you do today to prevent it? (Email verification, disposable-email list, IP checks, card required, phone OTP, fingerprinting, manual review, nothing…)
11. Who built that? How long did it take? Who maintains it?
12. What does it miss? What does it wrongly catch?
13. Have you ever blocked a real customer by mistake? What happened?
14. Have you evaluated any vendor for this? (Sift, SEON, FingerprintJS, Stripe Radar, Castle…) What happened?
15. If you had to guess, what would it take for your team to build something "good enough" themselves?

## Section 4 — Decision and money (5 min)

16. If this were solved tomorrow, what would change for you? What number would move?
17. Who would need to sign off on adding a fraud-check API to your signup flow? (Engineering? Legal? Just you?)
18. What would you expect something like this to cost? (Let them anchor first.) Then: would $49/month be a no-brainer, a stretch, or not worth the meeting?
19. What would make you *not* adopt it even if it worked? (Latency, privacy concerns, another script on the page, false positives, integration time…)

## Section 5 — Pitch and ask (5 min)

Only now, describe TrialGuard in two sentences:

> "An API you call at signup with the email, IP, and a token from a small JS snippet. It returns a 0–100 abuse probability, a recommended action — allow, verify, or restrict — and the exact reasons, so you can decide. It links signups across email/device/network so changing one identifier isn't enough."

20. Reaction? What's the first thing you'd worry about?
21. Would you run it in shadow mode (score only, no enforcement) on your real signups for a month, in exchange for free usage and a say in the roadmap?
22. Can you share an anonymised list of past signups you *know* were repeats, so we can test against real data?
23. Who else should I talk to?

---

## Scoring the interview

After each call, rate 1–5:

| Dimension | 1 | 5 |
|-----------|---|---|
| Pain intensity | "Hasn't come up" | "We've built tooling and still lose money" |
| Frequency | Rare | Weekly or constant |
| Cost awareness | No idea | Has a number |
| Current solution | Nothing | DIY system with a maintainer |
| Willingness to pay | Wouldn't pay | Named a price ≥ ours unprompted |
| Design-partner fit | No | Yes + has labelled data |

A strong signal is ≥ 20/30 with a "yes" on question 21.

---

## Notes template

Copy to `docs/research/interviews/YYYY-MM-DD-company.md`:

```markdown
# [Company] — [Role] — [Date]

**Product / trial model:**
**Signups per month:**
**Cost per trial:**

## Problem
-

## Current solution
-

## Money / decision
-

## Reaction to pitch
-

## Scores
Pain: /5 · Frequency: /5 · Cost awareness: /5 · Current solution: /5 · WTP: /5 · DP fit: /5 → **/30**

## Follow-ups
- [ ] Shadow-mode design partner? (Q21)
- [ ] Labelled data? (Q22)
- [ ] Intros: (Q23)

## Verbatim quotes worth keeping
>
```
