# Phase 5F — data licensing and commercial rights audit

Date: 2026-12-04. Baseline: `e526633` (merge of phase 5E, deployed). Scope: audit every source of what Tessera
delivers, record its commercial status field by field, and apply only the technical corrections needed to secure
the commercial objective approved by the Product Owner. No commercial activation, no new source, no Stripe, Supabase,
price, Heroku or `noindex` change.

## Product Owner decision (input of the phase)

GO on the **objective** of selling Tessera with PitchAPI data, open data and Tessera's own models, **subject to the
rights actually applicable**. Transfermarkt stays outside the authorised commercial scope. Photos, club logos,
PitchAPI data and Tessera models are kept; no alternative supplier is researched. No effective commercial activation
without a separate GO once the remaining conditions are validated.

The Product Owner's authorisation is not a third-party licence: it decides what Tessera wants to sell, not what a
vendor allows. Every status below is therefore based on documents, never on that decision alone.

## Verdict

**READY WITH LEGAL GATES.** The data that is known to be restricted (Transfermarkt and what is derived from it) is
withheld by the server at field and file level; everything kept is attributed, classified and tracked by a gate. No
element of the commercial scope is `CLEAR` today except the fonts and the Wikidata subset: the commercial launch
waits on a legal opinion on third-party rights in competition data and on legal answers for photos, logos,
age and flags.

**Update of 2026-12-23.** PitchAPI has published terms of use since this audit (versions of 2026-11-29 and 2026-12-11):
commercial use and redistribution are allowed. The passages below are corrected accordingly. Nothing is opened by it:
third-party rights in competition data are not cleared, DR-PITCHAPI-STATS stays MANUAL_GATE, and photos and logos are
not covered.

## Audit

### PitchAPI

PitchAPI is a **third-party data vendor** (`api.pitchapi.dev`), not a private repository of the owner: the owner's
private PitchApi-big-5 pipeline collects it and publishes a release that Tessera consumes twice a week. The 5E
provenance register wrongly called it a "private data repository"; corrected in this phase.

| Question | Finding | Evidence |
|---|---|---|
| Contractual terms | Published terms of use (versions of 2026-11-29 and 2026-12-11); none existed on 2026-12-04, no contract on file | <https://pitchapi.dev/terms>, [source registry](../phase-5g/source-registry.json) |
| Commercial use, paid SaaS display | Allowed by the vendor's terms; third-party rights in competition data not cleared | as above |
| Storage and cache | Release files kept on the server; images cached privately 7 days in the browser (`Cache-Control: private`) | `server/privateServer.ts` |
| Redistribution in exports | CSV (Pro) carries player rows; PDF (Pro) prints facts, percentiles and the photo | `utils/exportUtils.ts`, `utils/scoutReportPdf.ts` |
| Transformation, indicators | Per-90, percentiles, role indices, RAPM, similarity: Tessera work on vendor inputs | `scripts/`, `utils/` |
| AI use | Structured facts from the delivered row are sent to Claude (Gemini as fallback) for Pro reports | `server/reportFacts.ts` |
| Photos and logos | Hosted on the vendor CDN, proxied same-origin; a data licence does not cover image rights or trademarks | `server/privateServer.ts` (`CDN_PATTERN`) |

Status: `UNCERTAIN` for every PitchAPI element; decision `KEEP` + `ATTRIBUTE` + `MANUAL LEGAL GATE`
(DR-PITCHAPI-STATS, DR-PLAYER-PHOTOS, DR-CLUB-LOGOS). Competition badges are drawn by Tessera (icon and name): no
third-party competition logo is shown.

### Open data

