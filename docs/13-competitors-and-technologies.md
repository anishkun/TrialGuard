# 13. Competitors, How They Work, and What Is Hard to Build

This document answers three questions:

1. If TrialGuard were a product on the market today, who would it compete with?
2. How does each competitor's product actually work, step by step?
3. Which of the technologies they use are easy for a small team to copy, and which are genuinely hard or effectively out of reach?

It is written to be understandable without a fraud-prevention background. Abbreviations are avoided. Whenever a technical word or concept appears for the first time, a short plain-language explanation follows it. A glossary at the end collects all of them in one place.

**A note on accuracy.** Vendors change their products, pricing, and marketing constantly, and much of how they work internally is not published. The descriptions below were checked against the vendors' own websites, documentation, and pricing pages on 20 September 2026 (sources are listed in Section 13.14). Where something is a vendor's claim rather than an established fact, it is marked as a claim. Where a widely repeated description turned out to be wrong — most notably the idea that device fingerprinting survives a switch between browsers — the correction is stated explicitly. Prices are the published list prices on that date and will drift.

---

## 13.1 The problem everyone is solving

A person signs up for a free trial, uses it up, and then signs up again with a fresh email address to get another one. From the software company's point of view this looks like a new customer. The core job of every product in this document is to answer one question at the moment of signup:

> *Have we seen this person (or this machine, or this pattern) before, even though they are pretending to be new?*

Nobody can answer that with certainty. Every product instead collects **signals** — small pieces of evidence — and combines them into a **risk score**, usually a number from 0 to 100, where higher means "more likely to be an abuser." The customer then decides what to do at different score levels: let the signup through, ask for extra verification (a phone number, a payment card), or block it.

There are only five broad places where signals can come from, and every competitor is essentially a different bet on which of the five matters most:

| Signal family | The question it tries to answer | Example signals |
|---|---|---|
| **Identity** | Does this email address or phone number belong to a real, established person? | Age of the email, whether it is registered on other services, whether the domain is a throwaway provider |
| **Network** | Where is this connection actually coming from? | Whether the internet address belongs to a home, a company, a data centre, a virtual private network, or an anonymity network |
| **Device** | Is this the same physical computer or phone we saw last week? | Browser and hardware characteristics that together form a "fingerprint" |
| **Behaviour** | Is a human doing this, and do they behave like a normal new user? | Typing rhythm, mouse movement, how fast the form was filled |
| **History and shared knowledge** | Has this device, address, or email caused trouble before — here or anywhere else? | Internal records; data pooled across many companies |

Keep these five families in mind; the competitor deep dives below map each product onto them.

---

## 13.2 The competitive map

TrialGuard's competitors fall into five groups. The first group did not appear in the earlier feasibility analysis and is the most important finding of this research.

### Group A — Niche trial-abuse and multi-accounting startups (the closest competitors)

A cluster of small, self-serve, developer-focused products has appeared in the last few years that attack *exactly* TrialGuard's problem — one person creating many accounts — at *exactly* TrialGuard's price point. They are detailed in Section 13.8.

- **Trueguard** — "free-tier abuse prevention" as the headline use case; JavaScript snippet plus one backend call; 0–100 score with block / challenge / flag / allow; free tier then $49.99 per month. Closest to TrialGuard's stated positioning, and a near-identical name.
- **ShieldLabs** — persistent device identification plus named "high-risk events" (multi-accounting, account sharing, impossible travel, account takeover); free tier then $79 per month.
- **Rupt** — started with account-*sharing* detection (one account, many people) and added an explicit repeat-trials detector; free preview then $299 per month.
- **Verisoul** — fake-account prevention with an account-linking graph and optional step-up checks (phone, face match, identity document); $99 to $399 per month by monthly active users.

### Group B — General fraud-prevention platforms

Products sold to online businesses to stop many kinds of fraud at once: fake accounts, stolen payment cards, account takeovers, promotion abuse, and free-trial abuse. Trial abuse is one use case among many for them, and their pricing reflects an enterprise buyer.

- **SEON** — bets on identity signals (the "digital footprint" of an email or phone number). From $699 per month.
- **IPQualityScore** — bets on network signals and a large, constantly refreshed reputation database. From $99 per month, but fake-account detection and device fingerprinting are enterprise-only.
- **Sift** — bets on machine learning over data pooled from thousands of customers. Quote-only pricing.

Others in this group, mentioned in the feasibility analysis but not detailed here: Kount, Signifyd, Arkose Labs, Forter, Riskified, DataDome. They follow the same patterns as the three above.

### Group C — Signal providers (potential suppliers as much as competitors)

Products that produce one very strong signal and hand it to the customer to make their own decision.

- **Fingerprint (formerly FingerprintJS Pro)** — bets on device signals. Free tier then $99 per month.
- **Castle** — bets on device signals plus behaviour, with a policy engine. Free tier then $200 per month.

These companies mostly compete on "tell me if this is the same device" rather than "decide whether to allow this trial." TrialGuard could buy from them rather than fight them — though both now publish trial-abuse use-case pages and Castle's rules engine can be configured for it directly.

### Group D — Adjacent single-purpose tools

Each solves a neighbouring problem and is sometimes stretched to cover trial abuse:

- **Email verification services** (ZeroBounce, Kickbox, NeverBounce, Hunter): tell you whether an email address is real and deliverable. Good at catching throwaway addresses, blind to everything else.
- **Bot protection** (Cloudflare Turnstile, Google reCAPTCHA, hCaptcha): tell humans from automated scripts. A human cycling trials by hand passes straight through.
- **Payment-processor risk tools** (Stripe Radar): score the payment card. Useless when the trial does not ask for a card.

### Group E — Building it yourself

The most common "competitor" in practice: an engineer at the customer wires together free components — an open-source fingerprinting library, a downloadable internet-address database, a list of throwaway email domains, and some hand-written rules. Section 13.10 covers this in detail because it is what TrialGuard must be clearly better than.

---

## 13.3 SEON — the digital footprint approach

### What it is

SEON is a fraud-prevention platform whose distinguishing idea is **digital footprinting**: checking whether an email address or phone number has an established life on the internet. The reasoning is simple. A real person's email has been used for years to sign up for shopping, streaming, and social sites. An abuser's throwaway email was created ten minutes ago and has been used for nothing.

The technique belongs to a field called **open source intelligence** — gathering information about someone from sources that are publicly reachable, without special access.

### How it works, step by step

**Step 1 — Collection.** When a customer submits an email address or phone number to SEON's programming interface (a programming interface is a way for one piece of software to send a request to another and get a structured answer back), SEON's servers quietly ask a large number of other online services whether an account exists for that email or phone number. SEON's own documentation says the email check covers "more than 250 digital platforms" (older third-party write-ups say fifty; the vendor's current figure is higher). The platforms are grouped into categories rather than listed by name: for personal accounts, social media, e-commerce, entertainment, dating, betting and gaming, travel, health and fitness, real estate, and technology; for business accounts, jobs and employment, money transfer, education, and technology. For phone numbers the categories are similar, with messaging applications added.

How is that possible without the account's password? Most websites leak the answer through their own signup or password-reset flows. If you type an email into a "forgot password" form and the site says "we sent you a reset link" for a real account but "no account found" for a fake one, the site has just confirmed whether the account exists. Automated versions of these probes, done carefully so as not to trigger any message to the real user, form the basis of the check. For phone numbers, messaging services such as WhatsApp and Telegram can reveal whether a number is registered, and sometimes a profile picture or "last seen" status.

Alongside the footprint, SEON collects the usual network and device data: the internet address of the signup, the browser characteristics, and so on.

**Step 2 — Processing.** The results are turned into features (a feature is one measurable fact about a signup, such as "email is registered on a social media platform: yes"). According to SEON's documentation, the email module returns, among other things: the **number of online profiles found**; an **approximate minimum age** of the email address in months (inferred from the oldest account it can find that was registered with it); whether the address appears in known **data breaches** (a leaked address is, perhaps counter-intuitively, a sign of a *real, long-lived* address); a **consortium fraud history** flag (whether other SEON customers have reported this address); domain facts such as creation date, registrar, and mail exchanger records; and whether the domain is a throwaway or free-webmail provider. SEON markets the total as "900+ signals" across its email, phone, internet-address, and device modules.

