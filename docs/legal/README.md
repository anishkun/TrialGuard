# Legal & Privacy Drafts

> **These are working drafts written to give a lawyer something concrete to review. They are not legal advice and must not be published or signed until reviewed by qualified counsel in the relevant jurisdictions (at minimum: EU/GDPR and US/CCPA).**

| Document | Purpose | Status |
|----------|---------|--------|
| [legitimate-interest-assessment.md](legitimate-interest-assessment.md) | Internal GDPR Art. 6(1)(f) analysis for fingerprinting and signal processing | Draft for counsel |
| [privacy-disclosure-for-customers.md](privacy-disclosure-for-customers.md) | Text customers paste into their privacy policy / cookie notice | Draft for counsel |
| [dpa-outline.md](dpa-outline.md) | Data Processing Agreement outline (controller = customer, processor = TrialGuard) | Outline for counsel to draft from |
| [data-inventory.md](data-inventory.md) | What we collect, why, how long, in what form | Draft — engineering must keep this accurate |

## Questions to put to counsel

1. Is the SDK's fingerprinting "strictly necessary" for a service the user requested (fraud prevention) under ePrivacy Art. 5(3), such that it does not require consent — or does it require consent in some member states (e.g. Germany, France/CNIL guidance)?
2. Is legitimate interest (Art. 6(1)(f), Recital 47 "fraud prevention") a sufficient legal basis for the customer as controller, given the balancing test in the LIA?
3. Does a `restrict` recommendation, if a customer applies it automatically, constitute a decision with "legal or similarly significant effect" under Art. 22? Our position: no — denial of a free trial is not significant, and the customer can add human review — but we want confirmation.
4. Do salted per-tenant hashes of email/IP/fingerprint count as pseudonymised personal data (yes, we assume) and does that change retention obligations?
5. US: is any of this consumer-reporting activity under FCRA? Our position: no in the MVP (no cross-customer data sharing; no eligibility decision for credit/employment/insurance). This question becomes serious if a cross-customer graph is ever built.
6. CCPA/CPRA: is fingerprinting "sale" or "sharing"? Our position: no — TrialGuard is a service provider, data is not shared with third parties for their own purposes.
7. Which hosting region should we start in, and if EU customers use US hosting, are the SCCs in the DPA sufficient?
