# 10. Dashboard Wireframes (MVP)

Low-fidelity, text-based wireframes for the six screens in the MVP dashboard. The purpose is to agree on *what's on each screen and why* before any UI framework is chosen. Visual design comes later.

Design principles:
- **Reasons everywhere.** A score without its reasons is a black box. Every place a score appears, the top reason appears next to it.
- **Override is one click.** False positives are the worst outcome; fixing one must be trivial.
- **Shadow mode is the hero of onboarding.** The first thing a new customer should see is "here's what we would have caught".
- **No end-user PII on list screens.** Emails are shown masked (`al***@gmail.com`); full email only on the detail screen, only for users with permission, and never after the raw-retention period.

---

## Screen 1 — Overview (home)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ TrialGuard   Overview  Signups  Settings  Docs                    acme-corp ▾ │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  ⚠ Shadow mode is ON — scores are recorded but every action is "allow".     │
│    [Review what would have been restricted →]     [Turn on enforcement]      │
│                                                                              │
│  Last 30 days                                            [7d] [30d] [90d]    │
│  ┌──────────────┐ ┌──────────────┐ ┌──────────────┐ ┌──────────────┐         │
│  │ 4,812        │ │ 312  (6.5%)  │ │ 97   (2.0%)  │ │ ~$1,940      │         │
│  │ signups      │ │ verify       │ │ restrict     │ │ est. trial   │         │
│  │              │ │              │ │              │ │ cost avoided │         │
│  └──────────────┘ └──────────────┘ └──────────────┘ └──────────────┘         │
│                                                     (based on $20/trial ✎)   │
│                                                                              │
│  Signups per day by action                                                   │
│  ┌──────────────────────────────────────────────────────────────────────┐    │
│  │ ▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇▇ │    │
│  │ ▁▁▂▁▁▁▂▁▁▁▁▂▁▁▁▁▁▂▁▁▁▁▁▁▂▁▁▁▁▁  allow ■  verify ■  restrict ■         │    │
│  └──────────────────────────────────────────────────────────────────────┘    │
│                                                                              │
│  Top reasons (30d)                          Accuracy (from your feedback)    │
│  ┌────────────────────────────────────┐    ┌──────────────────────────────┐  │
│  │ LINK_DEVICE_ID_EXPIRED_TRIAL   142 │    │ 61 signups with feedback     │  │
│  │ EMAIL_DISPOSABLE               118 │    │                              │  │
│  │ IP_VPN_PROXY                    96 │    │ Precision @restrict    94%   │  │
│  │ LINK_EMAIL_NORMALIZED_…         71 │    │ Recall @verify         68%   │  │
│  │ LINK_IP_UA_EXPIRED_TRIAL        64 │    │ False positives          2   │  │
│  └────────────────────────────────────┘    │ [see them →]                 │  │
│                                            └──────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Why each element exists**
- Shadow-mode banner: the single most important state; drives the onboarding flow.
- "Est. trial cost avoided": the ROI number (risk B-4). Customer enters their per-trial cost once; we multiply by restricted count. Clearly labelled as an estimate.
- Top reasons: tells the customer *what kind* of abuse they have, which tells them what to do about it.
- Accuracy box: only meaningful once feedback exists; before that it shows "Send feedback to see accuracy on your own data" with a link to the docs.

