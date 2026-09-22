# 9. Data Sources — Evaluation & Selection

Covers the external data the risk engine depends on: IP intelligence, disposable-email domains, free-provider lists, domain age, and Tor exit nodes. Addresses risks T-4 (provider dependency) and T-8 (stale lists).

**Status:** research draft. Prices below were checked on 2026-09-14 from public pricing pages and third-party summaries; confirm on the vendor's site before committing.

## 9.1 IP intelligence

### What we need

| Field | Used by | Must-have? |
|-------|---------|------------|
| VPN / proxy / Tor / datacenter classification | `IP_VPN_PROXY`, `IP_TOR`, `IP_DATACENTER` | **Yes** |
| ASN + ASN type (ISP / mobile / hosting / education / business) | `IP_ASN_SHARED`, `IP_DATACENTER` | **Yes** |
| Country | `IP_GEO_TZ_MISMATCH` | Yes |
| Residential-proxy detection | Future rule | Nice-to-have |
| Abuse / reputation score | Not used — we deliberately avoid third-party "risk scores" we can't explain | No |

### Volume assumptions

- Design-partner phase: ~5 tenants × ~5k signups/month = **25k lookups/month**, before caching.
- Cache hit rate: IPs repeat heavily within a tenant (same office, same abuser); expect 30–50% cache hits at 24 h TTL. Budget **15–20k paid lookups/month** early, scaling to ~100k at 20 self-serve customers.

### Candidates

| Provider | Relevant product | Indicative pricing (verify) | Strengths | Concerns |
|----------|------------------|-----------------------------|-----------|----------|
| **IPinfo** | Core + Privacy Detection add-on; "IPinfo Max" for residential proxies | Free tier; paid tiers ~$99–$499/mo; Privacy Detection is an add-on below Business tier | Very fast (<10 ms claimed), clean API, downloadable DB option, good ASN typing, self-serve | Privacy detection not on the cheapest paid tier — real cost is likely the $249+ tier |
| **IPQualityScore (IPQS)** | Proxy & VPN Detection API | Free ~1k lookups/mo; paid from ~$99/mo; one credit per lookup shared across their email/device products | Broad fraud focus; residential-proxy data on higher plans; also has email validation (could consolidate two vendors) | Returns an opaque `fraud_score` we would *not* use — we only want raw classifications. Minimum monthly commitments |
| **MaxMind** | GeoIP2 Anonymous IP (web service or DB) | ~$0.002–$0.004 per query; DB licences flat-fee | Industry standard; downloadable DB removes latency and per-query cost entirely; well-understood | Anonymous IP DB is separate from ASN/ISP DB (two licences); minFraud is a different (pricier) product we don't need |
| **ipapi.is / ip-api / ipdata / others** | Various | Cheap or free tiers | Cost | Less-proven VPN coverage; check ToS for commercial use and rate limits |
| **Open data only** (Tor exit list, cloud provider IP ranges, ASN lists) | — | Free | Zero vendor dependency for the *strongest* signals (Tor, major clouds) | No commercial VPN coverage — that's the gap a vendor fills |

### Recommendation

**Two-layer approach:**

1. **Open data, self-hosted, always on** for the high-confidence, zero-cost signals:
   - Tor exit nodes (published list, refresh hourly)
   - Cloud/hosting IP ranges (AWS, GCP, Azure, Cloudflare, DigitalOcean, Hetzner, OVH, Linode publish ranges)
   - ASN → org mapping from public BGP data (for ASN type heuristics: name contains "University", "Mobile", etc.)
2. **One commercial provider** for VPN/proxy classification and authoritative ASN typing. Start with **IPinfo** (best DX, fastest, self-serve, downloadable DB option) or **MaxMind Anonymous IP DB** (lowest cost at volume, no latency) — choose in a 1-day bake-off:
   - Take 500 IPs: 200 known VPN (from several consumer VPN providers), 100 datacenter, 100 mobile carrier, 100 residential.
   - Measure: VPN recall, false-VPN rate on mobile/residential, ASN type accuracy, p95 latency.
   - Pick the winner; wrap it behind an `IpIntelProvider` interface so it can be swapped.

**Caching:** Redis, key = IP, TTL 24 h, value = classification struct. Negative-cache provider errors for 5 min so an outage doesn't hammer the vendor.

**Degradation:** provider timeout 150 ms; on timeout or error → `ip_class: unknown`, `asn_class: unknown`, network rules don't fire, evaluation continues. Alert if error rate > 5% over 5 min.

## 9.2 Disposable / temporary email domains

### Sources

| Source | Type | Notes |
|--------|------|-------|
| `disposable-email-domains` (GitHub, community) | Open list, ~100k+ domains | Widely used; MIT/CC0; updated frequently; some false positives (legit small providers) |
| `disposable/disposable` (GitHub) | Open, aggregated from many lists | Larger; includes a strict and a non-strict variant |
| Commercial email verification (Kickbox, ZeroBounce, IPQS, Mailcheck.ai) | API | Better curation; cost per lookup; adds a dependency for a signal we can mostly derive ourselves |

### Recommendation

- **Merge the open lists** into one set, refreshed **daily** by a scheduled job that pulls from upstream, diffs, and alerts if the list shrinks by > 5% (an upstream breakage signal).
- Maintain an **internal allow-list** of legitimate providers that open lists wrongly include (audit the top-200 domains by volume across tenants monthly).
- Add **heuristics** for domains not on any list — these catch new disposable services before lists do:
  - MX points to a known disposable-mail MX host (maintain a small list of MX hostnames)
  - Domain age < 90 days **and** no A record for the apex/www **and** catch-all accepts (RCPT TO test — optional, adds latency; do async and cache)
