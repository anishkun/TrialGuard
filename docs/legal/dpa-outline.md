# Data Processing Agreement — Outline

An outline of the clauses the TrialGuard DPA must contain, with the substantive positions filled in. Counsel drafts the operative text from this; the goal is that every commercial and technical decision is already made so drafting is mechanical.

> Not a contract. Not legal advice. Outline for counsel.

---

## 1. Parties and roles

- **Controller:** the Customer (SaaS company using TrialGuard).
- **Processor:** TrialGuard [legal entity TBD].
- Under CCPA/CPRA, TrialGuard is a **Service Provider**; the DPA includes the required service-provider certifications (no selling/sharing, no retention or use outside the business purpose, no combining with other data, notice if obligations cannot be met).

## 2. Subject matter, duration, nature, purpose

- **Subject matter:** processing of end-user signup signals to produce a trial-abuse risk score.
- **Duration:** term of the service agreement plus the deletion period.
- **Nature:** collection via API and SDK, classification, hashing, storage, matching against the Customer's own prior signups, scoring, deletion.
- **Purpose:** fraud and abuse prevention for the Customer's free-trial funnel. **No other purpose.**

## 3. Categories of data subjects and data

- **Data subjects:** the Customer's prospective users who submit a signup form.
- **Data categories:** as listed in `data-inventory.md` — email, IP, user-agent, device identifier (hashed), fingerprint (hashed), timezone, behavioural timing, optional phone (hashed), optional payment fingerprint (hashed), Customer-supplied user ID and metadata.
- **No special-category data.** The Customer agrees not to send any in `metadata`.

## 4. Processor obligations (GDPR Art. 28(3))

| Obligation | TrialGuard's position |
|------------|-----------------------|
| Process only on documented instructions | The service agreement, this DPA, and API calls constitute the instructions. TrialGuard will not process for its own purposes, including product analytics on end-user data, model training across tenants, or marketing. |
| Confidentiality of personnel | All staff with access are under confidentiality obligations; access to production data is role-restricted and logged. |
| Security (Art. 32) | See Annex II below. |
| Sub-processors | General authorisation with a published list (Annex III), 30 days' notice of changes, right to object; if objection cannot be resolved the Customer may terminate. |
| Assist with data-subject rights | Deletion API (`DELETE /signups/{id}`, `POST /signups/delete-by-email`) and signup retrieval (`GET /signups/{id}`) provided for access and erasure. Objection handled via `confirmed_legit` feedback and/or deletion. |
| Assist with Art. 32–36 (security, breach, DPIA) | Breach notification to Customer **without undue delay and within 48 hours** of TrialGuard becoming aware, to allow the Customer to meet its 72-hour obligation. Reasonable assistance with DPIAs; the LIA template is provided. |
| Deletion / return at end of service | All Customer data deleted within 30 days of termination; per-tenant hashing salt destroyed, rendering any residual backups unlinkable. Backups purged within a further 30 days. Written confirmation on request. |
| Audit | Annual written responses to reasonable security questionnaires; on-site or remote audit no more than once per 12 months at Customer's cost, with 30 days' notice, subject to confidentiality. Third-party audit reports (e.g. SOC 2, if obtained) satisfy this obligation. |

## 5. Controller obligations

- Customer warrants it has a lawful basis for the processing and has provided appropriate notice to data subjects (template provided).
- Customer is responsible for decisions taken on the basis of TrialGuard's output and for providing a human-review route where required.
- Customer will not send data beyond the categories in Section 3, and in particular no PAN/card data and no special-category data.
- Customer will propagate data-subject deletion requests to TrialGuard via the API.

## 6. International transfers

- Hosting region: **[EU / US — TBD]**, disclosed on the sub-processor list.
- Where Customer is in the EEA/UK and hosting is outside, the **EU Standard Contractual Clauses (2021/914) Module 2 (controller-to-processor)** and the **UK IDTA/Addendum** are incorporated by reference. Transfer impact assessment summary available on request.
- Data residency options (EU-only) are a post-MVP commercial feature, not a DPA default.

## 7. Liability

- Follows the liability provisions of the main service agreement. Counsel to advise whether a separate cap for data-protection claims is market-standard at our price point (typically: greater of 12 months' fees or a fixed floor).

## 8. Term and termination

- Co-terminous with the service agreement; survives for the deletion period.

---

## Annex I — Description of processing

Populated from Sections 2–3 and `data-inventory.md`.

## Annex II — Technical and organisational measures

| Area | Measure |
|------|---------|
| Encryption in transit | TLS 1.2+ on all endpoints; HSTS |
| Encryption at rest | Database and backups encrypted with provider-managed keys; raw email/IP fields additionally application-encrypted |
| Pseudonymisation | Identifiers used for matching stored as HMAC-SHA-256 with a per-tenant secret in a KMS; fingerprint components discarded after hashing |
| Tenant isolation | Tenant ID enforced at the data-access layer and via database row-level security; automated cross-tenant access tests in CI |
| Access control | Production access limited to named engineers; MFA required; access logged; no standing access to raw PII outside of incident response |
| API security | Secret keys hashed at rest; publishable keys limited to token issuance; per-key rate limiting; keys revocable instantly |
| Retention | Automated deletion of raw fields after the tenant's configured retention (default 90 days); full deletion on API request |
| Logging | Application logs exclude raw PII; request IDs allow tracing without exposing data |
| Backups | Daily encrypted backups; point-in-time recovery; backup retention 30 days |
| Vulnerability management | Dependency scanning in CI; security review before launch; responsible-disclosure policy |
| Incident response | Documented runbook; Customer notification within 48 hours of awareness |
| Business continuity | Stateless API on managed infrastructure; fail-open SDK behaviour means Customer signups are unaffected by TrialGuard downtime |

## Annex III — Sub-processors

| Sub-processor | Purpose | Location | Data |
|---------------|---------|----------|------|
| [Cloud hosting provider] | Infrastructure | [Region] | All processed data at rest |
| [IP intelligence provider] | IP classification | [Location] | IP address only |
| [Error monitoring provider] | Application error reporting | [Location] | No end-user PII (scrubbed) |

Published at `[trialguard.dev/legal/subprocessors]` with a change-notification subscription.
