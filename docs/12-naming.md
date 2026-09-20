# 12. Naming & Availability

The working name is **TrialGuard**. The GitHub repo is `TrailGuard` (trail, not trial) — presumably a typo; it should be renamed before anyone else clones it (`gh repo rename TrialGuard`, GitHub redirects the old name).

## Availability check (2026-09-14)

### npm

| Package | Status |
|---------|--------|
| `trialguard` | **Available** (404) |
| `@trialguard/sdk` | **Available** — scope `@trialguard` unclaimed |
| `trial-guard` | Taken — placeholder `0.0.1-security` (npm security holding package; a sign someone squatted or a typosquat was removed) |

Recommendation: claim the `@trialguard` npm org now and publish placeholder `@trialguard/sdk`, `@trialguard/node`, plus the unscoped `trialguard` as a redirect. PyPI `trialguard` not yet checked — do the same there.

### Domains

| Domain | DNS status | Notes |
|--------|------------|-------|
| `trialguard.com` | Resolves (74.208.236.66) | Taken — an IONOS-hosted IP; check whether it's an active site or parked and for sale |
| `trialguard.io` | Resolves (185.158.133.1) | Taken — same IP as `.ai`; looks like a parking/for-sale page |
| `trialguard.ai` | Resolves (185.158.133.1) | Taken — parked |
| `gettrialguard.com` | Resolves (75.2.60.5) | Taken — that IP is a common SaaS-hosting front (could be a live product; **check for a name conflict**) |
| `trialguard.dev` | No A record | **Likely available** — verify at registrar |
| `trialguard.co` | No A record | **Likely available** |
| `trialguard.app` | No A record | **Likely available** |

"No A record" is not proof of availability (a domain can be registered and unused) — confirm with a registrar before relying on it.

Recommendation: register **`trialguard.dev`** as primary (developer-facing product, `.dev` is credible for an API company, and the docs/spec already reference `api.trialguard.dev` / `js.trialguard.dev`). Pick up `.co` and `.app` defensively if cheap. Make an offer on `.io`/`.ai` only if the brand sticks after design partners.

### Trademark / conflicts — TO DO

- Search USPTO TESS and EUIPO for "TrialGuard" / "Trial Guard" in class 9/42 (software / SaaS).
- Investigate `gettrialguard.com` — if it's a live product in the same space, the name is a non-starter.
- Search Product Hunt, Crunchbase, LinkedIn for existing companies using the name.
- **Found 2026-09-20 (see `13-competitors-and-technologies.md` §13.8.1):** **Trueguard** (`trueguard.io`) is a live, self-serve product whose headline use case is "free-tier abuse prevention" — same category, same buyer, same price point ($49.99 / 10,000 events), and one syllable away from "TrialGuard". Even if no trademark conflict exists, the phonetic and category overlap is a marketing problem (search confusion, "did you mean Trueguard?"). Weigh this before committing to the name; the alternatives below are now more relevant.

### Alternatives if TrialGuard is blocked

Generated to preserve the "trial + protection" meaning; none checked yet:

- Trialwall, Trialgate, Trialproof, Retrial (double meaning: "re-trial"), Onetrial, Trialfence, Signalguard (if we broaden scope to growth-abuse)
