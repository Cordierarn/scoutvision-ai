# Dataset and asset provenance register (phase 5E, updated in phase 5F)

What Tessera shows, where it comes from, under which right, and whether it may be shown to a paying customer.
Status vocabulary follows the launch gates (`PASS`, `BLOCKED`, `MANUAL_GATE`, `NOT_APPLICABLE`); gate ids refer to
[launch-gates.json](launch-gates.json). Pouvoir remettre une donnée n'est pas pouvoir la revendre: a file the
server can serve is not a file Tessera may sell.

Nothing was deleted, migrated or re-licensed. This register describes; it grants nothing.

**Phase 5F.** The field-level rights matrix is now machine-readable: [data-rights.json](data-rights.json), one record
per field, file, asset and model (source, licence, transformations, consuming models, exposure per audience and
channel, commercial status `CLEAR` / `CLEAR WITH CONDITIONS` / `RESTRICTED` / `UNCERTAIN` / `BLOCKED`, decision,
justification, validation needed). `server/launch/dataRights.test.ts` keeps it consistent with the server: every
field the server withholds is gated in the registry, no `CLEAR` without evidence, no Transfermarkt data delivered to
a customer without a manual legal gate, and every column of the delivered files classified exactly once (checked on
the real data when present). The table below is the asset-level summary; [the 5F report](PHASE_5F_DATA_RIGHTS.md)
has the audit.

## Register

