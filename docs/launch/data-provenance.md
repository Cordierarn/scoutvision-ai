# Dataset and asset provenance register (phase 5E)

What Tessera shows, where it comes from, under which right, and whether it may be shown to a paying customer.
Status vocabulary follows the launch gates (`PASS`, `BLOCKED`, `MANUAL_GATE`, `NOT_APPLICABLE`); gate ids refer to
[launch-gates.json](launch-gates.json). Pouvoir remettre une donnée n'est pas pouvoir la revendre: a file the
server can serve is not a file Tessera may sell.

Nothing was deleted, migrated or re-licensed in this phase. This register describes; it grants nothing.

## Register

| Asset | Source | Licence or right on file | Used in | Shown to | Redistribution to customers | Proof | Owner | Status |
|---|---|---|---|---|---|---|---|---|
| Match, player and team statistics (events, shots, passes, heatmaps, ratings), player names, clubs, nationality | PitchAPI (private data repository, refreshed Monday and Friday) | No commercial redistribution licence on file; PitchAPI publishes no terms of use | Player base, profiles, comparison, team analysis, prospect hunter, watchlist, reports | Every active account (Free scope: latest season, five leagues) | Not established | — | Owner | `MANUAL_GATE` — DR-PITCHAPI-STATS |
| Percentiles, role indices, similarity, projections | Computed by the Python pipeline from PitchAPI statistics | Derived work; follows the right on the source statistics | Same as above | Same as above | Follows DR-PITCHAPI-STATS | `scripts/`, `docs/methodology.md` | Owner | follows DR-PITCHAPI-STATS |
| Market values and contracts (`market.json`) | Transfermarkt-derived (market-values release of the data pipeline) | None | Recruitment, player profile value block | Owner only: withheld for every customer (`rights: 'transfermarkt'` in `server/entitlements/plans.ts`) | Forbidden until a written licence | `server/entitlements/plans.ts:54-56` | Owner + counsel | `BLOCKED` — DR-TRANSFERMARKT, DR-MARKET-VALUES-CONTRACTS |
| Estimated value (ridge regression on log Transfermarkt value) | `scripts/models.py`, trained on Transfermarkt values | None (derived from Transfermarkt) | Recruitment | Owner only (same dataset gate) | Forbidden until a written licence | `scripts/models.py`, `plans.ts` comment | Owner + counsel | `BLOCKED` — DR-MARKET-VALUES-CONTRACTS |
| Recruitment module | Built on the two rows above | None | Recruitment page and datasets | Owner only | Opens only after DR-TRANSFERMARKT; never by a plan change alone | `docs/recruitment-model.md`, `plans.ts` | Owner | `BLOCKED` — DR-RECRUITMENT |
| Player photos | PitchAPI CDN (`/cdn/images/players/*.webp`, proxied by `server/privateServer.ts`) | None on file (image rights of players and photographers) | Profiles, lists, watchlist, reports, recruitment | **Every active account today** | Not established | `server/privateServer.ts` (`CDN_PATTERN`), `components/Media.tsx` | Owner + counsel | `BLOCKED` — DR-PLAYER-PHOTOS (blocks the GO: licence, or withhold for customers in a separate PR) |
| Club and competition logos | PitchAPI CDN (`/cdn/images/teams/*.webp`) | None on file (third-party trademarks) | Team headers, lists, comparison | **Every active account today** | Not established (referential use to be assessed by counsel) | `server/privateServer.ts`, `components/Media.tsx` | Owner + counsel | `BLOCKED` — DR-CLUB-LOGOS (blocks the GO: licence, legal opinion, or withhold) |
| Biographical attributes: height, preferred foot, date of birth, age | 98.9 % Transfermarkt-derived (open transfermarkt-datasets 58.2 %, squad pages collected via Scrapfly 40.7 %), 1.1 % Wikidata (CC0) — measured in decision 5C.3B-S (`docs/roadmap.md`) | None for the Transfermarkt part; CC0 for the Wikidata part | Player profile, lists, filters | **Every active account today** (product decision 5C.3B-S) | Not established | `docs/roadmap.md` (5C.3B-S) | Owner + counsel | `BLOCKED` — DR-BIOGRAPHIES (blocks the GO: rights, licensed or CC0 source, or a dedicated server rule; until then customer access is a closed non-commercial pilot) |
| Biography texts | None exist in the product | — | — | — | Any future text needs a cleared source | no biography field in `/data` | Owner | covered by DR-BIOGRAPHIES |
| Country flags | flagcdn.com, loaded **directly by the browser** (`utils/flags.ts`, CSP `img-src https://flagcdn.com`) | flagcdn terms of use (to be checked by counsel) | Lists and profiles | Every active account | Not redistributed (hotlinked) | `utils/flags.ts` | Owner | listed under LEGAL-PRIVACY and LEGAL-DPA: the user's IP address reaches a third party |
| Odds and results of the betting lab | football-data, The Odds API, OddsPapi | Research use | Betting lab | Owner only, never in any plan | Never | `docs/betting-lab.md`, `plans.ts` | Owner | `NOT_APPLICABLE` — DR-BETTING-SOURCES |
| Wikidata | Wikidata (CC0) | CC0 | 1.1 % of dates of birth; pipeline diagnostics | Every active account (with the attributes above) | Permitted (CC0) | `docs/roadmap.md` (5C.3B-S) | Engineering | only cleared source among the biographical attributes |
| Advanced metrics of seasons 2021/22 to 2023/24 (part) | Reconstructed from WhoScored (Opta) events, reserved upstream to internal, private use (1,012 of 5,854 player-season rows in 2022/23) | None | Player base and profiles for those seasons | Pro and owner (Free sees the latest season only) | Not established | `docs/roadmap.md` (5C.3B-S) | Owner + counsel | `BLOCKED` — DR-WHOSCORED-METRICS (blocks the GO) |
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
- Withholding photos or logos for customer accounts, if chosen, is a product change made in its own reviewed PR;
  this phase changes neither the catalogue nor what `/cdn` serves.
