# TrialGuard

**Free-trial abuse prevention for SaaS.** An API + SDK that scores new signups for the likelihood that they are a repeat free-trial user, so the product can decide to **Allow**, **Verify**, or **Restrict** — without pretending to be certain.

```
New signup → collect signals → risk engine → 87% abuse probability → Allow / Verify / Restrict
```

## Documents

| # | Document | Contents |
|---|----------|----------|
| 1 | [Problem](docs/01-problem.md) | What the problem is, who has it, why it matters |
| 2 | [Product Goal & Target Users](docs/02-product-goal-and-users.md) | Goal, success metrics, customer and user personas |
| 3 | [Scope & MVP](docs/03-scope.md) | What the MVP will do, won't do, and what is deferred |
| 4 | [Requirements](docs/04-requirements.md) | Functional and non-functional requirements |
| 5 | [Feasibility Analysis](docs/05-feasibility.md) | Technical, business, and operational feasibility |
| 6 | [Risk Analysis](docs/06-risks.md) | Technical, business, and privacy/legal risks with mitigations |

## Key principle

> Do not promise 100% detection. Reduce false positives and improve the company's ability to identify *likely* repeat-trial abuse.
