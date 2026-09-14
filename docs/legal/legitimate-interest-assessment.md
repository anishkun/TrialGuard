# Legitimate Interest Assessment (LIA) — Draft

**Processing activity:** collection and analysis of email, network, device, and behavioural signals at SaaS signup to estimate the likelihood of repeat free-trial abuse.

**Roles:** the customer (SaaS company) is the **controller**; TrialGuard is the **processor**. This LIA is written so the customer can adopt it as the basis for their own record of processing. TrialGuard provides it as a template; each customer remains responsible for their own assessment.

**Legal basis asserted:** GDPR Art. 6(1)(f) — legitimate interests. Recital 47: *"The processing of personal data strictly necessary for the purposes of preventing fraud also constitutes a legitimate interest of the data controller concerned."*

> Draft for counsel. Follows the ICO three-part test.

---

## Part 1 — Purpose test: is there a legitimate interest?

**Interest:** preventing individuals from obtaining repeated free access to a paid service by creating multiple accounts, contrary to the service's terms.

**Why it is legitimate:**
- It is a form of fraud / abuse prevention — explicitly recognised in Recital 47.
- It protects the controller's revenue and infrastructure, and indirectly the pricing and service quality for honest users.
- It protects against misuse of trial resources for harmful purposes (spam sending, scraping, crypto mining) that can harm third parties and the controller's reputation.
- The interest is real and present, not speculative: controllers adopting TrialGuard have typically already observed the abuse.

**Benefits to others:** honest users are less likely to face blanket friction (mandatory card, phone OTP for everyone) if targeted detection is available. Third parties are protected from abuse of trial resources.

**Conclusion:** legitimate interest exists.

## Part 2 — Necessity test: is the processing necessary?

**Could the purpose be achieved another way?**

| Alternative | Assessment |
|-------------|------------|
| Require a credit card for all trials | Achieves partial prevention but imposes friction on all users, excludes users without cards, and is itself evadable (virtual cards). More intrusive to the honest majority. |
| Require phone OTP for all trials | Collects phone numbers from every user — more data, from more people, than targeted risk scoring. |
| Email verification only | Trivially evaded; does not achieve the purpose. |
| IP blocking only | High false positives (shared networks); does not achieve the purpose. |
| Manual review of all signups | Not scalable; delays access for every honest user. |
| No prevention | Does not achieve the purpose. |

**Data minimisation applied:**
- Only signals relevant to identity linkage and automation detection are collected. No names, profiles, browsing history, or content.
- Fingerprint components are hashed and discarded; only a composite hash is retained.
- Phone and payment identifiers are stored only as salted hashes.
- Raw email and IP are retained only for a configurable period (default 90 days), then reduced to hashes.
- Linkage is confined to the single controller's own signups; no cross-controller pooling.

**Conclusion:** the processing is a proportionate means of achieving the purpose, and less intrusive means are either ineffective or *more* intrusive to the majority.

## Part 3 — Balancing test: do the individual's interests override?

### Nature of the data
- Email and IP address: personal data, low sensitivity, already provided by the user to the controller for the signup itself.
- Device identifier and fingerprint hash: pseudonymous identifiers. Not special-category data.
- No special-category data (Art. 9) is processed. Country of IP is used only for a timezone-consistency check, never as a risk factor on its own.

### Reasonable expectations
- A person signing up for a free trial reasonably expects the provider to take steps to ensure the trial is used once per person, as stated in the terms.
- Fraud-prevention processing at signup is widespread and disclosed in the controller's privacy notice (text provided in `privacy-disclosure-for-customers.md`).
- The data is used at the moment it is provided, for a purpose closely connected to the transaction the person is initiating.

### Possible impact on the individual

| Impact | Severity | Mitigation |
|--------|----------|------------|
| Legitimate user asked to complete additional verification (`verify`) | Low — minor inconvenience | Default thresholds calibrated so `verify` is the primary escalation |
| Legitimate user denied a free trial (`restrict`) | Low-to-moderate — loss of a free benefit, not of a service they have paid for or rely on | Conservative `restrict` threshold; linkage gate ensures static signals alone cannot cause `restrict`; controller retains a manual-review/override path; user can contact the controller |
| Feeling of being surveilled by fingerprinting | Low-to-moderate | Transparency: disclosed in privacy notice; SDK supports consent-gated mode where the controller's counsel requires it; components discarded after hashing |
| Data breach | Moderate | Encryption at rest; hashing; short raw retention; per-tenant salts limit the blast radius |
| Discriminatory outcome | Moderate if it occurred | Geography never a standalone factor; scores fully explainable; controller can audit reasons |

### Safeguards
- Full explainability: every score comes with the list of rules that produced it.
- Human involvement: TrialGuard issues a *recommendation*; the controller decides and can override.
- Right to object: a user who objects can be marked `confirmed_legit` (zeroing future linkage weight) or deleted via API.
- Retention limits and deletion API.
- No cross-controller sharing; per-tenant salted hashes make joins impossible by design.
- Shadow mode encourages controllers to validate the system before any enforcement.

### Art. 22 (automated decision-making)
- Position: a `restrict` recommendation, even if applied automatically by the controller, does not produce a "legal effect" or "similarly significant effect". Denial of a free trial does not affect legal rights, access to essential services, employment, credit, or similar. The person may still purchase the service.
- Nonetheless, the DPA and integration guides recommend that controllers (a) provide a contact route for disputed decisions and (b) treat `restrict` as "require manual review" rather than a hard block where feasible.
- Counsel to confirm.

### Conclusion of balancing test
The controller's interest in preventing trial abuse is legitimate and pressing; the processing is targeted, minimised, and transparent; the impact on any individual is limited to loss of a free benefit with a route to human review. The individual's interests and rights do not override the controller's legitimate interest.

**Overall conclusion:** Art. 6(1)(f) is an appropriate legal basis. **Subject to counsel review, particularly on the ePrivacy consent question for the browser SDK.**

---

## Open items for counsel

1. **ePrivacy Art. 5(3):** does storing a device id in localStorage/cookie and reading device characteristics for fingerprinting fall under "strictly necessary in order to provide an information society service explicitly requested by the subscriber or user"? Fraud prevention is commonly cited as strictly necessary, but national regulators differ (CNIL, Datatilsynet, BfDI). We need a per-market position, and the consent-gated SDK mode exists for markets where the answer is "consent required".
2. **Legitimate-interest notice wording** in the customer's privacy policy — confirm the provided text is adequate.
3. **Retention default of 90 days** for raw email/IP — is this defensible, or should the default be shorter (e.g. 30 days) with hashes retained longer?
4. **Right to object handling** — is the `confirmed_legit` + delete mechanism sufficient, or do we need a dedicated objection workflow?
