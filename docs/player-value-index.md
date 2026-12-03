# Tessera Player Value Index (TPVI)

An index from 0 to 100, per player and per season, that measures **sporting contribution**: what a player
brings on the pitch, at equal position, placed on a scale common to all competitions and shrunk according to
playing time. It is **not** a market value, a price or a transfer estimate, and it is never expressed in euros.

Status: model `tpvi-1.0.0`, owner-only research artifact. It is not shown in the app, belongs to no customer
plan and is not connected to Recruitment. Code: `scripts/tpvi.py`, `scripts/plus_minus.py`,
`scripts/prepare_tpvi.py`. Tests: `scripts/tests/test_tpvi.py`, `scripts/tests/test_plus_minus.py`.

## Data provenance

| Source | What is read | Status |
|---|---|---|
| PitchAPI, table `player_match` | per-match counts (basic and advanced statistics listed in `tpvi.py`), minutes, line-up position, heat-map role, analytics flags | used, under the provider's terms |
| PitchAPI, tables `match`, `lineup`, `event`, `shot` | match dates, starters, substitutions and red cards, shot xG: constant-line-up stints for the plus-minus | used, under the provider's terms |
| Owner configuration | declared level of each competition (1 to 4), list of regular players (`player_season` keys) | used; the level is only a shrinkage prior |
| Transfermarkt | market value, contract end, birth date and age (89 % of player-seasons take their birth date from it), height, foot; and what is derived from them: estimated value, age curves, transfer model | **excluded**: never loaded |
| WhoScored | advanced statistics, heat maps and heat-map roles rebuilt for four leagues, 2021-22 to 2023-24 | **isolated**: a match with rebuilt analytics contributes only its native basic statistics and line-up position |
| PitchAPI | provider match rating (unpublished formula), pre-computed percentiles and shrunk values (their reference populations mix restricted rows), published two-season RAPM (not point-in-time) | not an input; the rating is kept as an external benchmark |
| Wikidata | birth date (4.5 % of player-seasons) | not an input: coverage too low for a potential component; used once for an age diagnostic |

The lineage is enforced in code, not by convention: `prepare_tpvi.py` loads only the columns of
`tpvi.TABLE_COLUMNS`, `tpvi.assert_lineage` refuses any column outside the allow-list or whose name carries
a restricted fragment, and the tests check that restricted columns in the input change nothing and that the
three modules never import the Transfermarkt-based models.

Using a source in the model does not settle the right to resell what is derived from it: PitchAPI's terms
were read (commercial use and derived works allowed) but name no upstream; this remains a legal check before
any commercial use.

## Method

Everything is computed per season with an **expanding window**: the parameters of season S use seasons ≤ S
only, so a past season does not change when a new one arrives.

1. **Statistics per 90 minutes**, rebuilt from the matches (never from pre-computed values), standardised
   within competition, season and position group (centre-backs, full-backs, midfielders, attacking
   midfielders and wingers, strikers). Three statistic sets, the richest available being used:
   `full` (31 basic + 44 native advanced statistics), `basic` (51 basic statistics, rich provider layout),
   `core` (31 basic statistics). A set needs ≥ 50 % of the player's minutes; a position group needs
   ≥ 8 players in the competition.
2. **Weights: a statistical plus-minus.** For each set and position group, a ridge regression predicts the
   season's regularised plus-minus (non-penalty xG difference per 90 with the player on the pitch,
   `plus_minus.py`) from the standardised statistics. It is fitted on **deviations between team-mates**, so
   that weights do not learn team strength; the penalty is chosen by cross-validation grouped by
   competition-season. No weight is set by hand.
3. **Reliability.** The score is recomputed on odd and even matches; the variance of the difference gives a
   noise constant ν per set and position group. The signal share of a score on m minutes is
   r = τ² / (τ² + ν / m), τ² being the true variance of the group.
4. **League level.** Players seen in two competitions (same season, or consecutive seasons) give
   differences of scores; a weighted least-squares fit gives each competition a level in true standard
   deviations, shrunk towards the mean of its declared level (prior variance estimated from the data),
   anchored on the mean of the five reference leagues. A competition whose level is known to worse than
   1 SD is not ranked.
5. **Index.** Player level x = r · z / τ + league level; **index = 60 + 10 · x**, bounded to [0, 100]:
   60 is the average regular of the five reference leagues, 10 points are one true standard deviation
   between regulars of the same competition. The scale is a display convention, not an estimated
   parameter. The 80 % interval is x ± 1.28 · √((1 − r) + SE²(level)). A player with several teams or
   competitions in a season has one record, combined by minutes.