| Asset | Source | Licence or right on file | Used in | Shown to | Redistribution to customers | Proof | Owner | Status |
|---|---|---|---|---|---|---|---|---|
| Match, player and team statistics (events, shots, passes, heatmaps, ratings), player names, clubs, nationality | PitchAPI, a third-party data vendor (`api.pitchapi.dev`), collected by the owner's private PitchApi-big-5 pipeline and released twice a week (Monday and Friday) | [PitchAPI terms of use](https://pitchapi.dev/terms), versions of 2026-11-29 and 2026-12-11: commercial use, publishing and redistribution allowed, attribution not required, no warranty, third-party rights in competition data not cleared | Player base, profiles, comparison, team analysis, prospect hunter, watchlist, reports | Every active account (Free scope: latest season, five leagues); CSV and PDF exports (Pro); AI facts (Pro) | Allowed by the vendor's terms; third-party rights not cleared | [data-rights.json](data-rights.json) `pitchapi.*` | Owner | `MANUAL_GATE` — DR-PITCHAPI-STATS (kept by Product Owner decision, attributed "Données football : PitchAPI" since 5F) |
| Percentiles, role indices, similarity, projections | Computed by the Python pipeline from PitchAPI statistics | Derived work; follows the right on the source statistics | Same as above | Same as above | Follows DR-PITCHAPI-STATS | `scripts/`, `docs/methodology.md` | Owner | follows DR-PITCHAPI-STATS |
| Market values and contracts (`market.json`) | Transfermarkt-derived (market-values release of the data pipeline) | None | Recruitment, player profile value block | Owner only: withheld for every customer (`rights: 'transfermarkt'` in `server/entitlements/plans.ts`) | Forbidden until a written licence | `server/entitlements/plans.ts:54-56` | Owner + counsel | `BLOCKED` — DR-TRANSFERMARKT, DR-MARKET-VALUES-CONTRACTS |
| Estimated value (ridge regression on log Transfermarkt value) | `scripts/models.py`, trained on Transfermarkt values | None (derived from Transfermarkt) | Recruitment | Owner only (same dataset gate) | Forbidden until a written licence | `scripts/models.py`, `plans.ts` comment | Owner + counsel | `BLOCKED` — DR-MARKET-VALUES-CONTRACTS |
| Recruitment module | Built on the two rows above | None | Recruitment page and datasets | Owner only | Opens only after DR-TRANSFERMARKT; never by a plan change alone | `docs/recruitment-model.md`, `plans.ts` | Owner | `BLOCKED` — DR-RECRUITMENT |
| Player photos | PitchAPI CDN (`/cdn/images/players/*.webp`, proxied by `server/privateServer.ts`) | None on file (image rights of players and photographers) | Profiles, lists, watchlist, reports, recruitment | Every active account; PDF cover | Not established | `server/privateServer.ts` (`CDN_PATTERN`), `components/Media.tsx` | Owner + counsel | `BLOCKED` — DR-PLAYER-PHOTOS (kept by Product Owner decision in 5F, holders credited; blocks the GO until the image rights are confirmed in writing; targeted fallback documented) |
| Club and competition logos | PitchAPI CDN (`/cdn/images/teams/*.webp`) | None on file (third-party trademarks) | Team headers, lists, comparison | Every active account | Not established (referential use to be assessed by counsel) | `server/privateServer.ts`, `components/Media.tsx` | Owner + counsel | `BLOCKED` — DR-CLUB-LOGOS (kept by Product Owner decision in 5F, holders credited; competition badges are drawn by Tessera, no third-party competition logo) |
| Height, preferred foot, date of birth | Transfermarkt (open transfermarkt-datasets, squad pages collected via Scrapfly), 1.1 % of dates of birth from Wikidata (CC0) merged without a per-row source — measured in decision 5C.3B-S (`docs/roadmap.md`) | None for the Transfermarkt part | Player profile, profile filters, AI facts | **Owner only since 5F**: set to null for every customer account by the server (`players.bio`, `rights: 'transfermarkt'`, entitlements version 4) | Forbidden until a written licence | `server/entitlements/datasets.ts` (`FIELD_FEATURES`), [data-rights.json](data-rights.json) `transfermarkt.biography` | Owner + counsel | `BLOCKED` — DR-BIOGRAPHIES (restricted feature, requires DR-TRANSFERMARKT) |
| Age (whole years at season start) | Computed from the dates of birth above (98.9 % Transfermarkt-derived) | None for the Transfermarkt part | Lists, profiles, filters, age curves, projections, CSV, PDF, AI facts | Every active account (Product Owner decision, 5F) | Not established | [data-rights.json](data-rights.json) `transfermarkt.age` | Owner + counsel | `MANUAL_GATE` — DR-AGE (blocks the GO until a legal opinion or a cleared source) |
| Biography texts | None exist in the product | — | — | — | Any future text needs a cleared source | no biography field in `/data` | Owner | covered by DR-BIOGRAPHIES |
| Country flags | flagcdn.com, loaded **directly by the browser** (`utils/flags.ts`, CSP `img-src https://flagcdn.com`) | flagcdn terms of use (to be checked by counsel) | Lists and profiles | Every active account | Not redistributed (hotlinked) | `utils/flags.ts` | Owner | `MANUAL_GATE` — DR-FLAGS (terms not reachable from the audit environment; also LEGAL-PRIVACY and LEGAL-DPA: the user's IP address reaches a third party) |
| Odds and results of the betting lab | football-data, The Odds API, OddsPapi | Research use | Betting lab | Owner only, never in any plan | Never | `docs/betting-lab.md`, `plans.ts` | Owner | `NOT_APPLICABLE` — DR-BETTING-SOURCES |
| Wikidata | Wikidata (CC0) | CC0 | 1.1 % of dates of birth; pipeline diagnostics | Follows the dates of birth (withheld from customers since 5F) | Permitted (CC0) | `docs/roadmap.md` (5C.3B-S) | Engineering | only cleared source among the biographical attributes |
| Advanced metrics of seasons 2021/22 to 2023/24 (part) | Reconstructed from WhoScored (Opta) events, reserved upstream to internal, private use (1,012 of 5,854 player-season rows in 2022/23) | None | Player base and profiles for those seasons | Pro and owner (Free sees the latest season only) | Not established; kept by Product Owner decision (2026-12-05), which is not a validation of the rights | `docs/roadmap.md` (5C.3B-S, 5F) | Owner + counsel | `BLOCKED` — DR-WHOSCORED-METRICS (blocks the GO) |
| Sporting value index (TPVI) | Pipeline (`scripts/tpvi.py`), PitchAPI statistics only, no Transfermarkt or WhoScored | Derived from PitchAPI | Laboratory | Owner only | Never in an offer | `docs/player-value-index.md` | Owner | owner-only |
| Fonts (Archivo, Newsreader, IBM Plex Sans, IBM Plex Mono) | Google Fonts / IBM, self-hosted (`styles/fonts/`) | SIL Open Font License 1.1, texts shipped in `brand/licenses/` | Whole interface and public site | Everyone | Permitted (OFL) | `brand/licenses/OFL-*.txt` | Engineering | `PASS` — DR-FONTS |
| Tessera name and logo | Owner | Trademark not cleared or filed | Everywhere | Everyone | — | [legal-readiness.md](legal-readiness.md#trademark) | Owner + IP counsel | `MANUAL_GATE` — TM-CLEARANCE |
| npm dependencies | npm registry | 223 production components: MIT 194, ISC 13, Apache-2.0 7, BSD-3-Clause 2, Unlicense 2, others permissive; one without licence metadata (`rgbcolor@1.0.1`, to check by hand); no GPL or AGPL | Client and server bundles | Everyone | Permitted with notices | SBOM artifact of the CI `supply-chain` job, [security-asvs.md](security-asvs.md#supply-chain) | Engineering | `PASS` (TECH-DEPENDENCIES) |
| AI-written texts (scout reports, comparisons) | Claude (Anthropic), Gemini as fallback, from structured facts | Provider commercial terms (ownership and use of outputs to confirm in the DPA review) | Reports | Pro and owner | Delivered to the requesting account | `docs/ai-reports.md` | Owner | under LEGAL-DPA |

## Rules that stay in force

- `TESSERA_DATA_RIGHTS` stays empty in production. Setting it to `transfermarkt` is a commercial decision that needs
  a written licence recorded as an approval (`by`, `date`, `reference`) on DR-TRANSFERMARKT first.
- A gate in `DATA_RIGHTS` cannot become `PASS` without such an approval: `server/launch/gates.ts` rejects it and
  `server/launch/gates.test.ts` keeps the six restricted assets `BLOCKED`.
- Withholding photos or logos for customer accounts, if chosen, is a product change made in its own reviewed PR.
  Phase 5F kept them (Product Owner decision) and changed nothing in what `/cdn` serves.
- A new column in the delivered files must be classified in [data-rights.json](data-rights.json) before it reaches a
  customer: the registry test fails on the real data otherwise. A new Transfermarkt-derived field goes into
  `FIELD_FEATURES` with a `rights: 'transfermarkt'` feature.
- Attribution: "Données football : PitchAPI" in the application navigation, the public footer (with the photo and
  logo holders) and the sources note of every PDF (`utils/dataAttribution.ts`). The CSV format is unchanged. The
  exact wording the vendor requires is part of DR-PITCHAPI-STATS.