**Step 3 — Scoring.** All features are fed into a scoring model. SEON describes its model as "whitebox" machine learning — machine learning is software that learns patterns from examples rather than following hand-written rules, and "whitebox" means the customer can see exactly why a score came out the way it did, typically because the model is a **decision tree** (a flowchart of yes/no questions, where each path leads to a score) rather than an opaque model. The digital footprint is weighted heavily: an email with zero hits across hundreds of services scores very high risk; an email with hits on ten of them scores very low. The customer can also add their own rules on top. One detail worth knowing: SEON's standalone footprint lookups return only the raw data — the score and rules come only when the full fraud platform is used.

**Pricing (published).** Starter at $699 per month for 2,500 fraud checks, 10 dashboard users, and 50 custom rules; Premium is quote-based with unlimited checks and adds case management and anti-money-laundering compliance tooling. At the Starter price a single check costs roughly $0.28 — more than fifty times what the niche trial-abuse tools charge per event (Section 13.8).

### What it is good at

- Catching the single most common trial-abuse tactic: a brand-new throwaway email. Nothing else distinguishes "new email from a real person" and "new email from a repeat abuser" as directly.
- Explainability. Because the model is a decision tree and the signals are human-readable ("no social profiles found"), customers can understand and trust the reasons.

### Where it is weak for trial abuse specifically

- A patient abuser can use an *old* real email — their own secondary address, or one bought cheaply — and pass the footprint test.
- The footprint says nothing about whether *this device* has already had a trial. Two different old emails from the same laptop look like two different legitimate people.
- The technique depends on other companies' websites behaving in a predictable way. Every time Google or LinkedIn changes their password-reset flow, one of SEON's probes breaks and must be repaired. The target sites also actively try to stop this kind of probing (see Section 13.11).

---

## 13.4 IPQualityScore — the threat-intelligence approach

### What it is

IPQualityScore (the company name contains an abbreviation, but it is a proper name and is used as such) is best understood as a huge, constantly refreshed ledger of the reputation of internet infrastructure: internet addresses, email domains, phone numbers, and payment details. Its distinguishing idea is that abuse leaves traces on the infrastructure it passes through, and that if you watch enough of the internet you can see those traces in near real time.

### How it works, step by step

**Step 1 — Collection.**

- *Honeypots.* IPQualityScore operates decoy websites and signup forms across the internet whose only purpose is to be found and attacked by automated scripts and account-creation farms. Anything that fills in a honeypot form is by definition not a legitimate user, so every internet address, email pattern, and browser signature seen there goes straight into a blacklist. (A honeypot is a trap: a fake target that looks real to an attacker and records whoever touches it.)
- *Infrastructure mapping.* The company continuously maps which ranges of internet addresses belong to data centres and cloud hosting companies (Amazon Web Services, DigitalOcean, Hetzner, and so on), which belong to virtual private network providers, and which are exit points of the Tor anonymity network. A virtual private network is a service that routes your traffic through another computer so websites see that computer's address instead of yours; Tor is a volunteer-run network that bounces traffic through several relays for the same purpose, more aggressively. A signup arriving from a data centre or a known virtual private network address is suspicious because ordinary people browse from home and mobile connections, not from rented servers.
- *Cross-customer feedback.* Customers report confirmed fraud back to IPQualityScore, feeding the shared ledger.

**Step 2 — Processing an email address.** Rather than only checking the email's format, IPQualityScore performs a **mailbox handshake**. Email is delivered between servers using a set of rules called the Simple Mail Transfer Protocol. Under those rules, a sending server first announces who the message is for, and the receiving server says either "yes, that mailbox exists, go ahead" or "no such user." IPQualityScore connects to the recipient's mail server, goes through the opening steps of this conversation up to the point where the server confirms or denies the mailbox, and then disconnects *before* sending any actual message. The result is a confident answer to "does this inbox actually exist?" without the user ever seeing anything. The vendor's own wording is that it "determines if the email address exists with the mail service provider" by "analyzing the SMTP server corresponding to the MX records" using "proprietary techniques gained from over 10 years."

It also looks up the domain's **mail exchanger records** — entries in the Domain Name System (the internet's phone book, which converts names such as `example.com` into server addresses) that say which servers accept email for a domain. Throwaway email providers often have tell-tale patterns here: many domains pointing at one mail server, very recently created records, or servers known to belong to disposable-email operators. The email lookup returns more than 25 data points in total, including a **"first seen" date** — the first time IPQualityScore observed that address anywhere in its network, which functions as an email-age estimate — and the age of the domain, specifically "to detect new domains created specifically for hosting abusive email addresses."

**Step 3 — Processing an internet address.** Beyond looking the address up in its ledger, IPQualityScore uses **packet-level fingerprinting**. Every connection over the internet is made of small packets of data, and each packet carries header fields (window size, time-to-live, option ordering) that different operating systems set slightly differently. Windows, macOS, Linux, iPhone, and Android each have a recognisable pattern. If the browser claims to be Safari on an iPhone but the packets look like they came from a Linux server, something in between is rewriting the traffic — a proxy or virtual private network, even one that is trying to disguise itself as a home connection.

**Step 4 — Scoring.** All of this is cross-referenced against the real-time blacklist. If the address, or the block of addresses it belongs to, was seen in a spam campaign or a credential-stuffing attack (trying stolen username/password pairs at scale) in the last day, the fraud score jumps immediately. The output is a 0–100 score plus dozens of individual flags (is a proxy, is a virtual private network, is a data centre, recent abuse, and so on). The vendor claims "over 99% accuracy" from "scoring hundreds of millions of user events per day."

**Pricing (published).** Free: 1,000 lookups per month (capped at 35 per day) and 10 custom rules. Startup: from $99 per month for 5,000 lookups. Small-business Basic: from $499 for 10,000 lookups and transaction scoring. Small-business Plus: from $999 for 75,000 lookups, which is the first tier to include **residential-proxy detection**. Enterprise (quote): the only tier with **device fingerprinting**, the mobile software development kit, and the fake-account product ("Abuse Shield"). This gating matters: the features that address trial abuse directly are locked behind the enterprise tier, so a small software company using IPQualityScore gets network and email signals only.

### What it is good at

- Network signals at a depth nobody can reproduce from a downloaded database: freshness measured in hours, not months.
- Email deliverability checks that go beyond lists.
- Very cheap and fast to integrate at the low tiers: it is a lookup service, not a platform. TrialGuard's own data-sources document (`09-data-sources.md`) already evaluates it as a possible supplier.

### Where it is weak for trial abuse specifically

- It knows about *infrastructure*, not about *your users*. A repeat abuser on their home connection with a real email looks perfectly clean to a reputation database.
- At the prices a small software company would pay, it offers signals, not a trial-abuse decision. The customer still has to build the logic that combines them, and the device layer is not available.

---

## 13.5 Fingerprint — the device identification approach

### What it is

Fingerprint (the company behind the open-source FingerprintJS library and the paid Fingerprint Pro service) does one thing: it tries to recognise the same physical device every time it visits, even when the visitor clears cookies, uses private browsing, or connects through a virtual private network. It returns a stable **visitor identifier** — a long random-looking string that should be the same for the same device across visits.

### How it works, step by step

**Step 1 — Collection.** A small piece of JavaScript (the programming language that runs inside web browsers) is loaded on the customer's signup page. It asks the browser dozens of questions and performs several tests:

- *Canvas fingerprinting.* The script instructs the browser to draw a hidden image — some text in particular fonts, a few shapes, a colour gradient. Different graphics chips, graphics drivers, operating systems, and font rendering engines produce very slightly different pixels. The script reads the finished pixels back and reduces them to a short signature. Two machines with the same hardware and software produce the same signature; a different machine almost always produces a different one.
- *WebGL fingerprinting.* WebGL is the browser's interface for drawing three-dimensional graphics using the graphics chip. The script draws a hidden three-dimensional scene and also asks WebGL to report the graphics chip's vendor and model name, the maximum texture sizes it supports, and the list of extensions it offers. This is even more hardware-specific than canvas.
- *Audio fingerprinting.* Using the browser's AudioContext feature (which lets web pages generate and process sound), the script synthesises a short waveform, runs it through the audio processing pipeline, and measures the exact numbers that come out. It never plays anything audible. Tiny differences in how the sound hardware and its software handle floating-point arithmetic produce a distinctive result.
- *Hardware and environment facts.* Number of processor cores available to the browser, approximate memory, screen resolution and colour depth, time zone, language settings, installed system fonts (detected by measuring how wide text renders in each candidate font), whether touch input is present, battery status where available, and many more.

