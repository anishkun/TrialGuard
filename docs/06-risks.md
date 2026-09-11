# 6. Risk Analysis

Each risk is rated on **Likelihood** (L / M / H) and **Impact** (L / M / H). Overall severity = the combination, shown as 🔴 High, 🟠 Medium, 🟢 Low.

## 6.1 Technical risks

| ID | Risk | Likelihood | Impact | Severity | Mitigation |
|----|------|------------|--------|----------|------------|
| T-1 | **Fingerprint instability.** Browser privacy features (Safari ITP, Firefox resistFingerprinting, Brave farbling, Chrome Privacy Sandbox) make fingerprints drift or collide, so the same device is not recognised or two different devices are merged. | H | M | 🔴 | Treat fingerprint as one of several signals; always pair with a first-party persistent id; require multiple independent links for a high score; measure fingerprint-match precision on feedback data and reduce its weight if it degrades. |
| T-2 | **High false-positive rate in shared environments** (offices, universities, CGNAT mobile carriers, shared family devices) leads to legitimate users being restricted. | M | H | 🔴 | Never score on IP alone; ASN-aware weighting (mobile carriers, universities get lower IP weight); customer allow-lists; conservative default thresholds; `verify` as the default escalation rather than `restrict`. |
| T-3 | **Adversarial adaptation.** Determined abusers learn what TrialGuard checks (VPN + fresh browser profile + clean domain) and evade it. | M | M | 🟠 | Accept that the goal is raising the cost of abuse, not eliminating it; add velocity and behavioural signals post-MVP; keep rule details out of public docs; rotate and expand signal set. |
| T-4 | **Enrichment-provider dependency.** IP-intelligence or DNS lookups are slow, rate-limited, or the vendor changes pricing/terms. | M | M | 🟠 | Cache aggressively; hard timeouts with graceful degradation; abstract the provider behind an interface so it can be swapped; consider a second provider for failover. |
| T-5 | **Client-token spoofing.** Attackers craft a `client_token` without loading the SDK, or replay an old one. | M | M | 🟠 | Server-issued nonce, signed token with timestamp and short TTL, bind token to the IP/UA seen at issue time; treat mismatch as a strong risk signal. |
| T-6 | **Tenant data leakage** through a bug in query scoping. | L | H | 🟠 | Tenant id enforced at repository layer and via Postgres row-level security; automated cross-tenant tests; security review before launch. |
| T-7 | **Latency SLO breach** under load, especially when enrichment caches are cold. | M | M | 🟠 | Parallel lookups; warm caches for common ASNs/domains; load-test before design-partner onboarding; fail-open default so customer signups are never blocked by slowness. |
| T-8 | **Stale data lists** (disposable domains, IP reputation) silently degrade detection. | H | L | 🟠 | Automated refresh from multiple sources; alert if a refresh fails or list size changes abnormally; domain-age and MX heuristics as fallback. |
| T-9 | **SDK breaks customer signup page** (JS error, CSP violation, ad-blocker blocking the script). | M | M | 🟠 | SDK wrapped in try/catch, loaded async, never blocks form submit; documented CSP requirements; server-side evaluation works without SDK (with a mild risk penalty). |
| T-10 | **Rule-weight miscalibration** — default weights are guesses until real feedback data exists. | H | M | 🔴 | Shadow mode as the default for every new customer; feedback endpoint from day one; versioned rule-sets so scores are reproducible; monthly calibration review with design partners. |

## 6.2 Business risks

| ID | Risk | Likelihood | Impact | Severity | Mitigation |
|----|------|------------|--------|----------|------------|
| B-1 | **Market too small / niche.** Not enough companies feel the pain strongly enough to pay. | M | H | 🔴 | Validate willingness to pay with design partners before building beyond MVP; keep the engine generic so it can extend to referral/coupon/credit abuse (larger "growth-abuse" market). |
| B-2 | **"Build it ourselves" competition.** Customers cobble together an email checker + IP check + blocklist and consider it good enough. | H | M | 🔴 | Win on integration speed (< 1 hour), explainability, and the cross-signup linkage that is tedious to build well; publish content showing why naive checks fail; price low enough that DIY is not worth an engineer's week. |
| B-3 | **Incumbent expansion.** A fingerprinting vendor (FingerprintJS) or a fraud platform (SEON, Sift) ships a "trial abuse" feature. | M | H | 🔴 | Move fast on the beachhead; own the category name and SEO; build customer-specific value (feedback loop, calibration, integrations) that is sticky; consider becoming a customer/partner of those vendors rather than competing on raw signals. |
| B-4 | **Proving ROI is hard.** Customers cannot easily attribute saved revenue to TrialGuard, so they churn. | M | H | 🔴 | Dashboard shows "estimated trial cost avoided" using the customer's own per-trial cost input; feedback loop produces precision/recall the customer can see; shadow-mode reports before they pay. |
| B-5 | **False positives damage customer trust.** One loud incident of a legitimate user being blocked hurts the customer and TrialGuard's reputation. | M | H | 🔴 | Conservative defaults; `verify` over `restrict`; override path; treat every false positive as a P1 calibration input; public honesty that scores are probabilities. |
| B-6 | **Low signup volume at target customers** means the free tier covers them and they never upgrade. | M | M | 🟠 | Gate enforcement features (not just volume) behind paid tiers; target segments with higher volume (AI tools, devtools). |
| B-7 | **Long trust-building cycle.** Customers run shadow mode for months and never enforce. | M | M | 🟠 | Time-box shadow mode in onboarding; proactive "here's what you would have caught" reports; make turning on `verify` a one-click step. |
| B-8 | **Dependence on a single founder/engineer.** Small team; key-person risk. | M | M | 🟠 | Documentation, simple architecture, no exotic tech. |
| B-9 | **Pricing mismatch.** Usage-based pricing on evaluations penalises customers with high signup volume and low abuse — exactly the ones with the best metrics. | M | M | 🟠 | Test pricing with design partners; consider tiers based on *flagged* signups or flat plans. |