### Components published with each record

| Field | Meaning |
|---|---|
| `performance` | rank from 0 to 100 of the unshrunk score within the competition, at equal position |
| `league` | level of the competition on the index scale |
| `reliability` | signal share r of the score given playing time (0 to 1) |
| `confidence` | share of variance resolved, league-level uncertainty included (0 to 1) |
| `potential` | always `null` in v1: there is no independent age data |
| `quality`, `reason`, `flags` | `ok`, `limited` (basic statistics only or reliability < 0.5), `provisional` (season in progress), `not_scored` with its reason |

Components are not added with chosen weights: reliability multiplies the performance score and the league
level is added, both estimated. Playing time has no direct weight: tested as a statistic, it predicts
nothing (see below).

## Coverage

Population: the app's regular players (≥ 40 % of their team's minutes). Run of 3 December 2026.

| Season | Player-seasons | Scored | `full` | `basic` | Not scored: goalkeepers | Not scored: other | Competitions |
|---|---|---|---|---|---|---|---|
| 2021-22 | 4,945 | 4,248 | 1,339 | 2,909 | 423 | 274 (league not ranked) | 23 |
| 2022-23 | 6,076 | 5,529 | 2,103 | 3,426 | 520 | 27 | 29 |
| 2023-24 | 6,855 | 6,274 | 2,172 | 4,102 | 576 | 5 | 31 |
| 2024-25 | 12,641 | 11,517 | 11,175 | 342 | 1,112 | 12 | 64 |
| 2025-26 | 15,077 | 13,758 | 13,370 | 388 | 1,314 | 5 | 75 |
| 2026-27 (provisional, cut-off 30 Nov 2026) | 15,384 | 13,968 | 13,872 | 96 | 1,330 | 86 | 75 |

60,978 player-seasons, 55,294 scored. In 2025-26 the index runs from 5 to 83 (median 36: most covered
competitions are lower divisions); in the five reference leagues its mean is 59 and its standard deviation
8, with an 80 % interval 15 points wide on average.

## Validation

Chronological throughout. Regenerated at every run in `public/data/lab/tpvi/validation.json`
(`tpvi.validate`); figures below from the run of 3 December 2026. The criterion is a plus-minus the player
obtained with ≥ 900 minutes on the pitch; it is noisy and tied to the team, which caps every correlation.

**1. Same-season impact, parameters fitted on earlier seasons only** (44,237 outfield rows, 2022-23 to 2026-27).

| Measure | Correlation with plus-minus | Between team-mates only |
|---|---|---|
| TPVI score | 0.48 | 0.25 |
| xG + xA per 90 | 0.30 | 0.12 |
| Action value (VAEP) per 90 | 0.23 | 0.08 |
| Goals + assists per 90 | 0.22 | 0.08 |
| Minutes played | 0.10 | 0.05 |

**2. Next season's impact** (index of season S against the plus-minus of S+1).

| Players | n | TPVI | xG + xA | VAEP | Goals + assists | Minutes |
|---|---|---|---|---|---|---|
| All | 20,481 | 0.24 | 0.17 | 0.15 | 0.14 | 0.03 |
| Same club | 14,609 | 0.28 | 0.19 | 0.17 | 0.16 | 0.01 |
| Changed club | 5,872 | 0.13 | 0.11 | 0.08 | 0.08 | 0.05 |
| Changed club, same competition | 2,856 | 0.16 | 0.10 | 0.10 | 0.10 | 0.06 |

By position: 0.19 (strikers) to 0.26 (centre-backs). By declared level: 0.30, 0.23, 0.25, 0.21. By minutes:
0.08 under 900 minutes, 0.21, 0.25, then 0.27 above 2,700. `full` 0.24, `basic` 0.23. By season: 0.21 to 0.25.

**3. Stability from one season to the next** (within-competition score): 0.42 for players who stay, 0.21 for
those who change club. xG + xA is more stable (0.47 and 0.27), VAEP similar (0.35 and 0.25). On the index
scale, league level included: 0.77.

**4. Uncertainty.** One half of a season predicts the other with the parameters of earlier seasons: the
50 %, 80 % and 95 % intervals contain 49.2 %, 78.5 % and 93.1 % of 104,586 half-seasons. The interval
describes the season's level, not the future: 64 % of next-season values fall inside the 80 % interval.