**Step 2 — Processing.** In the free open-source library, all of these values are combined into a single hash on the user's own machine (a hash is a one-way mathematical scramble that turns any input into a fixed-length code; the same input always gives the same code, and a tiny change in the input gives a completely different code). That hash is the identifier. The problem is that because the hash is all-or-nothing, a browser update that changes even one value produces an entirely new identifier.

In the paid Pro service, the raw values are sent to Fingerprint's servers instead. Fingerprint's documentation describes two layers of identification working together:

- **Deterministic identification.** Where possible, the service stores an identifier in the browser (cookies and local storage under the customer's own domain) and reads it back on the next visit. If that identifier is present, the match is certain and the returned confidence is 1.0. This is exactly the "persistent first-party identifier" listed in Section 13.11 as easy to build.
- **Probabilistic identification.** When the stored identifier is missing — private browsing, cleared storage, Safari's storage limits — the service falls back to the fingerprint. Its documentation says "advanced machine-learning models use these properties to create a unique visitor ID": the incoming values are compared against previously seen browsers and the question asked is "which known browser is this most probably?" rather than "does the hash match exactly?" This tolerates small drift: if twenty-nine of thirty values match a browser seen last week and the one difference is a version number, it is almost certainly the same browser. The company holds a patent on visitor identification using "device graphs and community detection," which is the same graph-clustering idea Castle and Verisoul use.

The confidence score returned with each identifier is defined in the documentation as *one minus the probability of a false positive* — that is, the probability that this browser has **not** been confused with some other existing browser. First-time visitors and deterministic matches get 1.0; probabilistic matches get something lower.

**Step 3 — Scoring.** Fingerprint does not produce a fraud score as such. It returns the visitor identifier, the confidence number, and a set of more than twenty "smart signals" available on all tiers: browser bot detection, artificial-intelligence agent detection, private-browsing detection, virtual private network and proxy detection, internet-address blocklist match, browser tamper detection, developer-tools detection, virtual machine detection, privacy-focused-browser detection, velocity (how many times this visitor has been seen recently), a "high-activity device" flag, a "suspect score" that rolls several of these together, plus mobile-specific ones (emulator, rooted or jailbroken device, cloned application, factory reset). The customer looks up the identifier in their own records: "has this visitor identifier already had a trial?"

**Pricing (published).** Free: 1,000 identifications per month, 30-day data retention. Pro Plus: $99 per month for 20,000 identifications, $4 per additional 1,000, 30-day retention. Enterprise: quote, 90-day retention and a 99.9% availability guarantee. The company says it identifies more than seven billion unique browsers and devices per year and handles more than eighty million events per day. Its marketing claims "99.5% accuracy."

### Cross-browser matching: confirmed not supported

The idea that switching from Chrome to Firefox on the same machine produces the same identifier is a common misreading of Fingerprint's marketing, and it is wrong. Fingerprint's own support documentation states that the product identifies *browsers* (and, for mobile applications, devices), and that it "cannot identify a returning visitor if they use a different browser/device than they used on the previous visit." The reason is technical: canvas, WebGL, and audio results change between browsers because each browser has its own rendering and audio code, and the deterministic layer (cookies, local storage) is per-browser by design. Only a few hardware facts (screen size, processor cores, fonts) survive a browser switch, and they are not distinctive enough on their own. **No fingerprinting product should be expected to link Chrome and Firefox on the same laptop.** This is a real gap that a determined trial abuser can walk through, and the honest answer is to close it with other signal families (network, email, payment details) rather than with a better fingerprint.

### What it is good at

- The single strongest signal against trial cycling by a real human on their own computer *in the same browser*, because the abuser cannot easily change their hardware.
- Very high stability within one browser on one device over time, which is the common case.
- Well-documented, self-serve, and cheap at low volume.

### Where it is weak for trial abuse specifically

- It is a signal, not a decision. The customer must build the "has this device had a trial?" logic and the rest of the scoring themselves.
- It cannot link browsers on the same device (see above).
- Browsers are actively fighting fingerprinting. Safari, Firefox with resistance settings, and Brave deliberately randomise or coarsen canvas, audio, and hardware values. The documentation itself lists private browsing, cleared storage, and Safari's tracking prevention as things that prevent deterministic identification.
- Shared devices (a family laptop, a school computer lab) produce false matches: two genuinely different people, one device.

---

## 13.6 Castle — the behaviour and linkage approach

### What it is

Castle is an account-security platform that combines device fingerprinting, network intelligence, and behavioural analysis, and lets the customer write real-time **policies** on top. It is often described as a "behavioural biometrics" product; Castle's own current product pages are more modest, describing the behavioural layer as analysing "mouse and keyboard interactions" to "distinguish genuine human activity from scripted bot actions" — that is, human-versus-bot classification rather than recognising one human from another by their typing style. The description below reflects what Castle actually publishes.

### How it works, step by step

**Step 1 — Collection.** Castle's software development kit (a bundle of code the customer adds to their website or app so that it can talk to Castle) collects three kinds of data on every tracked event — Castle emphasises that it can score "every single user activity down to individual button clicks," not just the signup:

- *Device signals.* A device fingerprint (Castle claims "99.5% accuracy" and an "ultra-low 0.001% collision rate" — a collision is two different devices producing the same identifier), plus storage capacity, memory, battery state, emulator detection (an emulator is software pretending to be a phone), and whether the device is rooted (has had its security restrictions removed). Castle describes the fingerprint as "cookie-independent" and mentions a "stealth mode" designed to keep working when privacy plugins are installed.
- *Network signals.* Geolocation of the internet address, proxy / Tor / data-centre detection, mobile carrier identification, time zone consistency, and virtual private network exposure.
- *Behavioural signals.* Mouse movement and keyboard interaction patterns, used to detect automation: perfectly straight pointer paths, zero-hesitation form filling, and the technical tells of a **headless browser** — a real browser engine such as Chrome running without a visible window, driven by a script (tools like Puppeteer, Playwright, and Selenium do this). Castle explicitly names detection of "headless signatures and privacy plugins."

**Step 2 — Processing.** Two things happen.

First, the behavioural and device data is classified: human or automated, tampered or clean, consistent or contradictory (a browser claiming one time zone while the network says another).

Second, every event is linked to the user account it belongs to. Castle's dashboard shows, for each user, how many devices and how many internet addresses have been associated with them (for example "5 devices, 12 addresses"), and conversely which accounts share a device. This is an **identity graph** in effect — a connected map of devices, addresses, and accounts — although Castle does not use that phrase prominently; Castle describes the feature as "multi-accounting restrictions."

**Step 3 — Scoring and policies.** Castle produces a machine-learning-based risk score (it describes this as "self-learning AI") and, more importantly for the customer, evaluates **policies**: named rules with an action of Allow, Challenge, or Deny. Published examples include a "Geographic Anomaly" policy, a "Bot Detection Policy," and a "Device Verification" policy. A trial-abuse customer would write something like "Deny signup if this device is already linked to two or more accounts." Castle also offers a lighter "Filter" mode that runs at the network edge (a third-party listing describes a Cloudflare integration; treat that as unverified) before the request reaches the customer's servers.

**Pricing (published).** Free: $5 of usage credit per month, equal to 1,000 risk requests or 5,000 internet-address lookups, 3-day data retention, 1 request per second, not intended for production. Pro: $200 per month for $200 of credit, equal to 40,000 risk requests, then pay-as-you-go at $0.005 per risk request and $0.001 per address lookup, 7-day retention. Enterprise: from $4,000 per month, up to 18 months' retention. Third-party procurement data puts a typical enterprise contract in the range of tens of thousands to a few hundred thousand dollars per year.

### What it is good at

- Catching automation. Scripted account farms are hard to hide from good behavioural analysis.
- Linkage plus policies. The device-to-account view and the Allow / Challenge / Deny rule engine are the most direct way for a customer to express "this thing is connected to things we already know are bad, so do X."
- Scoring the whole account lifetime, not just the signup moment.

### Where it is weak for trial abuse specifically

- The behavioural side is aimed at bots. A human who cycles trials by hand behaves like a human.
- Data retention is short on the affordable tiers: 7 days on Pro. A trial abuser who comes back after a 14-day trial expires is, by then, invisible to the linkage unless the customer stores identifiers themselves.
- It is positioned and priced for account security broadly (login protection, account takeover), not for the narrow trial-abuse case. The customer has to design the trial-abuse policies.

---

## 13.7 Sift — the pooled machine learning approach

### What it is

Sift (its relevant product line is called Account Defense, historically also marketed as Signup Defense) is an enterprise fraud platform whose distinguishing idea is the **network effect**: because thousands of large companies send their events to Sift, its models learn from far more fraud than any single customer could ever see.

### How it works, step by step

**Step 1 — Collection.** Sift's software development kits sit inside its customers' applications and send a stream of events — signups, logins, orders, content posts — each with device hashes, network details, behavioural data, and email attributes. Sift's published figures: more than **one trillion events per year**, from **more than 34,000 sites and apps** belonging to **700+ brands**, covering about **2.1 billion** distinct users, feeding **16,000+ signals**. The company says it holds 43 patents and "more than a decade" of training data.

**Step 2 — Processing.** Sift uses an **ensemble** of machine learning models — an ensemble is several different models whose outputs are combined, on the principle that a committee of specialists outperforms any single expert. Sift describes two layers:

- *Global models* trained across the entire customer network, which learn general fraud patterns.
- *Company-specific models* tuned to each individual customer's own data and labels.

Within those, the models are of two kinds:

- *Supervised models.* Trained on examples that have been labelled "fraud" or "legitimate." The label comes from customers reporting outcomes: this account was later banned, this card was charged back, this trial was confirmed as a repeat. Supervised models learn which combinations of features predicted those outcomes.
- *Unsupervised models.* Trained without labels, looking for anything unusual — a sudden cluster of signups that share an odd combination of characteristics nobody has seen before. This is how brand-new attack patterns are caught before anyone has labelled them.

The key point is the global layer. In Sift's words, when "fraudsters launch an attack on one Sift customer, that data is automatically fed into our machine learning models and blocked from impacting other customers in the network." If an abuser registers for a trial on a streaming service that uses Sift and is later flagged as abusive, the model's view of that device signature, that block of internet addresses, and that style of email address is updated everywhere. When the same abuser turns up an hour later at a different Sift customer, the model already recognises the pattern.

**Step 3 — Scoring.** The result is a 0–100 Sift Score expressing the probability of abuse, together with the top reasons. Because it is learned rather than rule-based, the system can identify new virtual private network ranges or new disposable email providers on its own, from their behaviour, before any list includes them. Customers write **workflows** on top: at score thresholds, automatically block, review, or require verification. The relevant product module is "Account Defense," which covers account takeover and fake account creation; payment fraud is a separate module.

**Pricing.** Not published. Quote-based, priced per module and per volume of events scored, with per-event rates falling at higher volumes. Everything about the sales motion — modules, quotes, volume tiers — signals an enterprise buyer.

### What it is good at

- Sheer coverage. Sift sees attackers at their first target, not their tenth.
- Adaptation. Rules go stale; learned models retrain.

### Where it is weak for trial abuse specifically

- Cost and sales motion. Sift is sold to enterprises through long sales cycles at prices that a small software company with a free trial cannot justify for one narrow problem.
- Opacity. A learned score is harder to argue with than a rule. "Sift said 84" is an uncomfortable reason to refuse a customer.
- It needs *your* labelled outcomes to tune well for *your* trial. A customer who never reports back which flagged signups really were abusers gets a generic model.

---

## 13.8 The niche players — Trueguard, ShieldLabs, Rupt, Verisoul

These four did not exist, or were not visible, when the feasibility analysis was written. They matter more than the five platforms above because they occupy the exact square on the map that TrialGuard was designed to occupy: narrow, self-serve, developer-first, priced for small software companies, and explicitly about one person creating many accounts. None of them uses a technique that is out of reach; what they have is a head start, a polished integration, and — in some cases — a growing device database.

A caution on sources: the most convenient comparison of these tools is a blog post published by ShieldLabs, which naturally lists itself first. The facts below were checked against each vendor's own site where possible.

### 13.8.1 Trueguard

**What it is.** A self-serve fraud tool whose headline page is titled "free-tier abusers." Its target customer, in its own words, is software platforms "experiencing trial recycling and multi-accounting fraud."

**How it works.** Three signal families, combined by a rules engine into a 0–100 score:

- *Device.* "Builds a durable ID from browser, hardware and JA4/TLS network characteristics" that persists through cookie clearing and private browsing. The JA4 part is notable: it is the encryption-handshake fingerprint described in Section 13.11 — a signature of how the browser negotiates a secure connection — and using it means Trueguard has access to connection-level data at its edge, not only to what JavaScript can see.
- *Network and email.* Residential-proxy, virtual private network, Tor, and data-centre detection; address velocity and reputation; disposable and alias email domains "from a continuously updated registry."
- *Linkage.* Links accounts that share a device identifier, a JA4 fingerprint, or a proxy path, even across different emails and payment details.

**Integration.** "Install the JavaScript snippet to collect a verification ID on your signup page, then call one REST endpoint from your backend." The response carries the score, the matched signals, and a rule action: block, challenge, flag, or allow.

**Pricing (published).** Free: 1,000 verification events per month, no card required, all features. Standard: $49.99 per month for 10,000 events, then $5 per additional 1,000. Enterprise: quote. Every tier has the full feature set.

**Why it matters to TrialGuard.** Snippet plus one call, score plus reasons plus action, free tier then about fifty dollars for ten thousand events — this is TrialGuard's quickstart, its pricing hypothesis in `11-pricing.md` (Starter at about $49 for 10,000 evaluations), and its Allow / Verify / Restrict output, already shipped by someone else. The name is also one letter-cluster away from "TrialGuard"; see `12-naming.md`.

### 13.8.2 ShieldLabs

**What it is.** A device-identification and risk-scoring service that packages its output as four named **high-risk events**: multi-accounting, account sharing, impossible travel (a login from London ten minutes after one from Tokyo), and account takeover.

**How it works.** A persistent identifier that the vendor claims has "99.9% identification accuracy" and "survives cleared cookies, a new email, and a rotated IP," plus network analysis (geolocation, virtual private network / proxy / Tor / data-centre detection, reputation), deception detection (geolocation spoofing, operating-system tampering, private browsing), and detection of **anti-detect browsers** — specialised browsers sold to fraudsters that let them present a different fake fingerprint for every account. Risk signals, a risk score, the named events, a programming interface, and webhooks (a webhook is a call the service makes *to* the customer's server when something happens) are in every plan.

**Pricing (published).** Free: 5,000 identifications, one-time, hard cap. Starter: $79 per month for 25,000 identifications, then about $0.0032 each. Growth: $319 for 150,000. Scale: $799 for 500,000 with a 99.9% availability guarantee. Billing is per check, not per user.

**Why it matters to TrialGuard.** Cheapest per-check pricing of the group and the "named event" packaging is a good idea: "multi-accounting detected" is a more actionable output than a bare number.

### 13.8.3 Rupt

**What it is.** A developer-focused tool that began with account *sharing* (many people using one paid account, the problem streaming services have) and added multi-accounting and an explicit **repeat-trials detector**.

**How it works.** Device identification from "100+ technical signals," which Rupt groups by how durable they are. Its marketing shows a linked-account view in which the *resilient* signals — canvas and WebGL, system fonts and screen, processor and hardware profile, mathematical and style-sheet rendering behaviour — all match across two accounts while the *changeable* ones — email, password and card hashes, internet address, cookies — have been rotated. The pitch is that an abuser changes what is easy to change and cannot change what is hard. Rupt also has a "people detection" layer that estimates how many distinct humans sit behind one account, and behavioural signals such as concurrent use and impossible travel. Confirmed matches can trigger built-in step-up challenges (phone verification, identity confirmation). Claims "99% confidence" on linked-account detection.

**Pricing (published).** Free preview up to 500 tracked users per month; Premium at $299 per month with per-user overage.

**Why it matters to TrialGuard.** Rupt's "resilient versus changeable" presentation is the clearest explanation of *why* device signals catch trial cyclers, and is worth borrowing for the dashboard's reason display. Its centre of gravity is still account sharing, and per-tracked-user pricing suits subscription products more than high-volume trial funnels.

### 13.8.4 Verisoul

**What it is.** A fake-account prevention platform with an unusually explicit, documented **account-linking** model and optional identity-verification step-ups.

**How it works.** Verisoul's documentation lists seven match types between any two accounts, each with a different strength:

- *Browser match* — the stored browser identifier is identical. Verisoul calls this "the only deterministic match type with zero false positives"; it always scores 1.
- *Device match* — hardware and software fingerprint similarity; probabilistic.
- *Network match* — internet-address analysis and packet inspection; probabilistic, varying confidence.
- *Email match* — normalised similarity of the address string (catching `alice+1`, `a.lice`, and near-duplicates).
- *Phone match* — exact match on the internationally formatted number; strong.
- *Username match* and *name match* — exact after normalisation; name alone is only moderate and needs corroboration.

Each pair of accounts gets a 0–1 score based on the match type's strength, the number of matching sessions, how globally unique the fingerprint is (a common fingerprint shared by a million identical laptops is weak evidence; a rare one is strong), and how close in time the sessions were. The per-pair scores are aggregated into a single **multiple-accounts probability**, and the customer sets a threshold. Notably, Verisoul deliberately does *not* expose raw fingerprints to customers because "raw fingerprints are easily changed by fraudsters who modify device attributes" — it wants customers to consume the linkage result, not the ingredients. Beyond linking, it offers bot detection, proxy and virtual private network detection, email and phone intelligence, and paid step-ups: face match ($0.11–$0.25 per check), identity document check ($0.13–$0.25), phone intelligence ($0.015–$0.03).

**Pricing (published).** Starter: $99 per month for 1,000 monthly active users, 1 request per second. Professional: $199 for 15,000. Business: $399 for 50,000. Enterprise: quote. Exceeding the user cap moves the customer up a tier the following month.

**Why it matters to TrialGuard.** Verisoul's documented match-type hierarchy is essentially a published version of TrialGuard's linkage gate in `07-risk-engine-rules.md` — deterministic browser identifier strongest, then device, then network, then normalised email. It also targets gaming and rewards platforms first, not software trials, and its per-monthly-active-user pricing penalises high-volume free funnels.

---

## 13.9 Side-by-side comparison

| | SEON | IPQualityScore | Fingerprint | Castle | Sift | Trueguard | ShieldLabs | Rupt | Verisoul |
|---|---|---|---|---|---|---|---|---|---|
| **Primary bet** | Identity (digital footprint) | Network (reputation ledger) | Device (browser identifier) | Device + behaviour + policies | Pooled machine learning | Device + email + network, rules | Device + named events | Device, resilient-signal linkage | Account-linking graph + step-ups |
| **Identity signals** | Very strong | Strong (mailbox handshake, first-seen) | None | Weak | Strong | Standard (disposable/alias registry) | Weak | Weak | Standard (email, phone) |
| **Network signals** | Standard | Very strong | Standard | Standard | Strong | Strong (incl. residential proxy, handshake fingerprint) | Strong | Standard | Standard |
| **Device signals** | Standard | Enterprise-only | Very strong | Very strong | Strong | Strong | Strong | Strong | Strong |
| **Behaviour signals** | Weak | None | Bot / agent detection | Human-vs-bot | Strong | Bot detection | Impossible travel, sharing | Concurrency, people count | Bot detection |
| **Cross-customer knowledge** | Consortium flag | Very strong | Strong (device database) | Some | Very strong | Unknown | Unknown | Unknown | Unknown |
| **Output** | Score + rules + reasons | Score + flags | Identifier + confidence + signals | Score + Allow/Challenge/Deny policies | Score + workflows | Score + signals + block/challenge/flag/allow | Score + named high-risk events | Linked accounts + challenges | Linked accounts + probability |
| **Explainability** | High | High | Not applicable | Medium | Low | High | High | High | High |
| **Entry price** | $699/mo (2,500 checks) | Free; $99/mo (5,000) | Free; $99/mo (20,000) | Free; $200/mo (40,000) | Quote only | Free; $49.99/mo (10,000) | Free; $79/mo (25,000) | Free; $299/mo | $99/mo (1,000 users) |
| **Approx. cost per check at entry tier** | ~$0.28 | ~$0.02 | ~$0.005 | ~$0.005 | — | ~$0.005 | ~$0.003 | per user | per user |
| **Built for trial abuse?** | One use case among many | No — signals; fake-account product is enterprise-only | No — one signal | One use case; customer writes the policy | One use case among many | **Yes — headline use case** | Yes — one of four named events | Yes — added to account sharing | Yes — one of several |

The square that the feasibility analysis called empty — narrow, cheap, self-serve, explainable, specifically about repeat trials — is **no longer empty**. Trueguard sits in it almost exactly, ShieldLabs sits next to it, and Rupt and Verisoul overlap from adjacent problems. Section 13.13 discusses what this means.

---

## 13.10 The build-it-yourself alternative

Because it is the most common thing customers actually do, it deserves the same step-by-step treatment.

**Device.** The engineer adds the free, open-source FingerprintJS library to the signup page. It gathers browser characteristics and hashes them *on the user's machine* into one identifier. There is no server-side matching, so the identifier is exact-match only: a browser update, a new monitor, or a changed zoom level can produce a different hash, and there is no "probably the same device" fallback.

**Network.** The engineer downloads MaxMind's GeoLite2 database, a free file in a compact binary format that maps every internet address to a country, region, and — in the relevant variant — to the organisation that owns the address block. The file is a highly compressed tree structure, so a lookup takes microseconds with no network call. The server converts the visitor's address to a number, walks the tree, and reads out "this belongs to Comcast (a home internet provider)" or "this belongs to Amazon Web Services (a data centre)." The file is refreshed on a schedule of weeks, so it is always somewhat out of date.

**Email.** The engineer downloads one of several community-maintained lists of throwaway email domains (there are lists on GitHub with tens of thousands of entries). The signup email is checked against the list. A pattern-matching rule also catches **sub-addressing** — the trick where `alice+trial7@gmail.com` is delivered to `alice@gmail.com`, meaning one real inbox can generate unlimited "different" addresses. Some go further and strip the dots that Gmail ignores (`a.l.i.c.e@gmail.com` is the same inbox as `alice@gmail.com`).

**Rules and scoring.** The backend acts as a **deterministic state machine** — a fancy name for "a fixed set of if/then rules that always produce the same output for the same input, with no learning involved." The engineer writes something like:

```
IF email domain is on the throwaway list            → add 40 points
IF email uses sub-addressing                        → add 15 points
IF internet address belongs to a data centre        → add 25 points
IF device hash seen in our database in last 30 days → add 50 points
IF total ≥ 70                                       → block, ELSE allow
```

**What this gets right.** It catches the lazy majority of abusers — throwaway email, same browser, no effort to hide — for essentially zero money.

**What it gets wrong.** Exact-match fingerprints go stale; the geolocation file is weeks old; the throwaway list misses every new provider; the weights are guesses that nobody ever revisits; there is no dashboard, no explanation for support staff, no feedback loop, and no one owns it after the engineer moves teams. This is precisely the gap TrialGuard's positioning ("integrate in an hour, shadow mode, see exactly why") is meant to fill.

---

## 13.11 The technology catalogue and how hard each piece is to build

This section lists every technique that appears above, explains how it works in a little more depth where needed, and rates how realistic it is for a small team (two or three engineers, no proprietary data) to build. The rating scale:

| Rating | Meaning |
|---|---|
| **Easy** | Days of work with open-source parts. No special data. |
| **Moderate** | Weeks of work. Some operational care or ongoing maintenance. Achievable. |
| **Hard** | Months of work, and the result will be meaningfully worse than the vendor's version without data or scale that a small team does not have. |
| **Out of reach** | Cannot be replicated at all without years of accumulated data, thousands of customers, or control of infrastructure a small team does not own. Buy it or do without. |

### 13.11.1 Identity techniques

| Technique | How it works | Difficulty | Why |
|---|---|---|---|
| **Throwaway-domain lists** | Match the email domain against a maintained list of disposable providers. | Easy | Free lists exist. The work is in refreshing them and merging several sources, which is a scheduled job. |
| **Sub-addressing and dot normalisation** | Strip `+anything` and, for Gmail, dots, to find the true inbox. | Easy | A few lines of pattern matching. |
| **Free-webmail detection** | Recognise Gmail, Outlook, Yahoo, and so on, versus a company domain. | Easy | A short hand-maintained list. Useful for business-to-business products where a personal email is itself a weak signal. |
| **Domain age lookup** | Query the domain's registration record (via the Registration Data Access Protocol, the modern replacement for the old "whois" lookup) to see when it was created. Throwaway domains are typically very new. | Easy to Moderate | Public, but rate-limited and inconsistent across registries; needs caching and graceful failure. Already covered in `09-data-sources.md`. |
| **Mail exchanger record check** | Look up which servers accept mail for the domain. No records at all means the address cannot receive mail; records pointing at known disposable-mail servers are a strong signal. | Easy | A single Domain Name System query. |
| **Mailbox handshake (does the inbox exist?)** | Open a connection to the recipient's mail server, begin the delivery conversation, read whether the server accepts the recipient, disconnect before sending. | Moderate to Hard | Technically simple; operationally painful. The biggest providers (Gmail, Microsoft) deliberately accept every recipient at this stage to defeat exactly this probe, so the check tells you nothing for most consumer addresses. Many servers use **greylisting** (temporarily rejecting unknown senders) so you get "try later" instead of an answer. Worst of all, doing thousands of these probes from your own servers makes *your* servers look like a spammer, and your addresses end up on blocklists. Vendors solve this with large pools of clean addresses and years of reputation management. |
| **Digital footprint (account-existence probing)** | Use other websites' password-reset and signup flows to learn whether an email or phone is registered there. | Hard, and legally uncomfortable | Each target site is a separate hand-built connector that breaks whenever the site changes. Target sites regard this as abuse of their systems, rate-limit and block probers, and it usually violates their terms of service. Doing it for fifty sites and keeping them all working is a full-time job for a team. There are also privacy-law questions about collecting information on where a person holds accounts. This is SEON's moat and is not something to attempt in an early-stage product. |

### 13.11.2 Network techniques

| Technique | How it works | Difficulty | Why |
|---|---|---|---|
| **Geolocation and organisation lookup from a downloaded database** | Local lookup of address → country, city, owning organisation. | Easy | MaxMind and others publish free and paid databases. The paid ones are more accurate and more frequently updated. |
| **Data-centre detection** | Classify the owning organisation as a hosting company rather than a residential or mobile provider. | Easy to Moderate | Lists of hosting providers' address ranges are public and change slowly. Edge cases (a company office hosted in a cloud, a residential provider that also sells servers) need a human to curate. |
| **Virtual private network and proxy lists** | Maintain the address ranges of commercial virtual private network providers and open proxies. | Moderate | Free lists exist but lag reality by weeks. Commercial providers rotate addresses constantly. Good coverage needs someone actively crawling and verifying. Realistic approach: buy from a vendor and treat it as one signal. |
| **Tor exit node list** | The Tor project publishes its exit nodes. | Easy | Download the list on a schedule. |
| **Honeypots** | Operate decoy signup forms and record who fills them in. | Moderate to build, Hard to make useful | Building a few decoys is a weekend project. Having *enough* of them, spread widely enough that account farms actually hit them in volume, is a scale game. A handful of honeypots produce a trickle of data that is mostly noise. |
| **Real-time reputation ledger** | Aggregate abuse reports and honeypot hits across many sources, updated hourly. | Out of reach | The value is entirely in breadth and freshness. Without thousands of customers reporting outcomes and a wide honeypot net, the ledger is empty. Buy it (IPQualityScore, IPinfo, and similar) as `09-data-sources.md` proposes. |
| **Packet-level fingerprinting (operating-system fingerprinting from network headers)** | Read low-level fields in the connection's packets to infer the real operating system, and compare with what the browser claims. | Hard | Requires access to raw packets at the network edge. Most small services sit behind a load balancer, a content-delivery network, or a cloud proxy that terminates the connection before it reaches your code — you never see the original packets. Doing this properly means running your own network edge, which is a large operational commitment. A partial substitute exists at the encryption-handshake layer (the fingerprint of how the browser negotiates a secure connection, known by names such as JA3 and JA4), which some edge providers expose as a header; that is worth using if available but is still not the same. |
| **Residential-proxy detection** | Spot traffic routed through real home connections rented out by proxy networks, which look residential to every list. | Out of reach for a small team | This is the current frontier of the arms race. It relies on massive traffic analysis, timing analysis, and shared intelligence. Nobody small does this well. |

### 13.11.3 Device techniques

| Technique | How it works | Difficulty | Why |
|---|---|---|---|
| **Basic browser fingerprint (client-side hash)** | Collect browser and hardware facts, hash them into one identifier on the client. | Easy | Open-source FingerprintJS does it in one script tag. |
| **Canvas, WebGL, and audio fingerprints** | Render hidden graphics and sound; hash the output. | Easy to collect | These are all in the open-source library. Collecting them is trivial. |
| **Persistent first-party identifier** | Store a random identifier in a cookie and local storage under the customer's own domain; read it back on return. | Easy | A dozen lines. Vastly underrated: it survives everything except deliberate clearing, and most casual abusers never clear it. The feasibility analysis already calls for this. |
| **Server-side fuzzy device matching** | Send raw fingerprint components to the server and match "probably the same device" against stored devices, tolerating drift from updates. | Hard | The idea is simple; the execution needs (a) a large corpus of real devices observed over time to learn which components drift and which are stable, (b) careful engineering to keep matching fast across millions of stored devices, and (c) constant retuning as browsers change. A small team can build a *simplified* version — weight each component, count matches, set a threshold — and get meaningful improvement over exact hashing. It will not match Fingerprint Pro's accuracy claims. |
| **Cross-browser device linking** | Recognise the same machine across Chrome and Firefox. | Hard, and partial even for vendors | Only hardware-level facts survive a browser switch, and browsers are shrinking what they expose. Do not build a product promise around this. |
| **Fingerprint stability against anti-fingerprinting browsers** | Keep identifying devices when Safari, Firefox, and Brave randomise or coarsen values. | Hard | This is an arms race the browser makers are winning on purpose. The realistic approach is to detect *that* randomisation is happening (itself a weak signal) and to lean on other families of signals. |
| **Tamper and automation detection** | Detect headless browsers, automation flags, spoofed browser identities, and developer-tool manipulation. | Moderate | Many known tells are documented in open-source projects. New evasion techniques appear monthly, so this needs ongoing attention, but a solid baseline is achievable. |

### 13.11.4 Behaviour techniques

| Technique | How it works | Difficulty | Why |
|---|---|---|---|
| **Paste and speed detection** | Note whether fields were pasted or typed and how long the form took. | Easy | A few event listeners in the client script. |
| **Simple bot heuristics** | Ruler-straight mouse paths, zero-hesitation form completion, missing mouse movement entirely. | Moderate | Easy to collect, moderately fiddly to interpret without false positives (people using autofill and password managers legitimately paste and fill instantly). |
| **Full behavioural biometrics with per-application baselines** | Model typing rhythm and pointer dynamics; compare each session to the statistical norm for that application. | Hard | Needs thousands of sessions per customer to establish a baseline, statistical modelling expertise, and careful handling of accessibility tools that legitimately produce unusual behaviour. For trial abuse specifically it is also the least valuable family, because human trial cyclers behave like humans. |

### 13.11.5 Linkage, learning, and shared knowledge

| Technique | How it works | Difficulty | Why |
|---|---|---|---|
| **Weighted rules engine** | Each signal adds points; categories are capped; a threshold decides. | Easy | Already specified in `07-risk-engine-rules.md`. This is the right starting point for an explainable product. |
| **Per-customer linkage (same device, address, or email seen before at this customer)** | Store hashed identifiers per tenant; on each signup, look up prior matches. | Easy to Moderate | Database tables with indexed hash columns. The care is in privacy (hash, do not store raw values) and in tenant isolation. |
| **Identity graph** | Store devices, addresses, emails, and accounts as nodes with edges; query for clusters and multi-hop connections. | Moderate | A relational database with a couple of join tables gets a long way for one customer's data. A true graph database and real-time cluster detection is more work but not exotic. The value grows with data volume. |
| **Decision-tree or explainable machine learning** | Learn weights from labelled outcomes while keeping every decision inspectable. | Moderate, once labels exist | The modelling is standard. The blocker is **labelled data**: you need customers to tell you which flagged signups really were repeat abusers and which were innocent. Until the feedback loop has run for months, there is nothing to learn from. This is why the roadmap starts with hand-set rules and a feedback endpoint. |
| **Supervised and unsupervised ensembles** | Multiple learned models, some trained on labels and some on anomalies, combined. | Hard | Needs large labelled data, machine-learning engineering, model monitoring, and retraining infrastructure. Premature before the product has customers. |
| **Cross-customer network effect** | Knowledge from one customer's confirmed abuser improves every other customer's scores. | Out of reach at the start; possible later | Technically it is just a shared table of hashed identifiers with abuse labels. The difficulty is not code — it is that the table is empty until you have many customers, and that sharing data across customers raises legal questions (each customer's data is processed on their behalf; pooling it needs explicit contractual and privacy-law footing). Something to design *for* from day one (hash formats that are compatible across tenants) and switch on later with consent. This is Sift's entire business, built over more than a decade. |
| **Global device database** | Recognise a device seen at *any* customer, not just this one. | Out of reach | Same as above, and in addition it requires the fuzzy matching described earlier at global scale. Fingerprint's moat. |

---

## 13.12 Summary: what is easy, what is hard, what to buy

Compressing the catalogue:

**Easy and should be built in-house** — the rules engine, throwaway-domain and sub-addressing checks, mail exchanger and domain-age lookups, downloadable geolocation and data-centre classification, Tor list, a first-party persistent identifier, a basic client-side fingerprint, paste and timing signals, per-customer linkage tables, the feedback loop that will eventually produce labelled data.

**Moderate and worth building carefully** — automation and tamper detection, a simplified server-side fuzzy device match (weighted component comparison instead of exact hashing), a per-customer identity graph, a curated virtual private network list layered over a purchased one, honeypots as a small side project.

**Hard — build a simplified version or skip** — the mailbox handshake (skip; the big providers defeat it and it endangers your own mail reputation), full behavioural biometrics (skip for trial abuse), cross-browser device linking (do not promise it), learned scoring (defer until labels exist).

**Out of reach — buy or do without** — real-time network reputation (buy from a vendor; already planned), digital footprint probing (do without; legally and operationally fraught), packet-level fingerprinting (do without unless the edge provider exposes a handshake fingerprint header), residential-proxy detection (do without), cross-customer network effects and a global device database (design for it, switch on later).

The pattern is consistent: **the code is rarely the hard part. The moats are data (accumulated over years), scale (thousands of customers), and infrastructure position (owning the network edge).** A small team competes by being narrower, cheaper, faster to integrate, and more transparent — and by buying the two or three signals whose moats are real rather than trying to rebuild them.

One observation from the niche players sharpens this: **none of the four uses anything from the "hard" or "out of reach" rows.** Trueguard, ShieldLabs, Rupt, and Verisoul are all built from the easy and moderate rows — a durable browser identifier, a fingerprint with weighted matching, purchased or curated network lists, an email registry, a rules engine, and per-customer linkage — plus good packaging. The one partial exception is Trueguard's use of the encryption-handshake fingerprint, which needs control of the network edge. The technology bar for entering this market is low; the bar is product quality, integration speed, and trust.

---

## 13.13 What this means for TrialGuard

The research changes the competitive picture described in `05-feasibility.md`, which listed only general fraud platforms, signal providers, adjacent tools, and build-it-yourself. Four specific consequences:

**1. The positioning is no longer unique, so it must be sharper.** "The only risk score built specifically for free-trial abuse" is not true; Trueguard says nearly the same sentence. What none of the niche players emphasise, and what TrialGuard's existing documents already commit to, is: **shadow mode first**, a **fail-open** default, **full reasons on every score**, a **customer feedback loop that recalibrates weights**, and a **linkage gate that refuses to score high on one signal alone** (`07-risk-engine-rules.md`). The honest framing — "we reduce false positives and tell you exactly why; we do not promise detection" — is a differentiator in a market where every competitor advertises a 99-point-something accuracy figure. Lean into it.

**2. The pricing hypothesis is confirmed and simultaneously under pressure.** `11-pricing.md` proposes roughly $49 for 10,000 evaluations. Trueguard charges $49.99 for 10,000; ShieldLabs charges $79 for 25,000; Fingerprint and Castle land at about half a cent per check. The market has settled at **$0.003–$0.005 per check** for this tier. TrialGuard's price point is right, but there is no room to be more expensive, and the free tier (1,000 evaluations) matches Trueguard's exactly. Consider whether the Growth tier should undercut ShieldLabs on volume or differentiate on retention and feedback tooling instead.

**3. The name needs a check.** "TrialGuard" and "Trueguard" are one syllable apart and in the same product category. `12-naming.md` should record this and a trademark search should happen before anything is published under the name.

**4. Some competitor design decisions are worth adopting.**

- *Named events, not just a number* (ShieldLabs): output "repeat trial — same device" alongside the score; it is what the customer's support team actually needs to say to a user.
- *Resilient versus changeable signals* (Rupt): when displaying why two signups were linked, group the evidence by how hard it is to fake. It teaches the customer why the link is trustworthy.
- *A documented match-type hierarchy* (Verisoul): publish which linkage types are deterministic and which are probabilistic, and never let a probabilistic-only match reach the Restrict threshold. TrialGuard's linkage gate already does this internally; documenting it publicly builds trust.
- *Keep raw fingerprints private* (Verisoul): expose the linkage conclusion and the confidence, not the fingerprint components, so customers do not build brittle logic on ingredients that browsers will change.
- *Retention as a feature* (contrast with Castle's 7-day Pro retention): trial abuse is a slow crime — the abuser returns after the trial expires, typically 14 to 30 days later. Retention that outlasts the customer's trial length is a genuine, cheap advantage over Castle's affordable tier.

**5. Cross-browser linkage is a shared gap, not a TrialGuard weakness.** Since Fingerprint itself confirms that browser identifiers do not survive a browser switch, no competitor can catch the abuser who alternates Chrome and Firefox on one laptop by device alone. The signals that *do* survive a browser switch are network (same home address, same handshake fingerprint if available), email normalisation, and payment details when a card is collected. The rule catalogue should make sure those signals can carry a Verify outcome on their own when they co-occur.

---

## 13.14 Sources

All checked on 20 September 2026. Vendor pages are primary sources for their own claims and prices; third-party pages are marked.

**SEON**
- Digital footprint documentation (platform count, returned fields): https://docs.seon.io/getting-started/digital-footprint
- Pricing: https://seon.io/pricing/
- Digital footprint product page: https://seon.io/products/digital-footprint-solution/

**IPQualityScore**
- Plans and pricing (tier gating of device fingerprinting and fake-account detection): https://www.ipqualityscore.com/plans
- Email verification mechanism (mail-server analysis, first-seen date, honeypot data): https://www.ipqualityscore.com/email-verification
- Programming interface documentation: https://www.ipqualityscore.com/documentation/overview

**Fingerprint**
- Pricing and smart-signal availability: https://fingerprint.com/pricing/
- Product page (scale figures): https://fingerprint.com/products/fingerprint-pro/
- Identification accuracy and confidence score definition: https://docs.fingerprint.com/docs/identification-accuracy-and-confidence
- Support article confirming no cross-browser identification: https://support.fingerprint.com/hc/en-us/articles/21083715724685
- Open-source library: https://github.com/fingerprintjs/fingerprintjs/
- Patent, visitor identification using device graphs and community detection (United States Patent 12,395,563): https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12395563

**Castle**
- Device intelligence page (accuracy and collision claims, behavioural and headless detection): https://castle.io/product/devices/
- Pricing: https://castle.io/pricing/
- Third party — procurement contract ranges: https://www.rupt.dev/compare/castle-alternatives/ (competitor-published; treat as indicative)

**Sift**
- Global data network figures and model architecture: https://sift.com/blog/one-trillion-events-power-the-sift-global-data-network/
- Solutions overview: https://sift.com/solutions/
- Third party — pricing structure: https://www.vendr.com/marketplace/sift-science

**Trueguard**
- Free-tier abuse page (signals, integration, output): https://trueguard.io/free-tier-abusers
- Pricing: https://trueguard.io/pricing

**ShieldLabs**
- Pricing and detection description: https://shieldlabs.ai/pricing
- Third party (self-published by ShieldLabs, lists itself first) — comparison of trial-abuse tools: https://shieldlabs.ai/blog/best-free-trial-abuse-prevention-tools

**Rupt**
- Multi-accounting solution page (resilient versus changeable signals): https://www.rupt.dev/solutions/multi-accounting/

**Verisoul**
- Multi-accounting documentation (match types and scoring): https://docs.verisoul.ai/signals-scores/multi-accounting
- Pricing: https://verisoul.ai/pricing

---

## 13.15 Glossary

Terms in the order they matter, in plain language.

- **Signal** — one piece of evidence about a signup (for example, "the email domain is a throwaway provider").
- **Risk score** — a number, usually 0 to 100, summarising how likely a signup is to be abusive.
- **Programming interface** — a defined way for one program to send a request to another and receive a structured answer. Every vendor here is used through one.
- **Software development kit** — a bundle of ready-made code a customer adds to their website or app so it can talk to a vendor's service.
- **Open source intelligence** — gathering facts about someone from publicly reachable sources without privileged access.
- **Digital footprint** — the trail of accounts and profiles an email address or phone number has accumulated across the internet.
- **Feature** (in machine learning) — one measurable fact fed into a model.
- **Machine learning** — software that learns patterns from many examples instead of following rules written by hand.
- **Decision tree** — a model shaped like a flowchart of yes/no questions; easy for humans to read.
- **Whitebox model** — a model whose reasoning can be inspected, as opposed to a "black box" whose internal logic is opaque.
- **Supervised learning** — training on examples that come with the correct answer attached (this signup was fraud, this one was not).
- **Unsupervised learning** — training without answers, looking for anything unusual or for natural groupings.
- **Ensemble** — several models combined, so that their strengths cover each other's weaknesses.
- **Labelled data** — records where the true outcome is known. Needed for supervised learning; produced by customers reporting back.
- **Internet address** — the numeric address every device on the internet uses, formally an Internet Protocol address.
- **Internet service provider** — a company that supplies internet connections to homes and businesses.
- **Data centre / hosting provider** — a company that rents out servers. Traffic from one is suspicious for a consumer signup because people do not browse from rented servers.
- **Virtual private network** — a service that routes your traffic through another computer so websites see that computer's address, not yours.
- **Proxy** — a more general term for any intermediary that forwards your traffic and hides your address.
- **Residential proxy** — a proxy running on a real home connection (often rented from unwitting or paid participants), which looks legitimate to address databases.
- **Tor** — a volunteer network that bounces traffic through several relays to anonymise it; its exit points are publicly listed.
- **Honeypot** — a decoy target that exists only to record whoever attacks it.
- **Blacklist / blocklist** — a list of addresses, domains, or identifiers known to be associated with abuse.
- **Credential stuffing** — trying large numbers of stolen username-and-password pairs against a website's login.
- **Simple Mail Transfer Protocol** — the rules mail servers follow to pass email to one another.
- **Mailbox handshake** — starting a mail-delivery conversation just far enough to learn whether the recipient exists, then disconnecting.
- **Greylisting** — a mail server's habit of temporarily rejecting first-time senders, defeating quick probes.
- **Domain Name System** — the internet's directory that turns names such as `example.com` into server addresses.
- **Mail exchanger record** — the directory entry that says which servers accept email for a domain.
- **Registration Data Access Protocol** — the modern way to look up who registered a domain and when; the successor to "whois."
- **Sub-addressing** — the `+tag` trick (`alice+1@example.com`) that lets one inbox accept unlimited address variants.
- **Packet** — a small chunk of data; all internet traffic is made of them. Packet headers carry technical fields that reveal the sending operating system.
- **Packet-level (operating-system) fingerprinting** — inferring the real operating system from those header fields and comparing with what the browser claims.
- **Load balancer / content-delivery network / edge** — infrastructure that sits between the internet and your servers, accepting connections on your behalf. Convenient, but it hides the original packets from you.
- **Encryption-handshake fingerprint (JA3, JA4)** — a signature of how a browser negotiates a secure connection; a partial substitute for packet fingerprinting that some edge providers expose.
- **Browser fingerprint** — a combination of browser and hardware characteristics that together identify a device.
- **Canvas fingerprinting** — drawing a hidden image and reading back the pixels; different hardware and software render slightly differently.
- **WebGL** — the browser's interface for three-dimensional graphics on the graphics chip; also reveals the chip's identity.
- **Audio fingerprinting** — generating a silent sound and measuring exactly how the device processes it.
- **Hash** — a one-way mathematical scramble producing a fixed-length code; same input always gives the same code, and nothing about the input can be recovered from it. Used both to build identifiers and to store data privately.
- **Visitor identifier** — Fingerprint's stable code for a browser (or, in mobile applications, a device).
- **Deterministic identification** — recognising a returning browser by reading back an identifier that was stored in it earlier; certain when it works, impossible when the storage has been cleared.
- **Probabilistic identification** — recognising a returning browser by comparing its fingerprint to previously seen ones and picking the most likely match; works without stored identifiers but can be wrong.
- **Collision** — two genuinely different devices producing the same identifier. Vendors quote a collision rate as a measure of how often this happens.
- **Fuzzy matching** — deciding two things are "probably the same" despite small differences, instead of requiring an exact match.
- **First-party identifier** — a random code stored in a cookie or local storage under the website's own domain.
- **Local storage** — a small per-website storage area in the browser, similar to cookies but larger and not sent with every request.
- **Anti-fingerprinting** — browser features that deliberately randomise or coarsen values to frustrate fingerprinting.
- **Behavioural biometrics** — measuring physical habits (typing rhythm, mouse motion) to tell humans from scripts and, in principle, one human from another.
- **Keystroke dynamics** — key-hold durations and the gaps between keys.
- **Flight time** — the gap between releasing one key and pressing the next.
- **Headless browser** — a real browser engine running without a visible window, controlled by a script. Puppeteer, Playwright, and Selenium are tools for doing this.
- **Anti-detect browser** — a browser sold to fraudsters that presents a different, fabricated fingerprint for each account so that fingerprinting cannot link them.
- **Emulator** — software that imitates a phone or other device on a computer; a signup from one is suspicious because ordinary users do not browse from emulators.
- **Rooted / jailbroken device** — a phone whose built-in security restrictions have been removed, allowing its identity and behaviour to be altered.
- **Impossible travel** — two events from the same account or device at locations too far apart to have been reached in the time between them.
- **Step-up verification** — an extra check demanded only from risky signups: a phone code, a payment card, a face match, or an identity document.
- **Monthly active users** — the number of distinct users who did something in a month; some vendors price by this rather than by check.
- **Webhook** — a call a service makes *to* the customer's server when something happens, so the customer does not have to keep asking.
- **Identity graph** — a connected map of devices, addresses, emails, and accounts with the links between them, queried for clusters.
- **Baseline** — the statistical picture of "normal" for a given application, against which deviations are measured.
- **Policy / workflow** — a customer-written rule of the form "if the score and conditions look like this, take that action."
- **Rules engine** — software that applies a fixed set of if/then rules to produce a score.
- **Deterministic state machine** — a system whose output is fully determined by its inputs and rules, with no learning or randomness.
- **Network effect** — the property that a service becomes more valuable as more customers use it, because each one adds data that helps the others.
- **Tenant** — one customer's isolated slice of a shared service.
- **Shadow mode** — running the scoring and recording what it *would* have done, without acting on it, so a customer can check accuracy before enforcing.
- **False positive** — flagging a legitimate user as an abuser. For a trial-abuse product this is the most damaging kind of mistake.
- **Moat** — a durable advantage that competitors cannot easily copy; in this field, almost always accumulated data or scale rather than code.