## 6.3 Privacy and legal risks

| ID | Risk | Likelihood | Impact | Severity | Mitigation |
|----|------|------------|--------|----------|------------|
| P-1 | **Device fingerprinting is regulated.** Under GDPR / ePrivacy, fingerprinting is treated like cookies and generally requires a legal basis and disclosure; some interpretations require consent. CCPA/CPRA treats it as personal information. | H | H | 🔴 | Position TrialGuard as a fraud-prevention purpose (legitimate interest under GDPR Art. 6(1)(f), recital 47 explicitly names fraud prevention); provide customers with disclosure text for privacy policies; ship a consent-gated SDK mode; data minimisation (hash and discard raw fingerprint components); document the legal analysis and get a lawyer to review before launch. |
| P-2 | **Processing personal data (email, IP) across borders.** Customers in the EU need adequate transfer mechanisms if data is hosted in the US. | M | H | 🔴 | Host in a single disclosed region; offer EU hosting early if design partners are EU-based; Standard Contractual Clauses in the DPA; no cross-tenant sharing. |
| P-3 | **Data-subject rights requests** (access, deletion, objection) reach the customer and must be executed in TrialGuard too. | H | M | 🔴 | Deletion API and bulk delete-by-email in MVP; retention limits with automatic hash-only downgrade; documented process for the customer to forward requests. |
| P-4 | **Automated decision-making concerns** (GDPR Art. 22). If a `restrict` decision is applied automatically and has a significant effect on the person, they may have rights to human review. | M | M | 🟠 | TrialGuard returns a *recommendation*; the customer decides and can add human review; `verify` (a friction step) is not a final decision; document this in the DPA and guides; override path in dashboard. |
| P-5 | **Discrimination / fairness.** Signals like IP country, language, or timezone could produce systematically worse outcomes for users in certain regions. | M | H | 🔴 | Geography is never a standalone risk factor (NFR-5.2); monitor score distributions by country in aggregate; explainable reasons make any bias visible; document the fairness stance. |
| P-6 | **Cross-customer identity graph** (future) could constitute a shared blocklist / consumer-reporting-like activity with much heavier obligations (FCRA in the US, joint-controller questions in the EU). | L (MVP) / H (later) | H | 🟠 now, 🔴 later | Explicitly out of MVP scope; if pursued, hashed identifiers only, opt-in, legal review, and possibly a different legal structure. |
| P-7 | **Security breach exposing PII** (emails, IPs, fingerprints across many customers). | L | H | 🟠 | Encryption at rest; salted per-tenant hashes for matching; minimal raw retention; API keys hashed; security review; incident-response plan and breach-notification procedure (72-hour GDPR window). |
| P-8 | **Customer misuse** — a customer uses TrialGuard data for purposes beyond fraud prevention (e.g. marketing enrichment), making TrialGuard complicit. | L | M | 🟢 | Terms of service restrict use to fraud/abuse prevention; API returns only what is needed for the decision. |
| P-9 | **Cookie-banner / consent-tool conflicts.** A customer's consent-management platform blocks the SDK until consent, so no signals are collected and the score is uninformative. | M | M | 🟠 | Server-side signals (email, IP) still work without the SDK; document how to classify the SDK as "strictly necessary / fraud prevention" where the customer's counsel agrees; consent-gated init mode. |
| P-10 | **Liability for a wrong `restrict`.** A legitimate user or business is blocked and claims damages. | L | M | 🟢 | Terms make clear that scores are probabilistic and the customer makes the decision; recommend `verify` as default; limitation-of-liability clauses. |

## 6.4 Top risks summary

The five risks that most deserve attention before and during the MVP:

1. **P-1 — Fingerprinting legality.** Get the legal basis, disclosure text, and consent-gated mode right *before* the first design partner goes live.
2. **T-2 / B-5 — False positives.** They are both a technical calibration problem and the single fastest way to lose customer trust. Conservative defaults, shadow mode, and a fast override path are non-negotiable.
3. **T-10 — Uncalibrated weights.** The product's value is unproven until real feedback data exists. The feedback loop must be used from the first day, not bolted on later.
4. **B-2 / B-3 — DIY and incumbents.** Speed of integration and explainability are the moat; ship the quickstart and the reasons list with the same care as the engine.
5. **B-4 — Proving ROI.** Build the "estimated cost avoided" view early; it is the primary reason a customer upgrades.

## 6.5 Risk review cadence

- Re-assess this register at the end of each MVP phase (see feasibility timeline) and after onboarding each design partner.
- Any false-positive incident, security finding, or legal question from a customer triggers an immediate update to the relevant row.