**5. League levels**, tested on 4,953 players who change competition, with levels estimated without the
arrival season: predicting the score in the new competition gives r = 0.07 without adjustment, 0.28 with the
means of the declared levels, 0.31 with the estimated levels (weighted RMSE 1.65, 1.53, 1.51). The estimated
gaps are too wide for actual movers (those who move up do 0.45 SD better than predicted, those who move down
0.19 SD worse), which mixes selection (clubs recruit on more than statistics) and over-estimation. Rank
correlation with the declared level: −0.79; level means 0.03, −1.56, −2.44, −2.98 SD.

**6. Missing statistics.** On rows that have both, the `basic` and `full` scores correlate at 0.66: they are
two estimates of the same quantity, with similar predictive value, but not interchangeable player by player.

**7. Historical consistency.** A season scored with its own parameters against the same season scored with
the latest parameters: 0.75 (2021-22), 0.87, 0.94, 0.98, 1.00. Early seasons rest on few rows.

### One-off analyses (3 December 2026, not regenerated)

- **Provider rating** (never an input). Next-season impact, rows where the rating exists: all players TPVI
  0.24, rating 0.23; same club 0.27 against 0.26; changed club 0.14 against **0.17**; changed club in the
  same competition 0.15 against **0.22**; controlling for the new team's strength 0.05 against 0.07.
  Same-season impact: 0.50 against 0.42. **For players who change club, the index does not beat the
  provider's rating.** The two correlate at 0.53; their plain average does better than either overall (0.26).
- **Squads.** Next season's team strength explained by the previous one: R² 0.475 on 1,149 teams; adding the
  minutes-weighted index of the squad (as known the season before, adjusted to the arrival league): 0.508;
  the rating: 0.501; xG + xA: 0.492.
- **Careers.** Moving to a competition of a higher declared level the next season (1,556 of 19,170 players),
  ranked inside the departure competition: AUC 0.64 for the index, 0.59 for xG + xA, 0.58 for VAEP, 0.54 for
  minutes; 0.67 for the provider's rating on the rows where it exists (0.65 for the index there).
- **Goalkeepers.** Goals prevented per 90 has a split-half reliability of 0.03 and a year-to-year
  correlation of 0.05: there is nothing to index. Goalkeepers are not scored.
- **Fitting choices.** Weights fitted without the team-mate centring correlate more with team strength
  (0.66 against 0.60) for a marginal gain (0.25 against 0.24); a two-season plus-minus as target, or weights
  fitted directly on next-season impact, change nothing measurable. The simplest variant is kept.
- **Age** (Wikidata subset, 2,622 scored player-seasons, not representative): mean index between 30 and 36
  across age bands, no usable pattern. No age-band validation is possible without independent birth dates.

## What the index can and cannot say

It can: rank regular outfield players of the same competition and position on their season's contribution,
better than xG + xA, action value, goals + assists or minutes on every criterion tested; place players of
different competitions on one scale with a documented uncertainty; give an interval that is calibrated for
the season it describes.

It cannot: value a player in money; rate goalkeepers; rate players under 40 % of their team's minutes;
say anything about potential, age or development; separate a player from his team's context (the score
still correlates at about 0.6 with team strength, and its stability drops from 0.42 to 0.21 when the player
changes club); beat the provider's rating at predicting what a player does after a transfer. Its 2021-22 to
2023-24 scores mostly rest on basic statistics and on weights fitted on few rows: comparisons across those
seasons are weaker than within 2024-25 and later. League gaps assume the same spread of true level in every
competition.

## Artifacts

`python scripts/prepare_tpvi.py` (after `prepare_data.py`; about 100 s) writes, under `public/data/lab/tpvi/`:

| File | Content |
|---|---|
| `index.json` | model version, scale, seasons (counts, cut-off, provisional flag), sources used and excluded |
| `<season>.json` | one record per player (`player_id`, `season`, `cutoff`, `index`, `low`, `high`, components, `quality`, `flags`, `model`) and the parameters that produced it (weights, penalties, noise constants, league levels) |
| `validation.json` | the validation above |

Files hold identifiers only. Two runs on the same archives give byte-identical files. A change of method
changes `MODEL_VERSION`. The files sit under `/data/lab`, which the server gives to the owner only, in
every mode and for every plan (`server/entitlements/gate.test.ts`).

## Before any use in Recruitment

1. Written confirmation of the right to resell what is derived from PitchAPI data (and of its upstream).
2. A decision on the provider's rating: accepting an unpublished formula as a component would close the gap
   on transferred players, at the cost of transparency.
3. A measure of sporting value for goalkeepers, or their explicit exclusion in the product.
4. Independent birth dates if a potential component is wanted.
5. A separate catalogue feature and server rule: the index must not inherit the `transfermarkt` gate of the
   current Recruitment, nor be delivered through its files.
