# 5. Feasibility Analysis

## 5.1 Technical feasibility

**Verdict: Feasible with a small team using mature, commodity components. No research-grade problems in the MVP.**

### 5.1.1 Are the building blocks available?

| Component | Approach | Maturity |
|-----------|----------|----------|
| REST API | Any modern web framework (Node/TypeScript, Python/FastAPI, Go) | Commodity |
| Data store | PostgreSQL (tenant-scoped tables, indexed hash columns for linkage lookups) | Commodity |
| Cache | Redis for enrichment cache, rate limiting, idempotency keys | Commodity |
| Email classification | Open-source disposable-domain lists + MX lookup + hand-maintained free-provider list | Available, needs ongoing curation |
| IP reputation | Third-party IP intelligence API (e.g. IPinfo, MaxMind, IPQualityScore) or open datasets | Available, paid at scale |
| Browser fingerprinting | Open-source fingerprinting libraries (e.g. FingerprintJS OSS) as a starting point, or a home-grown subset | Available; accuracy is the known hard part |
| Rule engine | In-process weighted rules in code or a small declarative config | Trivial to build |
| Dashboard | Standard SPA + auth (Clerk/Auth0/self-hosted) | Commodity |
| Hosting | Managed cloud (Fly.io, Render, AWS, GCP) | Commodity |

Nothing in the MVP requires ML infrastructure, streaming systems, or novel algorithms.

### 5.1.2 Key technical challenges

| Challenge | Difficulty | Mitigation |
|-----------|------------|------------|
| **Fingerprint stability** — the same device must hash the same across sessions; browser updates and privacy features (Safari ITP, Brave, Firefox RFP) degrade this | Medium-High | Combine fingerprint with a persistent first-party cookie/localStorage id; treat fingerprint as *one* signal among many; accept partial linkage |
| **Latency budget** — enrichment calls (IP intel, DNS) can be slow | Medium | Aggressive caching, parallel lookups, hard timeouts with graceful degradation |
| **False positives on shared environments** — offices, universities, CGNAT mobile networks share IPs; families share devices | Medium | Never score on IP alone; require ≥ 2 independent linking signals for high scores; allow-lists |
| **Spoof resistance of the client token** | Medium | Sign the token server-side (SDK fetches a nonce), include timestamp, reject stale tokens |
| **Data curation** — disposable-domain lists go stale fast | Low-Medium | Automated refresh from multiple upstream lists + heuristics (domain age, MX patterns) |
| **Multi-tenant isolation** | Low | Tenant id on every row; row-level security or repository-layer enforcement; tested |

### 5.1.3 Team and timeline estimate

- **Team:** 2 engineers (1 backend, 1 full-stack) + 1 product/founder. Optionally a part-time designer.
- **MVP timeline:** ~10–14 weeks to a design-partner-ready release.

| Phase | Weeks | Deliverable |
|-------|-------|-------------|
| 1 | 1–3 | Evaluation API, Postgres schema, email + IP enrichment, rule engine v0, test keys |
| 2 | 4–6 | Browser SDK, signed client token, fingerprint + device id, linkage |
| 3 | 7–9 | Dashboard (keys, thresholds, signup log, detail, override), feedback endpoint |
| 4 | 10–12 | Node + Python SDKs, docs + quickstart, shadow mode, deletion/retention endpoints |
| 5 | 13–14 | Design-partner onboarding, hardening, calibration of default weights |

### 5.1.4 Technical feasibility conclusion

The MVP is well within reach of a small, competent team. The main risk is not *building* it but *calibrating* it — getting the weights right so the score is useful requires real customer data, which is why shadow mode and the feedback loop are in the MVP.

---

## 5.2 Business feasibility

**Verdict: Feasible as a focused, capital-efficient SaaS. The market is real but niche; success depends on clear positioning against general fraud tools and on proving ROI quickly.**

### 5.2.1 Market

- **Total addressable:** every SaaS company with a free trial or freemium tier — tens of thousands globally.
- **Serviceable:** PLG SaaS companies with (a) meaningful trial cost and (b) enough signup volume to notice abuse — realistically thousands.
- **Initial beachhead:** AI-powered SaaS and developer tools with credit-based trials, where the cost of abuse is most visible and the buyers are technical (easy to integrate an API).

### 5.2.2 Competitive landscape

| Category | Examples | How TrialGuard differs |
|----------|----------|------------------------|
| General fraud / risk platforms | Sift, Kount, Signifyd, SEON, Arkose | Built for payment fraud, chargebacks, ATO. Expensive, enterprise sales cycles, over-featured for trial abuse. TrialGuard is narrow, cheap, and self-serve. |
| Device fingerprinting APIs | FingerprintJS Pro, Castle | Provide a *signal*, not a decision. TrialGuard consumes such signals and adds email, network, linkage, and a decision. Could be a partner/supplier. |
| Email verification services | ZeroBounce, Kickbox, NeverBounce, Hunter | Single-signal. TrialGuard uses email classification as one input. |
| Bot protection | Cloudflare Turnstile, reCAPTCHA, hCaptcha | Stops bots, not humans cycling trials. Complementary. |
| Payment providers' risk tools | Stripe Radar | Only fires if a card is collected; no-card trials are invisible. |
| DIY | Internal blocklists, ad-hoc SQL | The real competitor. TrialGuard must be faster to integrate than building it in-house. |

