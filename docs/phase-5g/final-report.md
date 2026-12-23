# Phase 5G — free and open football data: final report

Date: 2026-12-09. Start: `main` at `16f7df7` (merge of PR #116, deployed and verified). Scope: audit the data supply,
prototype a free and legally traceable source architecture behind a switch, compare it with the current release
field by field, and integrate only what passes the gates. No Stripe, Supabase Auth, plan, price, `noindex`,
entitlement, photo or logo change; no source deleted; no commercial activation.

Rebuilt on 2026-12-23 on the current `main`, without the RAPM correction merged separately since (F1) and without any
edit to the launch registers (F2). Figures and comparisons below are those of 2026-12-09: no source was called for the
rebuild.

## Verdict

**Architecture delivered in shadow mode; no switch.** The PitchAPI adapter reproduces the current release exactly
on a closed league season, a closed cup season and a calendar-year season (rows, minutes, goals, assists, starts,
appearances, xG, 21,767 shots with coordinates); the only differences on the season in progress come from provider
revisions after the release of 2026-11-06, the one online on 2026-12-09 (F1). Wikidata, openfootball and Pappalardo work as
prototypes with the limits stated below. Nothing is wired into the product: the release, the server and the
application are unchanged, and the launch gates keep their state.

| Source | Verdict | Use | Condition |
|---|---|---|---|
| PitchAPI | **INTEGRATE** | current data, identity | Already the primary source; terms of 2026-11-29 allow commercial use and redistribution, but DR-PITCHAPI-STATS stays MANUAL_GATE until the owner records a written decision (third-party competition data is not warranted by the vendor) |
| Wikidata | **PROTOTYPE** | identity and biography | CC0; 64.5 % of a league sample linked with high confidence, dates of birth 153 of 153 equal; not wired into the release |
| openfootball/football.json | **PROTOTYPE** | reconciliation | CC0; 760 of 760 closed-season matches equal; degraded state raised on the season in progress, never a fallback |
| Pappalardo (figshare) | **PROTOTYPE** | historical only | 1,941 matches imported in a separate zone; CC BY 4.0 stated but not readable from figshare metadata: nothing distributed |
| OpenLigaDB, football-data.org, SkillCorner Open Data, StatsBomb Open Data | **REFERENCE ONLY** | none | no production integration; StatsBomb never for a commercial feature or training |
| Transfermarkt, WhoScored | **BLOCKED** | none | no new ingestion; legacy fields stay as gated in 5F |
| FBref / Sports Reference, Understat, FPL, unlicensed GitHub/Kaggle/Hugging Face datasets | **REJECT** | none | no ingestion, no scraping |

Machine-readable record: [source-registry.json](source-registry.json).

## Findings

| # | Severity | Finding | Action in 5G |
|---|---|---|---|
| F1 | **High (operations)** — closed | On 2026-12-09 the data workflow `update-data.yml` had failed on every run since 2026-11-09: a RAPM reliability that could not be computed was written as `NaN` and stopped the strict JSON writer. Production still served the release of 2026-11-06. | Reported in 5G; **fixed separately** on `main` (2026-12-21): the missing value stays missing, and a release is validated before it is published ([data-pipeline.md](../data-pipeline.md)). Nothing of that correction is in this phase |
| F2 | Medium (rights) | PitchAPI published terms of use on 2026-11-29 (commercial use, publishing, redistribution, derivatives allowed; attribution not required; no warranty; no claim over third-party competition data). Phase 5F had recorded "no terms published". | Recorded in the source registry only. The launch registers (data-rights.json, launch-gates.json, data-provenance.md) are **not edited** and still read "no terms published": carrying the new terms into them is a provenance decision of the Product Owner. DR-PITCHAPI-STATS stays MANUAL_GATE |
| F3 | Medium (rights) | The private pipeline still adds Transfermarkt-derived dates of birth every week (`ages` step, transfermarkt-datasets mirror), and keeps collectors for Transfermarkt and WhoScored (via a scraping service), Understat, FBref archives and a Hugging Face dump. Only `ages` runs in the scheduled workflow. | Reported; the private repository is outside this PR. Recommendation: stop the Transfermarkt step and use the Wikidata path prototyped here |
| F4 | Medium (rights) | Legacy WhoScored-derived metrics (2021/22 to 2023/24) are delivered to Pro accounts by Product Owner decision (2026-12-05), whereas the 5G mandate asks them to stay legacy, gated and unpublished. They are unpublished (public: none) and behind the BLOCKED gate DR-WHOSCORED-METRICS; billing is off, so no Pro plan can be bought. | Reported, unchanged (an entitlement change is outside 5G); the targeted protection of 5F remains available |
| F5 | Low (rights) | The Pappalardo licence (CC BY 4.0) is not readable from the figshare API (`license: null` on the collection and its items); the landing pages are outside the audit network. | Recorded as not verified; data kept local, not distributed |
| F6 | Info | The release xG of a player is the sum of the provider's player-level `expected_goals`, not of the rounded shot values; minutes follow `/players` with an analytics fallback; rows are per player × club with a 40 % eligibility threshold. | The adapter reproduces these rules and documents them |

## What was built

| Element | Path | Notes |
|---|---|---|
| Source registry and use guard | `docs/phase-5g/source-registry.json`, `scripts/sources/registry.py` | licence, commercial use, redistribution, attribution, derivatives, cache policy, verification date, evidence, verdict; `require(source, use)` refuses REJECT, BLOCKED, REFERENCE ONLY and undeclared uses |
| Switch | `scripts/sources/flags.py` | `TESSERA_SOURCES=off` (default) or `shadow`; no `primary` mode |
| Versioned raw zone | `scripts/sources/raw.py` | payload, sha256, `retrieved_at`, `api_version`, `source_terms_version`; immutable, integrity checked, no secret |
| HTTP transport | `scripts/sources/http.py` | timeout, retries with exponential backoff, 429 and `Retry-After`, raw-zone cache, daily quota guard |
| PitchAPI adapter | `scripts/sources/pitchapi.py` | server-side key, pagination, documented "no data" codes, canonical mapping (competitions, matches, lineups, minutes, positions, shots, player statistics), Tessera ids kept and repeated as external ids, nulls kept |
| Identity map | `scripts/sources/identity.py` | score, confidence, collision review; clubs linked by fixture votes |
| Wikidata, openfootball, Pappalardo | `scripts/sources/wikidata.py`, `openfootball.py`, `pappalardo.py` | priority rule, degraded state, separate historical zone |
| Shadow comparison | `scripts/sources/shadow.py`, `scripts/sources/__main__.py` | field by field, ranks, shots, freshness, critical divergences |
| Attributions | `NOTICE` | PitchAPI, Wikidata, openfootball, Pappalardo (DOI, CC BY 4.0), fonts |

No database migration: football data does not live in the SaaS database, and the raw zone stays a file store in the
pipeline. Migrations "up and down": not applicable.

## Gates

| Gate | Result | Evidence |
|---|---|---|
| Provenance and licence for 100 % of new fields | **PASS** | Every field of `scripts/sources` comes from a registry source with licence and verification date; no new field reaches the product |
| No REJECT or BLOCKED source in runtime or distributed fixtures | **PASS for phase 5G** | `registry.require` and `test_no_blocked_host_in_tracked_code_or_fixtures` (no host of a rejected source in any tracked file outside `docs/`). Legacy BLOCKED data already in the release (Transfermarkt owner-only, WhoScored rows) is unchanged and listed in F3 and F4 |
| No unexplained critical regression | **PASS** | [coverage report](coverage-report.md#divergences-and-their-explanation): D1 to D4 explained against the private raw archive; nothing switched |
| No secret client-side or in logs | **PASS** | key read from the server environment only, sent as a header, absent from errors and from the raw-zone manifest (tests); `npm run check:secrets` |
| Old source kept, rollback tested | **PASS** | release pipeline does not import the package (test); `off` stops before any call (test); [runbook](runbook.md#rollback) |
| All CI checks green | see the PR | |

## Tests

- `npm run test:data`: OK (35 new tests in `scripts/tests/test_sources.py`: registry, verdicts, use guard, rejected
  hosts, switch and rollback, retries, 429, quota, cache, raw zone, null handling, units, pagination, identity and
  collisions, reconciliation, priority rule, historical guard, MD5, eligibility, comparison, NOTICE).
- `npx vitest run`: launch registers (data rights, gates) unchanged; the full suite and the build are run by CI. The application code is unchanged, so models, percentiles, similarity, prospect hunter, exports, AI,
  entitlements, public pages and `noindex` keep their existing tests.
- Real-data runs: see the [coverage report](coverage-report.md) (3,281 live PitchAPI calls, 22 Wikidata queries,
  3 openfootball files, 4 figshare files).

## Flags and rollback

`TESSERA_SOURCES` (`off` by default, `shadow`), `PITCHAPI_KEY` (server). Rollback: unset the switch; nothing else to
undo. Details: [runbook](runbook.md).

## Residual risks

1. The comparisons date from 2026-12-09, against the release then online; they must be run again on the current release
   before any decision to use a source.
2. The PitchAPI terms remove the vendor unknown, not the rights of competition organisers; the gate needs the owner's
   written decision.
3. Wikidata covers about 60 % of dates of birth on one league sample; coverage in smaller leagues is likely lower and
   was not measured. The preferred foot is not covered.
4. The Pappalardo licence must be read on the landing page before any distribution.
5. The free PitchAPI plan serves the current and previous season only; older seasons need the archive (Pro plan of
   PitchAPI) or stay as collected.
6. Legacy Transfermarkt and WhoScored data stay in the release under their 5F gates until the owner decides to
   withhold or replace them.