## Screen 2 — Signups list

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Signups                                                                      │
│                                                                              │
│ Action: [All ▾]  Score: [≥ 0 ──────●────── 100]  Status: [All ▾]  30d ▾      │
│ Search: [email, signup id, external id, ip           ]        [Export CSV]   │
│                                                                              │
│ ┌────────┬──────┬──────────────────┬────────────────────────────┬─────────┐ │
│ │ Score  │ Act. │ Email            │ Top reason                 │ When    │ │
│ ├────────┼──────┼──────────────────┼────────────────────────────┼─────────┤ │
│ │ ● 92   │ RSTR │ al***@gmail.com  │ Email matches expired trial│ 2m ago  │ │
│ │ ● 85   │ RSTR │ ne***@outlook.com│ Device seen on expired trial│ 14m ago│ │
│ │ ● 60   │ VRFY │ x9***@tempmail.io│ Disposable email domain    │ 1h ago  │ │
│ │ ○ 20   │ ALLW │ sa***@proton.me  │ VPN / proxy IP             │ 1h ago  │ │
│ │ ○ 0    │ ALLW │ bo***@acme-co.com│ Corporate email (−10)      │ 2h ago  │ │
│ │ ● 65 ✓ │ VRFY │ jo***@gmail.com  │ Device seen on expired trial│ 3h ago │ │
│ │   ↳ marked legit by you                                                  │ │
│ └────────┴──────┴──────────────────┴────────────────────────────┴─────────┘ │
│                                                              ‹ 1 2 3 … 48 › │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Notes**
- In shadow mode, the "Act." column shows the *recommended* action with a hollow badge and a tooltip "shadow mode — not enforced".
- Row click → Screen 3.
- The ✓ marker and sub-line show feedback state inline so overrides are visible without opening the row.
- CSV export is a "Could" requirement; the button can be hidden in MVP.

## Screen 3 — Signup detail

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Signups                                                                    │
│                                                                              │
│  sg_01J7Q4M2X8                                    ext: usr_8f3k2             │
│  alice+trial2@gmail.com  ·  2026-09-14 10:22 UTC  ·  ruleset 2026-09-14.1    │
│                                                                              │
│  ┌──────────┐   Recommended: RESTRICT (shadow mode — allowed)                │
│  │    92    │   Status: trial_active                                         │
│  │  /100    │                                                                │
│  └──────────┘   [ Mark legit ✓ ]  [ Mark abuse ✗ ]  [ Delete data 🗑 ]       │
│                                                                              │
│  Why                                                                         │
│  ┌──────────────────────────────────────────────────────────────────────┐    │
│  │ +50  Normalised email matches a prior trial that expired             │    │
│  │      → sg_01J5ABCD12 (Jul 2, trial_expired)                          │    │
│  │ +45  Persistent device identifier seen on a prior expired trial      │    │
│  │      → sg_01J5ABCD12                                                 │    │
│  │ +15  Two independent identifier categories link to the same signup   │    │
│  │ +10  Email uses plus-addressing                                      │    │
│  │  +5  Email is on a free consumer provider                            │    │
│  │ ───────────────────────────────────────────────────────────────────  │    │
│  │ 125 raw → linkage capped at 80 → 95 … clamped → 92 (see note)        │    │
│  └──────────────────────────────────────────────────────────────────────┘    │
│                                                                              │
│  Linked signups                                                              │
│  ┌──────────────────┬────────────┬───────────────┬───────────────────────┐   │
│  │ sg_01J5ABCD12    │ Jul 2      │ trial_expired │ email, device         │   │
│  └──────────────────┴────────────┴───────────────┴───────────────────────┘   │
│                                                                              │
│  Signals                                                                     │
│  Email     free provider · plus alias · MX ok · domain age: n/a              │
│  Network   residential · AS7922 (Comcast, isp) · US                          │
│  Device    SDK present · not headless · storage ok · tz America/New_York     │
│  Behaviour 18.4 s to submit · token age 2.1 s · IP match ✓                   │
│                                                                              │
│  Feedback history                                                            │
│  (none yet)                                                                  │
│                                                                              │
│  Metadata   plan: pro-trial · signup_source: landing-page-b                  │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Notes**
- The "Why" box is the product. It must be readable by a support person with no context.
- "Mark legit" is a single click, no confirmation dialog (it's reversible). "Delete data" requires confirmation (it isn't).
- Linked signups are clickable → their own detail page. This is how a support person traces a chain.
- Full email is shown here only; masked once raw retention has elapsed.

