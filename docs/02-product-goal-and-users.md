# 2. Product Goal & Target Users

## 2.1 Product goal

**Give SaaS companies a single, easy-to-integrate risk score at signup that tells them how likely a new account is to be a repeat free-trial user, so they can apply proportionate friction — allow, verify, or restrict — instead of blocking blindly or trusting blindly.**

### What "good" looks like

- A developer can integrate TrialGuard into a signup flow in **under one hour** (one SDK snippet + one API call).
- Every signup receives a **probability score (0–100)**, a **recommended action** (`allow` / `verify` / `restrict`), and **human-readable reasons**.
- The score combines **multiple signals** (email, network, device, behavioural, and cross-signup linkage) so that changing any one identifier is not enough to reset the trial.
- Customers **retain control**: thresholds are configurable and the final decision is always theirs.
- The system is **honest about uncertainty**: it never claims certainty, and it optimises for low false positives on legitimate users.

### Explicit non-goals

- Not a general-purpose fraud or payment-fraud platform.
- Not a login / authentication / bot-protection product (though it may complement one).
- Not a "block everything suspicious" tool — the product goal is *proportionate* friction.

## 2.2 Success metrics

| Metric | Target for MVP validation |
|--------|---------------------------|
| Time-to-first-score for a new customer | < 60 minutes from API key to first real scored signup |
| Repeat-trial detection rate (recall) on customer-labelled data | ≥ 60% of confirmed repeat trialers scored at or above the `verify` threshold |
| False-positive rate | ≤ 2% of confirmed legitimate signups scored `restrict` |
| API latency (p95) | < 300 ms |
| Design partners | 3–5 SaaS companies running TrialGuard in production |
| Qualitative | Design partners report that manual investigation time decreased and that they trust the reasons returned |

## 2.3 Target customers (who pays)

### Primary segment: small-to-mid PLG SaaS companies

- **Size:** 2–50 employees, $10k–$500k MRR, typically seed to Series A.
- **Funnel:** free trial (with or without credit card) or freemium with trial-gated features.
- **Cost-of-trial:** the trial exposes something with real marginal cost — AI/LLM tokens, compute, storage, sends, enrichment credits — *or* the product is high-value enough that a 14-day trial substitutes for a paid month.
- **Team:** no dedicated fraud/trust team; the engineering team owns the problem reactively.
- **Why they buy:** they have *already noticed* the abuse (in support tickets, infra bills, or funnel anomalies) and are hand-rolling blocklists.

### Secondary segment: growth-stage SaaS with a trust & safety function

- Larger companies that have a fraud tool for payments but nothing tuned to trial cycling.
- Buy TrialGuard as a specialised signal that feeds into their existing risk process.
- Not the MVP focus, but shapes the API design (webhooks, export, custom thresholds).

### Verticals that feel the pain most acutely

1. AI / LLM-powered tools (credits are expensive)
2. Developer tools & API products (free-tier compute)
3. Email / SMS / outreach platforms (sends cost money and abuse damages sender reputation)
4. Data enrichment / scraping / lead-gen tools
5. Design, video, and media rendering tools

## 2.4 Target users (who integrates and who uses it day-to-day)

| Persona | Role | Needs from TrialGuard |
|---------|------|-----------------------|
| **Integrating developer** | Backend or full-stack engineer at the customer | Clear docs, SDKs, a sandbox, deterministic API, low latency, minimal PII-handling burden |
| **Founder / product lead** | Owns conversion and revenue | A dashboard showing how many signups were flagged, estimated revenue protected, and confidence that honest users are not being blocked |
| **Growth / marketing analyst** | Owns funnel metrics | Ability to exclude flagged signups from reporting; export flagged accounts |
| **Support / ops** | Handles disputes | Ability to look up a signup, see *why* it was flagged, and override the decision |

## 2.5 Buyer journey (MVP assumption)

1. Founder or engineer notices repeat trials (support tickets, infra spikes, duplicate names).
2. Searches for "free trial abuse prevention" / "detect duplicate trial accounts".
3. Signs up for TrialGuard, gets an API key, integrates the SDK in staging.
4. Runs in **shadow mode** (score only, no enforcement) for 1–2 weeks to build trust.
5. Turns on `verify` and `restrict` actions with their own thresholds.
6. Converts to a paid plan based on signup volume.
