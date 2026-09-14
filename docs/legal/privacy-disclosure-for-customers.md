# Privacy Disclosure Text for Customers — Draft

Text that TrialGuard customers can paste into their own privacy policy and cookie/technology notice. Provided as a convenience; each customer's counsel should adapt it.

> Draft for counsel review. Do not distribute to customers until approved.

---

## A. Privacy policy section

### Fraud and abuse prevention

When you create an account or start a free trial, we process certain information to detect and prevent fraud and abuse of our service, including attempts to obtain multiple free trials in breach of our terms.

**What we process:** your email address; your IP address and information derived from it (such as the network operator and country); information about your browser and device (such as browser type, screen size, time zone, language, and technical characteristics that together form a device signature); a randomly generated identifier stored on your device; and timing information about how the signup form was completed. If you provide a phone number or payment method, a one-way hashed version may also be used for this purpose.

**Why:** to assess whether a new signup is likely to be a repeat use of a free trial by the same person or an automated script. This protects our service, our pricing, and our other users.

**Legal basis (EEA/UK):** our legitimate interest in preventing fraud and abuse (GDPR Article 6(1)(f), Recital 47). You have the right to object — see "Your rights" below.

**How it works:** the information is analysed by our service provider, TrialGuard, which acts on our behalf and under our instructions. TrialGuard produces a risk estimate and an explanation. It does not make the final decision: we do, and we may ask you to complete an additional verification step or to contact us before your trial is activated. TrialGuard does not share your information with other companies or use it for its own purposes.

**Retention:** raw identifiers (such as your email and IP address) are retained for this purpose for up to [90] days. Irreversibly hashed versions may be kept for longer to detect repeat signups, and are deleted when your account data is deleted.

**Your rights:** you may object to this processing, request access to or deletion of this data, or ask us to review a decision that affected your access, by contacting [privacy@customer.example]. If we decline a free trial based on this assessment, you may contact us for a human review.

---

## B. Cookie / storage technology notice entry

| Name | Provider | Type | Purpose | Duration |
|------|----------|------|---------|----------|
| `_tg_did` | TrialGuard (on our behalf) | First-party cookie + localStorage | Fraud and abuse prevention: recognises a device that has previously started a free trial | 2 years |

**Category:** Strictly necessary / security & fraud prevention. *(Where your counsel determines consent is required in your market, categorise as "Functional" or "Security" and initialise the TrialGuard SDK only after consent — see the consent-gated integration guide.)*

---

## C. Short-form in-product notice (optional)

For customers who want a one-line notice near the signup button:

> We check new signups for signs of fraud and repeat free trials. [Learn more](#link-to-privacy-policy).

---

## D. Notes for the customer's counsel

- TrialGuard is a **processor** (GDPR) / **service provider** (CCPA/CPRA). A DPA is available.
- Data is hosted in **[region]**. For EEA customers using non-EEA hosting, the DPA incorporates Standard Contractual Clauses (Module 2).
- TrialGuard does **not** pool or share data across its customers. Identifiers are hashed with a key unique to your account.
- TrialGuard does **not** use your users' data for training, analytics products, advertising, or any purpose other than providing the service to you.
- The SDK supports a **consent-gated mode**: the script can be loaded but not initialised until your consent-management platform signals consent. Without the SDK, server-side signals (email, IP) are still evaluated.
- A **deletion API** is available so that data-subject deletion requests you receive can be propagated to TrialGuard immediately.