| Source | Use | Licence | Status |
|---|---|---|---|
| Wikidata | 1.1 % of dates of birth (last fallback) | CC0 1.0 | `CLEAR`, but merged with Transfermarkt dates without a per-row flag, so it follows them |
| IBM Plex, Newsreader, Archivo | Interface and PDF fonts | SIL OFL 1.1 (texts in `brand/licenses/`) | `CLEAR` |
| flagcdn.com | Country flags, hotlinked by the browser | Terms not read: the host is unreachable from the audit environment | `UNCERTAIN` — DR-FLAGS |
| transfermarkt-datasets | Upstream of most heights, feet and dates of birth | No licence quoted; Transfermarkt database right | treated as Transfermarkt |
| Understat, FBref archives | Collected upstream, **not read by Tessera** | Site terms, not reviewed | `BLOCKED` / `HIDE`: must not be wired in without a review |

No share-alike licence (CC BY-SA, ODbL) reaches the product.

### Tessera models

All models are kept; none was rewritten. Their inputs decide their status:

| Model | Inputs | Status |
|---|---|---|
| Percentiles, role indices, similarity, prospect hunter, comparison, team ranks | PitchAPI metrics | `CLEAR WITH CONDITIONS` (follows DR-PITCHAPI-STATS) |
| RAPM, finishing skill, pass-network centrality, team style | PitchAPI shots, line-ups, networks | `CLEAR WITH CONDITIONS` |
| Age curves, projections | Age (Transfermarkt-derived) | `CLEAR WITH CONDITIONS` (follows DR-AGE) |
| Estimated value, transfer model, Recruitment | Transfermarkt values | `RESTRICTED`, withheld (unchanged) |
| TPVI, laboratory, forecasts, betting lab | PitchAPI only (TPVI filters WhoScored out) | owner-only, never in an offer |
| AI reports | Facts of the delivered row | `UNCERTAIN`: AI use must be named in the PitchAPI authorisation |

### Transfermarkt

Existing restrictions unchanged: market values, contracts, estimated value and Recruitment stay withheld from every
customer account (`rights: 'transfermarkt'`, `TESSERA_DATA_RIGHTS` empty). New in 5F: **height, preferred foot and
date of birth** (Transfermarkt-derived, delivered to every plan since decision 5C.3B-S) are now withheld the same way
(Product Owner choice: field level, not the whole player base). **Age** stays delivered under the manual legal gate
DR-AGE (Product Owner decision).

### WhoScored

Advanced metrics, heatmaps and pass networks of seasons 2021/22 to 2023/24 are partly reconstructed from WhoScored
(Opta) events, reserved upstream to internal, private use. They are neither PitchAPI nor open data, so outside the
GO. They stay delivered to Pro (Free sees the latest season only) under DR-WHOSCORED-METRICS.

**Product Owner decision (2026-12-05): kept.** They are neither removed nor recomputed, and their calculations are
unchanged. **Keeping them is not a validation of their commercial rights**: no licence is on file, the gate
DR-WHOSCORED-METRICS stays **BLOCKED** and blocks any commercial activation until a written licence covers commercial
use, or the owner decides to withhold or replace them. The targeted protection proposed by this phase (carry
`external_analytics_minutes_share` into the player files and withhold reconstructed values for customer accounts) was
not retained; it stays available if the licence is refused.

## Rights matrix

The full matrix is [data-rights.json](data-rights.json): 24 records, each with source, provenance, licence,
repository paths, transformations, consuming models, exposure (owner, Free, Pro, public, CSV, PDF, AI), status,
decision, justification, validation needed and gates. Summary:

