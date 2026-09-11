# 4. Requirements

Requirements use MoSCoW priority: **M** = Must have (MVP), **S** = Should have (MVP if time allows), **C** = Could have (post-MVP), **W** = Won't have (this release).

## 4.1 Functional requirements

### FR-1 — Signup evaluation API

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-1.1 | The system SHALL expose `POST /v1/signups/evaluate` accepting: email, IP address, user-agent, `client_token` from the browser SDK, and optional fields (phone hash, payment-method fingerprint, customer-supplied metadata). | M |
| FR-1.2 | The response SHALL include `signup_id`, `score` (integer 0–100), `action` (`allow` / `verify` / `restrict`), `reasons[]` (machine code + human text), and `linked_signups[]`. | M |
| FR-1.3 | The API SHALL accept and evaluate a request even if the `client_token` is missing, and SHALL treat SDK absence as a (mild) risk signal. | M |
| FR-1.4 | The API SHALL be idempotent on a customer-supplied `idempotency_key` so retried requests do not create duplicate signup records. | S |
| FR-1.5 | The API SHALL support a `dry_run` flag that returns a score without persisting the signup. | S |

### FR-2 — Signal collection and enrichment

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-2.1 | The system SHALL normalise email addresses (lower-case, Gmail dot/plus stripping, known alias domains) before matching. | M |
| FR-2.2 | The system SHALL classify email domains as disposable, free-provider, corporate, or unknown using a maintained list plus MX lookup. | M |
| FR-2.3 | The system SHALL enrich IP addresses with: datacenter/VPN/proxy/Tor classification, ASN, and country. | M |
| FR-2.4 | The browser SDK SHALL compute a device fingerprint hash and set a persistent first-party identifier (cookie + localStorage). | M |
| FR-2.5 | The browser SDK SHALL detect common automation/headless markers (`navigator.webdriver`, missing plugins, inconsistent UA/platform). | S |
| FR-2.6 | The SDK SHALL record time-on-page before submit and pass it in the `client_token`. | S |
| FR-2.7 | The `client_token` SHALL be signed/encrypted so the customer's frontend cannot be trivially spoofed by a script that never loaded the SDK. | S |

### FR-3 — Cross-signup linkage

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-3.1 | The system SHALL persist, per customer, hashed identifiers for each evaluated signup: normalised email, device id, fingerprint hash, IP, IP+UA, phone hash, payment fingerprint. | M |
| FR-3.2 | On evaluation, the system SHALL find prior signups for the same customer matching any strong identifier and return them as `linked_signups[]`. | M |
| FR-3.3 | Linkage SHALL be strictly scoped to the requesting customer's tenant. | M |
| FR-3.4 | The system SHALL distinguish between links to *converted/paying* prior accounts and links to *expired-trial* prior accounts (the latter is far more suspicious). | S |

### FR-4 — Risk engine

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-4.1 | The system SHALL compute a 0–100 score from a weighted, rule-based combination of signals. | M |
| FR-4.2 | Every rule that fires SHALL emit a `reason` entry with a stable code and a human-readable description. | M |
| FR-4.3 | Customers SHALL be able to set their own `verify` and `restrict` thresholds via dashboard or API. | M |
| FR-4.4 | The system SHALL support **shadow mode** per customer: compute and store the real score, but return `action: allow`. | M |
| FR-4.5 | Customers SHALL be able to allow-list email domains and IP ranges (e.g. their own office, partners). | S |
| FR-4.6 | Rule weights SHALL be configurable per customer. | C |

### FR-5 — Feedback

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-5.1 | The system SHALL expose `POST /v1/signups/{id}/feedback` accepting `confirmed_abuse`, `confirmed_legit`, `converted_to_paid`, `trial_expired`. | M |
| FR-5.2 | Feedback SHALL be stored against the signup and used in dashboard precision/recall reporting. | M |
| FR-5.3 | A signup marked `confirmed_legit` SHALL reduce the risk contribution of links to that signup in future evaluations. | S |

### FR-6 — Dashboard

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-6.1 | Customers SHALL be able to sign up, create an organisation, and generate/revoke API keys (separate live and test keys). | M |
| FR-6.2 | The dashboard SHALL list evaluated signups with score, action, reasons, timestamp, and linked signups, with filtering by action and date. | M |
| FR-6.3 | The dashboard SHALL show a detail view per signup with every signal and every rule that fired. | M |
| FR-6.4 | Customers SHALL be able to override a signup's classification (mark legit / mark abuse) from the dashboard. | M |
| FR-6.5 | The dashboard SHALL show summary stats: signups per day by action, top reasons, and (if feedback exists) precision/recall. | S |
| FR-6.6 | The dashboard SHALL allow configuring thresholds, shadow mode, and allow-lists. | M |
| FR-6.7 | Customers SHALL be able to export signup logs as CSV. | C |