- Do **not** add a commercial email-verification vendor in the MVP. Revisit if disposable-email false positives/negatives show up in feedback data.

## 9.3 Free consumer email providers

Small, slow-moving, hand-maintained list (~100 domains): Gmail/Googlemail, Outlook/Hotmail/Live/MSN, Yahoo (all TLDs), iCloud/me/mac, Proton (`proton.me`, `protonmail.com`, `pm.me`), Fastmail, Zoho (free), GMX, Web.de, Mail.ru, Yandex, QQ, 163, 126, Tutanota, AOL, Hey.

Includes the **normalisation rules** per provider (see rules doc §7.2): which strip `+`, which strip dots, which alias domains map together. This list is checked into the repo as versioned config.

## 9.4 Domain age

| Source | Notes |
|--------|-------|
| **RDAP** (the standard replacement for WHOIS) | Free, JSON, per-TLD servers via IANA bootstrap. Rate-limited by registries; some TLDs slow or unreliable |
| WHOIS | Legacy, text parsing, heavily rate-limited. Avoid |
| Commercial (WhoisXML, DomainTools) | Reliable but paid; overkill for MVP |

**Recommendation:** RDAP, **asynchronous**. Domain age is not on the latency-critical path:

- Skip entirely for domains on the free-provider list and for domains already cached.
- On first sight of a domain: enqueue an RDAP lookup; evaluation proceeds with `domain_age_days: null`.
- Cache result **30 days**. Subsequent signups from that domain get `EMAIL_DOMAIN_NEW` if applicable.
- Consequence: the *first* signup from a brand-new disposable domain won't get the age signal. Acceptable; the second will.

## 9.5 MX validity

Direct DNS MX query, 100 ms timeout, cache 7 days per domain (positive and negative). No vendor.

## 9.6 Tor exit nodes

Official Tor Project exit list (bulk export), refreshed **hourly**. Store as a set in Redis. No vendor.

## 9.7 Automation / headless signatures

No external source. Maintained in the SDK and server: known headless UA fragments, `navigator.webdriver`, plugin/language array anomalies, known headless WebGL renderer strings ("SwiftShader", "Mesa OffScreen"). Reviewed quarterly.

## 9.7a Velocity counters

No external source. Redis counters keyed on `{tenant, identifier_type, identifier_hash, window}` with TTL equal to the window (1 h or 24 h), incremented after each persisted evaluation and read during enrichment. Identifier types: device id hash, fingerprint hash, IP, IP /24 (v4) or /48 (v6), email domain. Allow-listed IPs are never counted. Memory footprint is negligible (a few keys per signup, all expiring within a day). If Redis is unavailable, velocity reads return `unknown` and the VELOCITY rules do not fire — the same degradation contract as the IP provider.

## 9.7b Phone line type (v1.1, not MVP)

For the `PHONE_VOIP_NONFIXED` rule planned in v1.1 (§14.3.2). Candidate: **Twilio Lookup v2, Line Type Intelligence** — returns `mobile` / `landline` / `fixedVoip` / `nonFixedVoip` / `tollFree` / etc., **$0.008 per request** as of September 2026 (basic validation is free). Alternatives at similar price points exist (Telnyx, Vonage, IPQS phone validation). Requires the raw E.164 number transiently — a change to the data inventory that is deliberately deferred to the second legal pass. Cache per number hash for 30 days; line type rarely changes.

## 9.8 Summary

| Data | Source | Refresh | Latency path | Vendor cost (MVP) |
|------|--------|---------|--------------|-------------------|
| VPN / proxy / ASN type | IPinfo *or* MaxMind (bake-off) | Real-time API or daily DB | Sync, 150 ms timeout, 24 h cache | ~$0–250 / mo |
| Tor exits | Tor Project | Hourly | In-memory set | $0 |
| Cloud IP ranges | Provider-published JSON | Daily | In-memory trie | $0 |
| Disposable domains | Merged open lists + heuristics | Daily | In-memory set | $0 |
| Free providers + normalisation rules | Internal config | On release | In-memory | $0 |
| Domain age | RDAP | On first sight, 30 d cache | **Async** | $0 |
| MX validity | DNS | 7 d cache | Sync, 100 ms timeout | $0 |
| Headless signatures | Internal | Quarterly review | In-process | $0 |
| Velocity counters | Redis (internal) | Real-time, TTL = window | Sync, same Redis round-trip as the IP cache | $0 |
| Phone line type *(v1.1)* | Twilio Lookup or equivalent | 30 d cache per number | Sync, 150 ms timeout | ~$0.008 / uncached lookup |

**Total external vendor dependency in the MVP: one.** Everything else is open data or DNS, which matters both for cost and for the "no third-party black-box scores" explainability stance.

## 9.9 Operational checklist (feeds risk T-8)

- [ ] Every list has a refresh job, a last-updated timestamp exposed on `/health`, and an alert if stale > 2× its refresh interval.
- [ ] Every list refresh diffs against the previous version and alerts on > 5% shrinkage or > 25% growth.
- [ ] The IP provider sits behind an interface with a fake implementation for tests and a second implementation ready for swap.
- [ ] Provider error rate and cache hit rate are dashboard metrics from day one.
