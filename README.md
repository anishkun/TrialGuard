# TrialGuard

**Free-trial abuse prevention for SaaS.** An API + SDK that scores new signups for the likelihood that they are a repeat free-trial user, so the product can decide to **Allow**, **Verify**, or **Restrict** — without pretending to be certain.

```
New signup → collect signals → risk engine → 87% abuse probability → Allow / Verify / Restrict
```

## Documents

### Product definition

| # | Document | Contents |
|---|----------|----------|
| 1 | [Problem](docs/01-problem.md) | What the problem is, who has it, why it matters |
| 2 | [Product Goal & Target Users](docs/02-product-goal-and-users.md) | Goal, success metrics, customer and user personas |
| 3 | [Scope & MVP](docs/03-scope.md) | What the MVP will do, won't do, and what is deferred |
| 4 | [Requirements](docs/04-requirements.md) | Functional and non-functional requirements |
| 5 | [Feasibility Analysis](docs/05-feasibility.md) | Technical, business, and operational feasibility |
| 6 | [Risk Analysis](docs/06-risks.md) | Technical, business, and privacy/legal risks with mitigations |

### Pre-build work (stack-agnostic)

| Document | Contents |
|----------|----------|
| [API contract](api/openapi.yaml) | OpenAPI 3.1 spec — the single source of truth for request/response shapes and reason codes |
| [Quickstart](docs/quickstart.md) | The integration guide written *before* the product exists — the developer experience we're committing to |
| [Risk Engine Rules v0](docs/07-risk-engine-rules.md) | Rule catalogue with weights, category caps, the linkage gate, 19 worked scenarios (future test fixtures), velocity rules, open questions, calibration plan |
| [Client Token Spec](docs/08-client-token-spec.md) | Format, signing, verification order, replay/binding checks, threat model, server-set device cookie (dual-write) |
| [Data Sources](docs/09-data-sources.md) | IP-intelligence vendor evaluation, disposable-email lists, RDAP domain age, refresh/degradation strategy |
| [Dashboard Wireframes](docs/10-dashboard-wireframes.md) | Six MVP screens as text wireframes, with the rationale for every element |
| [Pricing & Packaging](docs/11-pricing.md) | Tier proposal, gating that the code must support, design-partner terms |
| [Naming & Availability](docs/12-naming.md) | npm/domain availability check, trademark to-dos, repo rename note |
| [Competitors & Technologies](docs/13-competitors-and-technologies.md) | Web-verified (Sept 2026): how SEON, IPQualityScore, Fingerprint, Castle, Sift, and four niche trial-abuse startups (Trueguard, ShieldLabs, Rupt, Verisoul) work step by step, with published pricing; every technique rated easy / moderate / hard / out of reach; implications for positioning, pricing, and naming; plain-language glossary |
| [Signal Analysis](docs/14-signal-analysis.md) | Web-verified (Sept 2026): all 16 candidate signals rated on linkage power, evasion cost, false-positive risk, cost and privacy burden; MVP vs v1.1 / v1.x / v2 / never; promotes velocity into the MVP, requires a server-set device cookie (Safari 7-day cap), rules out face verification and passkeys as signals; lists the edits needed in the other docs |
| [Legal & privacy drafts](docs/legal/README.md) | Data inventory, legitimate-interest assessment, customer-facing disclosure text, DPA outline, questions for counsel |
| [Customer interview guide](docs/research/interview-guide.md) | Discovery script, scoring rubric, notes template |

## Key principle

> Do not promise 100% detection. Reduce false positives and improve the company's ability to identify *likely* repeat-trial abuse.
