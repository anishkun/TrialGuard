# 11. Pricing & Packaging — Proposal

**Status:** proposal for team decision. Nothing here is validated; questions 18–19 of the interview guide exist to test it. The point of deciding now is that packaging determines what the code must gate, which affects the data model (usage metering, feature flags) before the stack is chosen.

## 11.1 Principles

1. **Self-serve.** No sales call for anything under the top tier.
2. **Shadow mode is free forever.** Trust must be built before money changes hands. Everyone can see what we *would* have caught.
3. **Charge for enforcement, not for looking.** The upgrade moment is "I want to act on this".
4. **Metered on evaluations, with generous headroom.** Volume is the fairest proxy for value, but the tiers should be wide enough that most customers never think about overage.
5. **Don't punish good customers.** A tenant with high volume and low abuse gets the same per-signup price; we don't price on "flagged" counts (which would make the product cost more the better it works for them).

## 11.2 Tiers

| | **Free** | **Starter** | **Growth** | **Scale** |
|---|---|---|---|---|
| Price | $0 | **$49 / mo** | **$199 / mo** | from $799 / mo, annual |
| Evaluations / month | 2,000 | 10,000 | 50,000 | 250,000+ |
| Overage | hard stop → `allow` + warning | $0.006 / eval | $0.005 / eval | negotiated |
| Shadow mode | ✅ | ✅ | ✅ | ✅ |
| **Enforcement** (`verify` / `restrict` returned) | ❌ | ✅ | ✅ | ✅ |
| Feedback API + accuracy stats | ✅ | ✅ | ✅ | ✅ |
| Raw-data retention | 30 d | 90 d | 90 d (configurable to 180) | configurable to 365 |
| Allow-lists | ❌ | ✅ | ✅ | ✅ |
| CSV export | ❌ | ❌ | ✅ | ✅ |
| Team seats | 1 | 2 | 5 | unlimited |
| DPA | click-through | click-through | click-through | signed, with SCCs |
| Support | docs + community | email, 2 business days | email, 1 business day | shared Slack, same day |
| Data region choice | — | — | — | ✅ |
| SLA | — | — | — | 99.9% |

Overage never causes a hard block on paid tiers — it bills. On Free, exceeding the cap makes the API return `allow` with `score: null` and a `quota_exceeded` warning header, so a customer's signup flow never breaks.

## 11.3 Why these numbers

**Anchor: cost of the problem.** From the feasibility doc: a company with 5,000 signups/month, 3% repeat rate, $5–$50 per trial loses $750–$7,500/month. Starter at $49 is under 7% of the *low* end of that. Growth at $199 for 50k signups is $0.004/signup — invisible next to CAC.

**Anchor: the DIY alternative.** An engineer-week to build a naive version costs $3–5k and produces something worse. Starter pays for itself against that in the first month.

**Anchor: adjacent tools.** Email-verification APIs charge roughly $0.004–$0.01 per verification; fingerprinting APIs start around $99–$200/month; IP-intelligence add-ons run $99–$249/month. TrialGuard bundles all three categories of signal plus a decision — Growth at $199 is priced at parity with *one* of its inputs.

**Free tier at 2,000:** enough for a real early-stage company to see value on live traffic; small enough that anyone with a meaningful signup rate outgrows it in a month.

**Starter at 10,000:** covers the median target customer (interview guide will tell us if that's right).

## 11.4 What must be built to support this

| Capability | Needed by |
|------------|-----------|
| Per-tenant monthly evaluation counter (excluding `dry_run`) | Free cap, overage billing |
| Feature flags per tenant: `enforcement`, `allowlists`, `csv_export`, `retention_max_days`, `seats` | Tier gating |
| Quota-exceeded behaviour: return `allow` + header, never 4xx | Free tier |
| Billing provider integration (hosted checkout + portal) | Starter/Growth self-serve |
| Usage-based overage reporting to the billing provider | Starter/Growth |
| Plan change → flag update, effective immediately for upgrades, end of period for downgrades | All |

The data model needs: `tenant.plan`, `tenant.feature_flags` (or derived from plan), `tenant.evaluations_this_period`, `tenant.period_reset_at`.

## 11.5 Design-partner terms

Design partners get **Growth free for 12 months** in exchange for: running in production, monthly 30-minute feedback calls, sending feedback events (or exporting labelled outcomes), and permission to reference them as a customer once they're happy. Written as a one-page agreement.

## 11.6 Open questions

1. Is $49 too low to be taken seriously by a funded startup, or exactly right for self-serve? (Interview Q18.)
2. Should Free include enforcement with a much lower cap (e.g. 500 evaluations) so tiny companies can get real protection? Risk: removes the upgrade trigger.
3. Annual discount — standard 2 months free, or none until we know churn?
4. Should retention be a paid lever at all, or is that "charging for privacy" in a way that looks bad?
