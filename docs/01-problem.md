# 1. Problem Definition

## 1.1 What is the problem?

SaaS companies use free trials (typically 7, 14, or 30 days) as their primary customer acquisition mechanism. A subset of users deliberately create **multiple accounts** — using different email addresses, IP addresses, devices, browsers, or payment details — to **repeatedly access the free trial** instead of converting to a paid plan.

This is called **free-trial abuse** (also: trial cycling, trial farming, serial trialing).

Typical patterns:

| Pattern | Description |
|---------|-------------|
| Email rotation | Same person signs up with `alice@gmail.com`, `alice+2@gmail.com`, `alice@proton.me`, a disposable address, etc. |
| Device / browser rotation | Clears cookies, uses incognito, switches browsers, or uses multiple machines |
| Network rotation | VPN, proxy, mobile hotspot, or datacenter IPs to avoid IP-based linking |
| Payment-method rotation | Virtual cards, prepaid cards, or multiple real cards when a card is required |
| Account farming | Scripted or semi-automated bulk creation of trial accounts, often for resale or to extract free compute / credits |

## 1.2 Who has the problem?

**Primary sufferers:**

- **SaaS companies with a free-trial funnel**, especially where the trial grants access to something that costs real money to provide — AI/LLM credits, compute, storage, email/SMS sends, API calls, video rendering, data enrichment, etc.
- **Product-led-growth (PLG) companies** that deliberately keep signup friction low (no credit card required). Low friction is exactly what makes trial cycling cheap for the abuser.
- **Small and mid-sized SaaS teams** that cannot afford a dedicated fraud/trust-and-safety team and do not have the volume or budget for enterprise fraud platforms.

**Secondary sufferers inside those companies:**

- **Founders / CEOs** — direct revenue leakage and inflated COGS.
- **Growth & marketing teams** — distorted funnel metrics (signups, activation, conversion), which leads to bad decisions about channels and campaigns.
- **Engineering / infra teams** — wasted resources and time spent hand-building ad-hoc blocklists.
- **Support teams** — manual investigation of suspicious accounts and disputes from wrongly blocked legitimate users.

## 1.3 Why does it matter?

| Impact | Explanation |
|--------|-------------|
| **Lost subscription revenue** | Every trial cycle is a customer who would otherwise have paid (or churned honestly). At scale this is a measurable percentage of MRR. |
| **Higher infrastructure cost** | Trials of AI, compute, or usage-based products cost real money per account. Abusers extract that value indefinitely. |
| **Distorted metrics** | Fake or repeat signups inflate top-of-funnel numbers and depress conversion rates, corrupting CAC, LTV, and cohort analysis. |
| **Resource abuse** | Free credits, API quotas, and sandbox environments are used for purposes the company never intended (crypto mining, spam sending, scraping, reselling). |
| **Unfair burden on honest users** | Blunt countermeasures (mandatory credit card, phone OTP for everyone) add friction for legitimate users and reduce conversion. |

## 1.4 Why existing solutions fall short

Companies currently combine:

- Email verification and disposable-email detection
- Phone OTP
- IP address tracking and blocklists
- Browser / device fingerprinting and cookies
- Requiring a payment method up front
- General-purpose fraud / risk platforms (built for payments, not trials)

**Core limitation:** each signal is individually weak and individually evadable. A user can change their email, IP, device, or card. Companies either:

1. **Rely on one or two signals** → easy to bypass and high false-positive rate, or
2. **Adopt a heavyweight fraud platform** → expensive, designed for payment fraud and chargebacks rather than trial cycling, and over-engineered for a small team, or
3. **Add heavy friction for everyone** (credit card, phone) → hurts conversion for the 95%+ of honest users.

There is no purpose-built, easy-to-integrate product that **combines signals and returns a calibrated probability** specifically for the free-trial abuse problem.

## 1.5 Problem statement

> SaaS companies that rely on free trials lose revenue, waste infrastructure, and corrupt their growth metrics because individual users can cheaply create repeat accounts, and existing tools either rely on single evadable signals, add friction for everyone, or are too expensive and general-purpose for the job.