| Record | Status | Decision | Pro | AI |
|---|---|---|---|---|
| `pitchapi.identity`, `pitchapi.player-metrics`, `pitchapi.events`, `pitchapi.nationality` | UNCERTAIN | KEEP, ATTRIBUTE, MANUAL LEGAL GATE | delivered | delivered |
| `pitchapi.player-photos`, `pitchapi.club-logos` | UNCERTAIN | KEEP, ATTRIBUTE, MANUAL LEGAL GATE | delivered | none |
| `transfermarkt.market`, `tessera.estimated-value`, `tessera.transfer-model` | BLOCKED / RESTRICTED | GATE | withheld | withheld |
| `transfermarkt.biography` (height, foot, date of birth) | RESTRICTED | GATE (new) | withheld | withheld |
| `transfermarkt.age` | UNCERTAIN | KEEP, MANUAL LEGAL GATE | delivered | delivered |
| `tessera.percentiles`, `tessera.context`, `tessera.impact-models`, `tessera.aggregate-models`, `tessera.client-indicators` | CLEAR WITH CONDITIONS | KEEP (ATTRIBUTE) | delivered | delivered |
| `tessera.tpvi`, `tessera.forecasts` | CLEAR WITH CONDITIONS | KEEP (owner only) | none | none |
| `tessera.ai-reports` | UNCERTAIN | KEEP, MANUAL LEGAL GATE | delivered | — |
| `whoscored.reconstructed-analytics` | BLOCKED (kept, rights not validated) | KEEP, MANUAL LEGAL GATE | delivered | delivered |
| `wikidata.birth-dates`, `fonts.ofl` | CLEAR | KEEP | — | — |
| `flagcdn.flags` | UNCERTAIN | KEEP, MANUAL LEGAL GATE | delivered | none |
| `external.archives` | BLOCKED | HIDE | none | none |

## Corrections

| # | Correction | Where |
|---|---|---|
| 1 | Central, machine-readable rights registry and its consistency test (no `CLEAR` without evidence, every withheld field gated, no Transfermarkt data to a customer without a manual legal gate, every delivered column classified once, checked on the real data when present) | `docs/launch/data-rights.json`, `server/launch/dataRights.ts`, `server/launch/dataRights.test.ts` |
| 2 | Height, foot and date of birth withheld from every customer account: feature `players.bio` under the `transfermarkt` right, `FIELD_FEATURES`, `ENTITLEMENTS_VERSION` 4 | `server/entitlements/plans.ts`, `server/entitlements/datasets.ts` |
| 3 | Player card says "Indisponible pour le moment" for height and foot; profile filters replace foot and height with a sentence; the AI no longer receives these facts | `components/player/playerProfile.ts`, `components/filters/ProfileFiltersPanel.tsx` |
| 4 | Attribution "Données football : PitchAPI" in the application navigation, the public footer (with the photo and logo holders) and the sources note of every PDF; single source | `utils/dataAttribution.ts` |
| 5 | Launch gates: new DR-AGE, DR-FLAGS, TECH-DATA-RIGHTS-REGISTRY; DR-BIOGRAPHIES becomes a restricted-feature gate; DR-PITCHAPI-STATS names exports and AI use | `launch-gates.json`, `PHASE_5E_LAUNCH_GATES.md` |
| 6 | Provenance register corrected (PitchAPI is a vendor), privacy register, entitlements, design system, AI reports, roadmap, CLAUDE.md, frontend skill | `docs/` |

Not changed: photos, logos and what `/cdn` serves; Tessera models and the Python pipeline; market values, contracts,
Recruitment rules; Stripe, Supabase, prices, `noindex`, Heroku settings; `TESSERA_DATA_RIGHTS` (stays empty); the CSV
format (no attribution row: it would change columns that customers' tools read).

## Exposure measured on the real data

Non-empty values delivered by the server's dataset gate (all player files, `createDatasetGate` on the release of
2026-12-04), before and after the phase:

| Field | Owner | Pro before | Pro after | Free before | Free after |
|---|---|---|---|---|---|
| Height | 50,334 | 50,334 | **0** | 1,204 | **0** |
| Preferred foot | 49,008 | 49,008 | **0** | 1,202 | **0** |
| Date of birth | 62,664 | 62,664 | **0** | 1,210 | **0** |
| Age | 62,664 | 62,664 | 62,664 | 1,210 | 1,210 |
| Photo URL | 64,273 | 64,273 | 64,273 | 1,208 | 1,208 |
| Club logo URL | 66,169 | 66,169 | 66,169 | 1,211 | 1,211 |
| Market value, estimated value, contract | 14,625 / 14,625 / 13,283 | 0 | 0 | 0 | 0 |

66,797 player-season rows over six seasons for Pro and owner, 1,211 for Free (latest season, five leagues); no row is
removed. With the Transfermarkt right confirmed (`TESSERA_DATA_RIGHTS=transfermarkt`, not set), Pro would get every
field back, and Free height, foot and date of birth as before version 4.