## Screen 4 — Settings → Scoring

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Settings   Scoring · API keys · Allow-lists · Data · Team                    │
│                                                                              │
│  Shadow mode                                                                 │
│  (●) On — score every signup, always return "allow"    [recommended to start]│
│  ( ) Off — return verify / restrict according to thresholds                  │
│                                                                              │
│  Thresholds                                                                  │
│  allow ──────────────── verify ─────────────── restrict                      │
│  0                      [50]                   [80]                   100    │
│  ├───────────────────────●──────────────────────●─────────────────────┤      │
│                                                                              │
│  With these thresholds, over the last 30 days:                               │
│    4,403 allow (91.5%) · 312 verify (6.5%) · 97 restrict (2.0%)              │
│    ↑ updates live as you drag                                                │
│                                                                              │
│  Trial length   [14] days   (used to infer "trial expired" if no feedback)   │
│                                                                              │
│  Per-trial cost  $[20]      (used only for the "cost avoided" estimate)      │
│                                                                              │
│  Advanced                                                                    │
│  ☐ Treat missing browser SDK as neutral (0 pts instead of +10)               │
│     Turn on if you intentionally run server-only or gate the SDK on consent. │
│                                                                              │
│                                                              [Save changes]  │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Notes**
- The live "with these thresholds" preview is the key affordance: it turns an abstract number into "how many people would I have blocked".
- Only one advanced toggle in MVP. Full per-rule weight editing is post-MVP.

## Screen 5 — Settings → API keys

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ API keys                                                                     │
│                                                                              │
│  Live                                                                        │
│  ┌──────────────┬─────────────────────────┬───────────────┬───────────────┐  │
│  │ Publishable  │ tg_pk_live_9f3k…2a1     │ [copy]        │               │  │
│  │ Secret       │ tg_sk_live_••••••••••   │ [reveal once] │ [roll]        │  │
│  └──────────────┴─────────────────────────┴───────────────┴───────────────┘  │
│  Test                                                                        │
│  ┌──────────────┬─────────────────────────┬───────────────┬───────────────┐  │
│  │ Publishable  │ tg_pk_test_7hd2…c09     │ [copy]        │               │  │
│  │ Secret       │ tg_sk_test_••••••••••   │ [reveal once] │ [roll]        │  │
│  └──────────────┴─────────────────────────┴───────────────┴───────────────┘  │
│                                                                              │
│  Secret keys are shown once at creation. Rolling a key revokes the old one   │
│  after a 24-hour grace period.                                               │
│                                                                              │
│  Client-token signing secret        last rotated: never        [rotate]      │
│  Rotating invalidates tokens issued in the last 15 minutes.                  │
└──────────────────────────────────────────────────────────────────────────────┘
```

## Screen 6 — Settings → Allow-lists & Data

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Allow-lists                                                                  │
│                                                                              │
│  Email domains — signups from these always score 0                          │
│  [ acme-corp.com          ] [ partner.io            ] [+ add]                │
│                                                                              │
│  IP ranges — network rules and IP-based linking are skipped                  │
│  [ 203.0.113.0/24  (office)] [ 198.51.100.7/32 (QA) ] [+ add]                │
│                                                                              │
├──────────────────────────────────────────────────────────────────────────────┤
│ Data                                                                         │
│                                                                              │
│  Raw data retention   [90] days                                              │
│  Raw email, IP and user-agent are deleted after this period. Hashed          │
│  identifiers are kept for repeat-signup detection until you delete them.     │
│                                                                              │
│  Delete a user's data                                                        │
│  [ email or signup id                       ] [Delete…]                      │
│                                                                              │
│  Data region   EU (Frankfurt)     [Data processing agreement ↓]              │
│  Sub-processors ↗                                                            │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## Onboarding flow (first session)

```
Sign up → Create org → [Screen 5] copy test keys
       → "Install the SDK" checklist (polls for first token)
       → "Make your first evaluate call" (polls for first signup)
       → 🎉 first signup appears in [Screen 2] with a "here's what this means" callout
       → Overview [Screen 1] with shadow-mode banner
```

The checklist blocks nothing; it's a progress indicator. Time from sign-up to first scored signup is the metric we track for every new org.

## Deferred screens (not MVP)

- Team management / roles (single-user orgs in MVP; one login per org).
- Per-rule weight editor.
- Webhooks configuration.
- Security events (forged tokens, key misuse) — logged in MVP, surfaced later.
- Billing / usage (handled by the payment provider's hosted portal in MVP).