**Positioning:** "The only risk score built specifically for free-trial abuse — integrate in an hour, run in shadow mode, and see exactly why each signup was flagged."

### 5.2.3 Pricing model (hypothesis)

Usage-based on evaluated signups, with a free tier to drive self-serve adoption:

| Tier | Price | Included |
|------|-------|----------|
| Free | $0 | 1,000 evaluations/month, shadow mode, 30-day retention |
| Starter | ~$49/month | 10,000 evaluations, enforcement, 90-day retention |
| Growth | ~$199/month | 50,000 evaluations, allow-lists, CSV export, priority support |
| Scale | Custom | Higher volume, longer retention, DPA, SLA |

**ROI framing for the customer:** if a trial costs $5–$50 in infra/credits and even 3% of signups are repeats, a company with 5,000 signups/month loses $750–$7,500/month — well above the Starter/Growth price.

### 5.2.4 Go-to-market

1. **Design partners (months 1–4):** 3–5 companies recruited from founder networks, AI/devtool communities, and Indie Hackers / Hacker News. Free in exchange for feedback and labelled data.
2. **Self-serve launch (month 5+):** docs-first, SEO on "free trial abuse", "duplicate trial accounts", "trial fraud"; launch on Product Hunt / HN; content on how trial cycling works.
3. **Integrations:** marketplace listings and guides for Clerk, Auth0, Supabase Auth, Firebase Auth, Stripe — the places where signup logic already lives.
4. **Partnerships:** email-verification and fingerprinting vendors as data suppliers; auth providers as distribution.

### 5.2.5 Cost structure (MVP phase)

| Cost | Monthly estimate |
|------|------------------|
| Hosting (API, DB, Redis, dashboard) | $100–$400 |
| IP intelligence API | $0–$300 (free tiers early; scales with volume) |
| Auth, email, monitoring, misc SaaS | $100–$200 |
| Domain, docs hosting, CDN | $20–$50 |
| **Total non-people cost** | **~$250–$950 / month** |

People cost dominates; the product can be built and validated by 2–3 people on savings or a small pre-seed.

### 5.2.6 Business feasibility conclusion

Low capital requirements, a clear ROI story, an identifiable beachhead, and a "DIY is the competitor" dynamic that favours a fast-to-integrate product. The main business risks are market size (niche) and the temptation of customers to build a "good enough" version internally — both addressed in the risk analysis.

---

## 5.3 Operational feasibility

**Verdict: Feasible. Day-to-day operation of the MVP is light, but two ongoing duties — data-list curation and false-positive support — must be staffed from day one.**

### 5.3.1 Running the service

| Operational duty | Effort | Notes |
|------------------|--------|-------|
| Uptime / on-call | Low | Single region, managed DB, stateless API. Fail-open design means customer signups are not blocked by TrialGuard downtime. |
| Monitoring | Low | Latency, error rate, enrichment-provider failure rate, per-tenant volume anomalies. |
| Deployments | Low | CI/CD; rule changes are config, not full releases. |
| Data-list curation | **Medium, ongoing** | Disposable-email domains and IP-reputation data go stale weekly. Automate refresh; spot-check monthly. |
| Rule calibration | **Medium, ongoing** | Review feedback data monthly; adjust default weights; communicate changes to customers. |

### 5.3.2 Customer-facing operations

| Duty | Effort | Notes |
|------|--------|-------|
| Onboarding | Low-Medium | Self-serve docs; design partners get a 30-minute call. |
| Support: "why was this user flagged?" | Medium | Reasons in the dashboard answer most of these. Remaining cases need a human look. |
| Support: false-positive disputes | **Medium, reputationally important** | Every wrongly restricted legitimate user is the worst outcome. Must have a fast override path and treat each as a calibration input. |
| Privacy requests (deletion, DPA signing) | Low-Medium | Deletion is an API call; DPA is a template. |

### 5.3.3 Will customers actually adopt it operationally?

Adoption barriers and how the MVP addresses them:

| Barrier | Mitigation in MVP |
|---------|-------------------|
| "I don't trust a black box to block my users" | Full reasons on every score; shadow mode first; customer sets thresholds and makes the final call |
| "Integration will take my engineers a sprint" | One SDK snippet + one API call; SDKs; < 60-minute quickstart |
| "Adding a script to my signup page will slow it down / scare my privacy-conscious users" | < 50 KB async SDK; consent-gated mode; clear disclosure text customers can reuse |
| "What if TrialGuard goes down?" | Fail-open default in SDKs |
| "Legal will ask about GDPR" | Processor model, DPA, deletion API, retention controls, single disclosed region |

### 5.3.4 Operational feasibility conclusion

A 2–3 person team can operate the MVP. The non-obvious operational load is *curation and calibration*, not infrastructure — this should be scheduled as recurring work rather than treated as incidental.