### FR-7 — SDKs and documentation

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-7.1 | A JavaScript browser SDK SHALL be provided as both a CDN `<script>` and an npm package. | M |
| FR-7.2 | Server-side SDKs SHALL be provided for Node.js and Python. | M |
| FR-7.3 | Public documentation SHALL include a quickstart that gets a developer to their first scored signup in under 60 minutes. | M |
| FR-7.4 | A test mode / sandbox SHALL exist where test API keys return deterministic scores for documented test inputs. | S |
| FR-7.5 | Server-side SDKs for Go, Ruby, and PHP. | C |

### FR-8 — Data management and privacy controls

| ID | Requirement | Priority |
|----|-------------|----------|
| FR-8.1 | The system SHALL expose `DELETE /v1/signups/{id}` and a bulk delete-by-email endpoint so customers can honour data-subject deletion requests. | M |
| FR-8.2 | The system SHALL store raw email and raw IP only as long as configured retention allows (default 90 days), keeping only hashes thereafter. | M |
| FR-8.3 | Customers SHALL be able to configure a data-retention period per tenant. | S |

## 4.2 Non-functional requirements

### NFR-1 — Performance

| ID | Requirement |
|----|-------------|
| NFR-1.1 | `POST /v1/signups/evaluate` p95 latency SHALL be < 300 ms and p99 < 800 ms, including all enrichment lookups. |
| NFR-1.2 | External enrichment lookups (IP reputation, DNS/WHOIS) SHALL be cached and SHALL have a hard timeout; a timed-out lookup SHALL degrade gracefully (signal marked `unknown`) rather than fail the request. |
| NFR-1.3 | The browser SDK SHALL add < 50 KB (gzipped) to page weight and SHALL not block page render. |
| NFR-1.4 | The system SHALL handle 100 evaluations/second per tenant in the MVP without degradation. |

### NFR-2 — Availability and reliability

| ID | Requirement |
|----|-------------|
| NFR-2.1 | Target availability of 99.9% for the evaluation API (best-effort for MVP, contractual SLA is out of scope). |
| NFR-2.2 | Server SDKs SHALL implement a configurable timeout and a documented **fail-open** default (if TrialGuard is unreachable, the customer's signup proceeds as `allow`). |
| NFR-2.3 | Database backups SHALL run daily with point-in-time recovery. |

### NFR-3 — Security

| ID | Requirement |
|----|-------------|
| NFR-3.1 | All traffic SHALL be TLS 1.2+. |
| NFR-3.2 | API keys SHALL be stored hashed; keys SHALL be revocable; live and test keys SHALL be distinguishable by prefix. |
| NFR-3.3 | Tenant isolation SHALL be enforced at the data-access layer (every query scoped by tenant id), not only at the API layer. |
| NFR-3.4 | PII at rest (email, IP) SHALL be encrypted; identifiers used for matching SHALL be stored as salted hashes (per-tenant salt). |
| NFR-3.5 | The `client_token` SHALL be signed so it cannot be forged without the SDK. |
| NFR-3.6 | Rate limiting SHALL be applied per API key. |

### NFR-4 — Privacy and compliance

| ID | Requirement |
|----|-------------|
| NFR-4.1 | TrialGuard SHALL operate as a **data processor** on behalf of the customer (controller); a Data Processing Agreement SHALL be available. |
| NFR-4.2 | The system SHALL collect only signals necessary for the scoring purpose (data minimisation); no cross-tenant sharing in MVP. |
| NFR-4.3 | Deletion requests SHALL be honoured within 30 days (target: immediate via API). |
| NFR-4.4 | Fingerprinting SHALL be documented so that customers can disclose it in their privacy policies and cookie banners; the SDK SHALL support a consent-gated initialisation mode. |
| NFR-4.5 | Data SHALL be hosted in a single, disclosed region (EU or US) in the MVP. |

### NFR-5 — Explainability and fairness

| ID | Requirement |
|----|-------------|
| NFR-5.1 | Every score SHALL be fully explainable by the list of reasons returned; there SHALL be no hidden contribution. |
| NFR-5.2 | Country / geography SHALL NOT be a direct risk factor on its own (only in combination, e.g. IP country ≠ timezone), to avoid discriminatory outcomes. |
| NFR-5.3 | The default thresholds SHALL be calibrated toward low false positives (prefer `verify` over `restrict`). |

### NFR-6 — Maintainability and operability

| ID | Requirement |
|----|-------------|
| NFR-6.1 | Rules SHALL be defined in a declarative, versioned form (config or code) so weights can be adjusted without redeploying the whole service. |
| NFR-6.2 | Every evaluation SHALL be logged with the rule-set version used, so scores can be reproduced. |
| NFR-6.3 | The service SHALL expose health checks and metrics (request rate, latency, error rate, enrichment-provider failures). |
| NFR-6.4 | Disposable-email and IP-reputation lists SHALL be refreshable without downtime. |

### NFR-7 — Usability (developer experience)

| ID | Requirement |
|----|-------------|
| NFR-7.1 | The API SHALL return consistent, documented error codes and messages. |
| NFR-7.2 | The API SHALL be versioned (`/v1/`) and backward-compatible within a major version. |
| NFR-7.3 | The quickstart SHALL be copy-pasteable and tested in CI. |