## Exports and AI

- **CSV** (Pro): unchanged columns (player, team, position, age, minutes, market value — `null` for customers —,
  league, metrics); no height, foot or date of birth column.
- **PDF** (Pro): identity chips no longer print height and foot for customers (facts are built from the delivered
  row); the methodology page names the sources. A dossier saved in the browser before this phase keeps the snapshot it
  was saved with (browser storage, never sent to the server): it cannot be retracted by the server.
- **AI**: the facts are built from the row the browser received; for a customer the withheld fields are `null` and
  left out of the prompt (test in `server/reportGrounding.test.ts`). No prompt changed, so no prompt version bump.

## Security

Private resources unchanged: `/data`, `/cdn` and every application route still require a session; the gate is a
server rule, so a crafted request gets the same nulls. No secret, URL, real player or club name is written in the
repository; tests use fictitious names; screenshots of the browser check stay outside the repository.

## Validation

- Real browser (production build, simulated Pro session with the Transfermarkt right withheld, real data filtered by
  the server's gate): player card, profile filters and navigation at 320, 768 and 1,440 px, light and dark themes;
  no horizontal overflow, no console error; the only third-party request is the flags host, as before.
- Baseline before (`e526633`) and after (phase 5F tree), same script and environment (Node 22.23.5, npm 10.9.9,
  Python 3.13.18):

| Step | Before | After |
|---|---|---|
| `npm ci`, `npm audit` (production and all) | ok, 0 | ok, 0 |
| `tsc` | ok | ok |
| Vitest | 1,729 passed, 63 skipped (122 files) | 1,746 passed, 63 skipped (123 files) |
| Python (`npm run test:data`) | 343 OK | 343 OK (pipeline unchanged) |
| Brand check, build | ok | ok |
| Client assets | 2,723,904 B | 2,724,743 B (+839 B: attribution, gated tiles and filters) |
| Server bundle | 433,859 B | 434,472 B (+613 B: `players.bio`) |
| `check:site` (axe, keyboard, themes, widths, privacy) | all passed | all passed (new footer line included) |
| Lighthouse CI | all assertions passed | all assertions passed |
| `check:launch` | exit 1, READY WITH MANUAL GATES (75 gates) | exit 1, READY WITH MANUAL GATES (78 gates: PASS 16, MANUAL_GATE 45, BLOCKED 16, NOT_APPLICABLE 1) |
| `check:secrets -- --history` | no probable secret | no probable secret |

## Remaining risks

1. PitchAPI's terms allow commercial use and redistribution but do not clear third-party rights in competition data: the
   commercial scope waits on a legal opinion.
2. Photos and logos are kept without a proven right (image rights, trademarks).
3. Age is still Transfermarkt-derived (98.9 %).
4. WhoScored-reconstructed values of three past seasons are delivered to Pro, kept by Product Owner decision without
   any licence: keeping them is not a validation of their rights.
5. Flag CDN terms unread; the browser contacts a third party.
6. AI providers receive vendor-derived facts; the vendor's terms set no field-of-use restriction, third-party rights stay open.
7. Dossiers saved in browsers before this phase may contain height and foot.

## Commercial readiness

- **Verified rights**: fonts (OFL), Wikidata subset (CC0), Tessera's own code and models.
- **Uncertain rights**: PitchAPI data, photos, logos, age, flags, AI use of vendor data.
- **Blocked or withheld**: Transfermarkt values, contracts, estimated value, Recruitment, height, foot, date of birth;
  WhoScored-reconstructed seasons (kept by Product Owner decision, rights not validated, gate still blocked).
- **Conditions to validate before any activation**: DR-PITCHAPI-STATS (written authorisation naming display, storage,
  exports, derived indicators, AI use and attribution wording), DR-PLAYER-PHOTOS, DR-CLUB-LOGOS, DR-AGE, DR-FLAGS,
  DR-WHOSCORED-METRICS (written licence, or a decision to withhold or replace), then the separate GO.
