# Phase 5G — coverage, quality and freshness report

Date: 2026-12-09. Real data only: the private release pulled with `npm run data:pull` (`generatedAt`
2026-11-06T17:54:18Z, the latest one published, see [finding F1](final-report.md#findings)) and live calls to the
sources. Aggregates only: no name, no value of an individual player. Every figure below is reproduced by the
commands of the [runbook](runbook.md); the JSON reports land in `.research/sources/` (ignored by Git).

## 1. Baseline of the current release

`python3 -m sources baseline` (scripts directory).

| Season | Rows (player × club) | Players | Clubs | Competitions | Columns |
|---|---:|---:|---:|---:|---:|
| 2021-22 | 5,799 | 4,945 | 374 | 23 | 199 |
| 2022-23 | 6,981 | 6,076 | 470 | 29 | 199 |
| 2023-24 | 7,760 | 6,855 | 536 | 31 | 199 |
| 2024-25 | 13,677 | 12,641 | 1,016 | 64 | 199 |
| 2025-26 | 16,198 | 15,077 | 1,225 | 75 | 199 |
| 2026-27 | 16,382 | 15,364 | 1,226 | 75 | 199 |

Non-null counts of the fields that phase 5G looks at (rows):

| Season | `xG per 90` | `VAEP per 90` | `Birth date` | `Height` | `Market value` |
|---|---:|---:|---:|---:|---:|
| 2021-22 | 5,692 | 2,932 | 5,434 | 3,495 | 0 |
| 2022-23 | 6,911 | 3,650 | 6,540 | 4,501 | 0 |
| 2023-24 | 7,636 | 3,697 | 7,386 | 5,610 | 0 |
| 2024-25 | 13,533 | 13,299 | 12,420 | 9,651 | 0 |
| 2025-26 | 15,733 | 15,803 | 15,032 | 12,416 | 0 |
| 2026-27 | 15,685 | 16,343 | 15,852 | 14,661 | 14,625 |

Files under `public/data`: players 6, teams 6, shots 297, lineups 297, heatmaps 251, networks 252, small samples 2,
models 3, forecast 24 + `forecast.json`, lab 16, `market.json`, `index.json` (about 555 MB, of which shots 292 MB).
`Market value` exists only for the latest season (snapshot), as documented in phase 5F.

## 2. PitchAPI adapter in shadow mode (dual read)

`TESSERA_SOURCES=shadow python3 -m sources shadow …`. Side A = the release; side B = the new adapter, read live on
the **same matches** as the release, aggregated with the pipeline's own rules (one row per player × club, eligible
from 40 % of the club's possible minutes, minutes from `/players` and, when missing, from the analytics).

| Competition · season | Kind | Rows A / B / common | Minutes | Goals | Assists | Starts | Apps | xG (±0.005) | Shots common | Shot xG off > 0.01 | Shot x/y off > 0.005 | Critical |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| ENG 2025-26 | closed league season | 263 / 263 / 263 | 100 % | 100 % | 100 % | 100 % | 100 % | 100 % | 9,543 / 9,543 | 0 | 0 | none |
| UCL 2025-26 | closed cup season | 471 / 471 / 471 | 100 % | 100 % | 100 % | 100 % | 100 % | 100 % | 5,161 / 5,161 | 0 | 0 | none |
| NOR 2026 | calendar-year league | 196 / 196 / 196 | 100 % | 100 % | 100 % | 100 % | 100 % | 100 % | 4,587 / 4,587 | 0 | 0 | none |
| ENG 2026-27 | season in progress | 245 / 245 / 245 | 91.0 % | 100 % | 100 % | 100 % | 100 % | 84.3 % | 2,476 / 2,476 | 52 | 61 | explained (below) |

Ranks: Spearman of the raw per-90 values (release totals ÷ minutes against adapter totals ÷ minutes, players with
at least 450 minutes on both sides) is 1.000 for goals and 0.999 to 1.000 for xG in all four. The delivered per-90
values are smoothed by the pipeline (shrinkage towards a prior), so their rank correlation with raw values is lower
(goals 0.74 to 0.92) **by design**; it is identical whichever side feeds the pipeline, since the inputs are equal.
Percentiles are computed by role × level × season on those smoothed values: with identical inputs, percentiles,
role indices, similarity, the prospect hunter and the models are unchanged, which is why phase 5G does not
recompute them.

Units: shots are in metres on a 105 × 68 pitch in the API and normalised to 0-1 in the release (x/105, y/68); the
adapter keeps both (`x`, `y`, `x_norm`, `y_norm`). Lineup positions are pitch fractions on both sides. Missing values
stay `None`: 829 to 3,701 player × match rows per competition have no minutes (unused substitutes) and are counted
as null, never as zero; xGOT is null for the same 11 to 34 shots on both sides; bench players have no pitch slot.

### Divergences and their explanation

| # | Divergence | Cause | Evidence | Critical? |
|---|---|---|---|---|
| D1 | ENG 2026-27: minutes equal for 91.0 % of rows (MAE 0.4 min) | The release applied the pipeline fallback (analytics minutes, added time included) to 31 player × match rows whose `/players` minutes were missing when collected; PitchAPI has since filled them. 3 rows were revised after the release | Against the private raw archive used by the release: 3,569 of 3,600 player × match rows equal to the live API, the 31 others are exactly the fallback rows; release equal to raw + fallback for 242 of 245 rows | No: provider backfill on a stale release (F1) |
| D2 | ENG 2026-27: 52 shot xG and 61 shot coordinates changed, xG within ±0.005 for 84.3 % of rows | All in 4 matches of 2026-10-10, revised by the provider after the release | Same shot ids on both sides; no difference in any other match | No: provider revision |
| D3 | 209 to 653 adapter rows per competition not in the release | Below the eligibility threshold (40 % of possible minutes); the release puts them in the small-samples files | 0 eligible row on one side only, in all four | No: same rule |
| D4 | Delivered per-90 ranks differ from raw ranks | Pipeline smoothing, documented in docs/methodology.md | Raw ranks: Spearman 1.000 | No: model, not data |
| — | Adapter against the frozen raw of a closed season (ENG 2025-26) | — | 15,193 of 15,193 player × match rows identical | — |

No critical divergence is unexplained.

## 3. Reconciliation with openfootball (CC0)

`TESSERA_SOURCES=shadow python3 -m sources reconcile …`. Clubs are linked by votes on the same-day fixtures; no value
is ever replaced.

| Competition · season | State | Matches primary / openfootball | Compared | Finished, both sides | Clubs linked | Issues |
|---|---|---|---:|---:|---:|---|
| ENG 2025-26 | `ok` | 380 / 380 | 380 | 380 | 20 / 20 | none |
| ESP 2025-26 | `ok` | 380 / 380 | 380 | 380 | 20 / 20 | none |
| ENG 2026-27 | `degraded` | 140 / 380 | 380 | 50 | 20 / 20 | 90 results missing in openfootball, 21 date differences (rescheduled matches), 240 fixtures not yet in the primary list (the API lists played matches) |

The degraded state is the intended behaviour: openfootball lags the season in progress, and the report says so
instead of falling back.

## 4. Wikidata identity prototype (CC0)

`TESSERA_SOURCES=shadow python3 -m sources wikidata --competition ENG --season 2026-27`. 245 players; two-step
SPARQL (QID by label, then facts by QID).

| Measure | Value |
|---|---:|
| Players with an accepted link (name + club, high confidence) | 158 (64.5 %) |
| Candidate links rejected (homonyms without club evidence) | 122 |
| Players without any candidate | 15 |
| Links in review (collision or medium confidence) | 0 |
| Date of birth available on accepted links | 153 |
| … with at least one statement reference | 144 |
| … equal to the current value (Transfermarkt-derived, owner-only) | 153 of 153 |
| Height available / exactly equal / within ±3 cm | 157 / 110 / 148 |
| Height conflicts (4 to 9 cm) | 9, recorded, never applied silently |
| Preferred foot (P552) available | 0 |

Reading: on this sample Wikidata could replace about 60 % of the dates of birth with referenced CC0 facts, without
a single disagreement; heights need the conflict rule; the preferred foot is not covered and stays Transfermarkt
(owner-only) or unknown.

## 5. Pappalardo historical import (CC BY 4.0, not verified)

`TESSERA_SOURCES=shadow python3 -m sources pappalardo`: 4 files (matches, teams, competitions, players; 2.4 MB),
MD5 equal to the figshare values, kept in `.cache/sources/historical/pappalardo/v5`. 1,941 matches: England,
France, Italy and Spain 380 each, Germany 306, Euro 2016 51, World Cup 2018 64; dates 2016-06-10 to 2018-07-15.
Every record carries `historical: true` and the dataset id; mixing it with current records raises an error. The
figshare API returned `license: null` for every item: see the registry.

## 6. Freshness and quota

| Source | Latest data | Note |
|---|---|---|
| Release used by production | 2026-11-06 | Release online on 2026-12-09; the data workflow was then failing (F1, fixed on 2026-12-21) |
| PitchAPI live | matches finished up to 2026-12-06 | 50 ENG and 32 NOR matches newer than the release |
| openfootball | season 2026-27 behind PitchAPI | reconciliation state `degraded` |
| Private PitchApi-big-5 archive | 2026-12-07 | collected, not yet prepared for Tessera |

PitchAPI calls of the phase: 3,281 live calls, all answered 200 (no 429, no retry, no error in the adapter
counters), recorded once each in the raw zone (20 MB with Wikidata and openfootball); the free plan allows 15,000
per day (alert at 80 %, stop at 95 % in the adapter). Every replay of the comparisons above was served from the raw
zone without a new call.
