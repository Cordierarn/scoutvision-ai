# Tessera Player Value Index (TPVI)

An index from 0 to 100, per player and per season, that measures **sporting contribution**: what a player
brings on the pitch, at equal position, placed on a scale common to all competitions and shrunk according to
playing time. It is **not** a market value, a price or a transfer estimate, and it is never expressed in euros.

Status: model `tpvi-1.0.0`, owner-only research artifact. It is not shown in the app, belongs to no customer
plan and is not connected to Recruitment. Code: `scripts/tpvi.py`, `scripts/plus_minus.py`,
`scripts/prepare_tpvi.py`. Tests: `scripts/tests/test_tpvi.py`, `scripts/tests/test_plus_minus.py`.

A hybrid of the index and the provider's match rating was studied as a challenger (`tpvi-hybrid-0.1.0`,
research only: `scripts/tpvi_hybrid.py`, `scripts/prepare_tpvi_hybrid.py`, `scripts/tests/test_tpvi_hybrid.py`).
It was **not selected**: `tpvi-1.0.0` remains the index. See
[Hybrid with the provider's rating](#hybrid-with-the-providers-rating-research-tpvi-hybrid-010).

## Data provenance

| Source | What is read | Status |
|---|---|---|
| PitchAPI, table `player_match` | per-match counts (basic and advanced statistics listed in `tpvi.py`), minutes, line-up position, heat-map role, analytics flags | used, under the provider's terms |
| PitchAPI, tables `match`, `lineup`, `event`, `shot` | match dates, starters, substitutions and red cards, shot xG: constant-line-up stints for the plus-minus | used, under the provider's terms |
| Owner configuration | declared level of each competition (1 to 4), list of regular players (`player_season` keys) | used; the level is only a shrinkage prior |
| Transfermarkt | market value, contract end, birth date and age (89 % of player-seasons take their birth date from it), height, foot; and what is derived from them: estimated value, age curves, transfer model | **excluded**: never loaded |
| WhoScored | advanced statistics, heat maps and heat-map roles rebuilt for four leagues, 2021-22 to 2023-24 | **isolated**: a match with rebuilt analytics contributes only its native basic statistics and line-up position |
| PitchAPI | provider match rating (unpublished formula), pre-computed percentiles and shrunk values (their reference populations mix restricted rows), published two-season RAPM (not point-in-time) | not an input of the index; the rating is read only by the hybrid study, as an external benchmark and a candidate second signal, and is written to no per-player file |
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

- **Provider rating.** The first comparison made here is superseded by the reproducible study in
  [Hybrid with the provider's rating](#hybrid-with-the-providers-rating-research-tpvi-hybrid-010).
- **Squads.** Next season's team strength explained by the previous one: R² 0.475 on 1,149 teams; adding the
  minutes-weighted index of the squad (as known the season before, adjusted to the arrival league): 0.508;
  the rating: 0.501; xG + xA: 0.492.
- **Careers.** Moving to a competition of a higher declared level the next season (1,556 of 19,170 players),
  ranked inside the departure competition: AUC 0.64 for the index, 0.59 for xG + xA, 0.58 for VAEP, 0.54 for
  minutes; 0.67 for the provider's rating on the rows where it exists (0.65 for the index there).
- **Goalkeepers.** See [Goalkeepers](#goalkeepers): no indicator can be validated; they are not scored.
- **Fitting choices.** Weights fitted without the team-mate centring correlate more with team strength
  (0.66 against 0.60) for a marginal gain (0.25 against 0.24); a two-season plus-minus as target, or weights
  fitted directly on next-season impact, change nothing measurable. The simplest variant is kept.
- **Age** (Wikidata subset, 2,622 scored player-seasons, not representative): mean index between 30 and 36
  across age bands, no usable pattern. No age-band validation is possible without independent birth dates.

## Hybrid with the provider's rating (research, `tpvi-hybrid-0.1.0`)

Question: does adding PitchAPI's match rating to the index improve the prediction of what a player does
**the following season**, out of time, and in particular after a change of club? The study
(`python scripts/prepare_tpvi_hybrid.py`, about four minutes, on demand) recomputes `tpvi-1.0.0` unchanged,
compares it with the candidates below and writes one aggregate report. It writes no per-player score and
never touches `public/data/lab/tpvi/`. Figures below: run of 3 December 2026.

### Decision rule, fixed before the results

The constants live in `tpvi_hybrid.py` and the verdict is computed by `selection()`, not written by hand.
The simple hybrid replaces v1.0 only if **all** of these hold:

| Criterion | Rule |
|---|---|
| Meaningful gain | Δr ≥ 0.02 with a 95 % interval above 0, on all players **and** on players who change club |
| Gain not due to the destination team | for club changers, the gain keeps a 95 % interval above 0 when next-season impact is measured against the new team-mates |
| No material deterioration | no recruitment segment loses more than 0.02 or has an interval entirely below 0 |
| Provenance | the right to redistribute what is derived from the rating is confirmed in writing |
| Coverage | the rating exists for at least 95 % of scored rows in every competition level of the last three seasons |
| Calibration | 80 % intervals no further from 80 % than v1.0's (tolerance 1 point), next-season coverage not lower by more than 2 points |

### The provider's rating

One number per player and match, on a 10-point scale. **Its formula is not published and is not controlled
by Tessera**: it can change without notice, and nothing in the archives records its version.

- **Coverage.** 63.4 % of 2,326,535 match rows carry a rating: 92.2 % in competitions with the rich
  statistics layout, 0.6 % in the reduced layout; appearances under ten minutes are rarely rated. Among the
  60,604 scored outfield player-seasons, 72.1 % have a usable season rating (rated on at least half of their
  minutes): 100 % in 2021-22 to 2023-24, then 56.4 %, 60.8 % and 61.8 % when the lower divisions enter the
  archives. By declared level: 100 %, 100 %, 85.9 % and 28.4 %; in 2024-25, 73.5 % at level 3 and 14.1 % at
  level 4. Competitions rated: 21 of 21, 28 of 28, 31 of 31, then 31 of 63, 41 of 75 and 41 of 75. Coverage
  does not depend on position (70.6 % to 73.4 %). Missingness is by competition, not by player.
- **Scale.** Among regular players the season mean is 7.04 (SD 0.30) and is the same at every level (7.05,
  7.04, 7.05, 7.01): the raw rating is relative to the match played, **not comparable between leagues**.
  Competition means range from 6.92 to 7.14 and correlate only at 0.36 with the estimated level of the
  competition. It must be standardised inside each competition and season, and the gap between leagues
  estimated separately, exactly as for the index. Done that way, league levels estimated from the rating and
  from the index agree (r 0.90 over 75 competitions).
- **Playing time.** A match rating grows with minutes played: 6.24 under 15 minutes, 6.79 between 60 and 75,
  7.07 for a full match. The season rating correlates at 0.15 with minutes (index: 0.05).
- **Result dependence.** For players on the pitch at least an hour, the rating correlates at 0.55 with the
  team's goal difference in that match: 6.51 on average in a defeat, 7.05 in a draw, 7.49 in a win.
- **Overlap with the index.** Rating and index correlate at 0.58 (0.55 to 0.61 by position); the rating
  correlates at 0.52 with xG + xA, 0.55 with goals + assists, 0.57 with action value. Between 61 % and 83 %
  of its variance (by position and statistics set, out of fold) is reproduced by the statistics v1.0 already
  reads.
- **Overlap with the training target.** Same-season impact between team-mates: rating 0.18, index 0.22;
  adding the rating to the index raises the explained variance from 4.9 % to 5.9 %. The rating is not a
  disguised copy of the target, but it carries the match result.
- **Stability.** Split-half reliability 0.45 (index 0.35); next-season correlation 0.47, 0.51 at the same
  club and 0.32 after a change of club (index 0.40, 0.46, 0.24).
- **Drift.** Weights fitted on 2021-23 to reproduce the rating from the statistics explain 78 %, 74 %, 74 %,
  73 %, 74 % and 69 % (season in progress) of its variance in the six seasons: no break in the formula is
  visible, which does not prove there was none. Season means move between 7.00 and 7.09.

### Provenance of what the study reads

| Input | Source | Use | Status |
|---|---|---|---|
| Everything `tpvi-1.0.0` reads | see [Data provenance](#data-provenance) | candidate A and half of each hybrid | unchanged |
| Match rating (`bs_rating_title`) | PitchAPI, table `player_match`, basic statistics layer | candidates B to E, audit | provider's unpublished formula; redistribution of derived values not confirmed |
| Team goals for and against in the match | PitchAPI, table `player_match` | audit of result dependence only | never a model input |
| Goalkeeper counts (saves, goals prevented, claims, punches, sweeper actions, passes, long balls) | PitchAPI, table `player_match`, basic statistics layer | goalkeeper study only | never a model input |
| Transfermarkt, WhoScored, Wikidata | – | none | excluded, as for v1.0 |

The rating belongs to the provider's basic layer: its distribution is the same in matches whose advanced
analytics are native, rebuilt by the provider or rebuilt from WhoScored (means 6.85, 6.83, 6.85), so reading
it does not bring in the isolated WhoScored-derived columns. `tpvi_hybrid.assert_lineage` allows only
the study's columns and refuses every restricted fragment; the tests check it, and check that
v1.0 itself still refuses the rating. A model output being computable does not make it cleared for resale.

### Candidates

All candidates are scored on the same rows (scored by v1.0 and rated), with the same machinery as v1.0:
standardisation inside competition, season and position; reliability from season halves with a noise
constant estimated on seasons up to the one scored; league levels from players seen in two competitions.

| | Candidate | Combination |
|---|---|---|
| A | `tpvi-1.0.0` | baseline |
| B | rating alone | standardised and shrunk like the index |
| C | simple hybrid | equal shares of the two standardised signals, nothing learned |
| D | learned hybrid | ridge weights learned on past pairs (season, following season) only; also a variant learned on same-season impact |
| E | context-aware hybrids | weights by position, by competition level, signals shrunk separately, weights learned on club changers only |

Validation is chronological: a score for season S uses only seasons up to S; learned weights use only pairs
whose outcome season is S or earlier; no normaliser sees a later season; tests check that changing later
seasons, or later ratings, leaves earlier scores unchanged. Criterion: next-season plus-minus between
team-mates, standardised by competition, for players with at least 900 minutes that season. Comparisons are
paired on the same rows, with a bootstrap by player (2,000 replicates, fixed seed), so a player's several
seasons never count as independent.

### Results, next-season impact

Common rows, seasons 2021-22 to 2025-26 as origin. r is Pearson, ρ Spearman, « top » the share of a
candidate's top decile that lands in the top decile of outcomes.

| Segment | n | A: r / ρ / top | B: r | C: r / ρ / top | C − A (95 %) |
|---|---|---|---|---|---|
| All players | 15,368 | 0.235 / 0.219 / 0.247 | 0.235 | 0.261 / 0.246 / 0.256 | +0.027 [+0.020; +0.034] |
| Same club | 11,144 | 0.271 / 0.254 / 0.273 | 0.259 | 0.295 / 0.279 / 0.287 | +0.024 [+0.016; +0.032] |
| Changed club | 4,224 | 0.136 / 0.127 / 0.166 | 0.172 | 0.172 / 0.159 / 0.178 | +0.036 [+0.023; +0.050] |
| Changed club, same competition | 1,805 | 0.150 / 0.139 / 0.217 | 0.221 | 0.212 / 0.196 / 0.228 | +0.062 [+0.040; +0.084] |
| Changed competition | 3,380 | 0.037 / 0.030 / 0.124 | 0.033 | 0.038 / 0.027 / 0.133 | +0.001 [−0.014; +0.016] |
| Changed club and competition | 2,419 | 0.118 / 0.109 / 0.153 | 0.134 | 0.138 / 0.126 / 0.161 | +0.020 [+0.003; +0.037] |
| To a stronger competition | 1,309 | 0.107 / 0.104 / 0.183 | 0.103 | 0.118 / 0.111 / 0.206 | +0.011 [−0.014; +0.036] |
| To a stronger competition, new club | 946 | 0.164 / 0.162 / 0.221 | 0.182 | 0.194 / 0.192 / 0.221 | +0.030 [+0.001; +0.057] |
| Under 900 minutes | 645 | 0.082 / 0.063 / 0.156 | 0.107 | 0.108 / 0.087 / 0.125 | +0.026 [−0.020; +0.070] |
| 1,800 minutes or more | 10,522 | 0.250 / 0.234 / 0.264 | 0.255 | 0.278 / 0.263 / 0.283 | +0.028 [+0.020; +0.037] |

- **The rating alone does not beat the index** (all players: +0.001 [−0.012; +0.014]), except for players who
  change club (+0.036 [+0.008; +0.064]).
- **The simple hybrid is better than the index, by a small margin, and worse nowhere.** The gain is
  established on all players, at the same club and after a change of club; it is not established for moves to
  another competition taken alone, for moves to a stronger competition, or under 900 minutes.
- **Learning the weights adds nothing.** On the seasons where weights can be learned (12,934 rows): C +0.020,
  learned +0.017, learned on same-season impact +0.017. Against the simple hybrid, every learned or
  context-aware variant is between −0.007 and −0.001 on all players and at most +0.005 for club changers, with
  intervals that include 0. The learned weights also drift, from (0.10; 0.24) for (index; rating) with one
  season of history to (0.16; 0.17) with five: equal shares is where they converge.
- **By position** (C − A): centre-backs +0.026, full-backs +0.042, midfielders +0.034, strikers +0.032,
  attacking midfielders and wingers +0.003 (not established). For club changers the gain is established only
  for strikers (+0.085 [+0.047; +0.123]) and centre-backs (+0.044).
- **By declared level:** +0.029, +0.020, +0.042, +0.023. **By season:** +0.062, +0.029, +0.018, +0.011
  (interval includes 0), +0.022; for club changers +0.033, +0.042, +0.024, +0.027, +0.068, established in
  two seasons of five. Never negative.
- **Moves between competitions.** A score is only meaningful across leagues once shifted by the gap between
  them: raw, the index predicts 0.05 for players who change competition; shifted to the arrival league, 0.295.
  On that level-adjusted basis the hybrid adds +0.007 [−0.007; +0.021] (changed competition), +0.023
  [+0.008; +0.039] (new club and competition), +0.024 [−0.002; +0.048] (stronger competition, 1,309 rows) and
  +0.038 [+0.008; +0.068] (stronger competition and new club, 946 rows).
- **In deployment** the rating is missing for a third of rows, where the hybrid can only fall back to v1.0.
  On all 20,481 scored pairs the gain shrinks to +0.021 [+0.015; +0.027], and to +0.027 [+0.017; +0.038] for
  the 5,872 club changers.

### What the gain is made of

- **Destination team.** Measured against the new team-mates' average (which removes the strength of the team
  a player joins), the index predicts 0.058 and the hybrid 0.071: +0.014 [+0.006; +0.021] on all players, but
  **+0.013 [−0.002; +0.027] for club changers**. The headline gain for transferred players is partly a better
  guess of how strong their next team is; what remains is not established.
- **Statistics Tessera already holds.** Replacing the rating by its reproduction from v1.0's own statistics
  gives +0.022 [+0.016; +0.029] on all players and +0.030 [+0.018; +0.042] for club changers, against +0.029
  and +0.038 with the true rating (without shrinkage). The part of the rating those statistics do not
  reproduce predicts 0.05 on its own, correlates at about 0.44 with team goal difference, and makes the
  index worse when it is the only thing added (−0.029). **Most of the rating's contribution is a different
  weighting of statistics already in the index**, not information Tessera lacks.
- **Exploratory lead, not implemented.** Weights learned to reproduce the rating (on seasons up to the one
  scored) can be applied to every row, rated or not: blended with v1.0 they give +0.022 [+0.016; +0.028] on
  all rows, +0.025 [+0.015; +0.036] for club changers and +0.020 [+0.008; +0.032] on rows that have no rating.
  This would remove the coverage problem but still learns from an unpublished formula; it was found after the
  results were seen and needs its own pre-registered validation before any use.

### Stability, calibration and the mixed index

- **Stability.** Next-season correlation of the score itself: index 0.404 (0.461 same club, 0.241 changed
  club), hybrid 0.483 (0.540, 0.318). Mean reliability 0.48 against 0.59.
- **Calibration.** Share of second-half scores inside the 80 % interval built from the first half: index
  79.8 %, rating 77.7 %, hybrid 77.3 % (75.2 % to 80.5 % by season). Share of next-season scores inside this
  season's 80 % interval: 61.5 %, 58.6 %, 58.1 %. The hybrid's intervals are slightly too narrow, and no
  interval of either model covers a change of club or of form.
- **Mixed index.** Publishing the hybrid where the rating exists and v1.0 elsewhere would put two formulas on
  one scale: within-competition spread 0.77 against 0.70, and a score that moves by more than 5 points for
  16.9 % of rated rows (median 2.2, ninth decile 6.2). Two players of the same lower division could be
  ranked by different methods depending on whether their competition is rated.

### Decision: `tpvi-1.0.0` is kept

| Criterion | Result | |
|---|---|---|
| Meaningful gain | +0.027 all players, +0.036 club changers, intervals above 0 | met |
| Gain not due to the destination team | +0.013 [−0.002; +0.027] for club changers | **not met** |
| No material deterioration | no segment below 0 | met |
| Provenance | redistribution rights of the rating not confirmed; formula unpublished | **not met** |
| Coverage | 14.1 % at the lowest level in 2024-25 (threshold 95 %) | **not met** |
| Calibration | 77.3 % for 80 % (v1.0: 79.8 %); next season 58.1 % against 61.5 % | **not met** |

The hybrid is a real but small improvement that would cost the index its independence from an unpublished
formula, its uniform coverage and part of its calibration, for a gain on transferred players that is not
established once the destination team is accounted for. No learned or context-aware variant does better
than the simple one, so added complexity is not justified either. This is a negative result and is kept as
such: the report is reproducible and the rule can be re-applied when rights, coverage or data change.

### Goalkeepers

Studied separately, with no outfield coefficient: 5,820 goalkeeper seasons, 4,860 with at least 900 minutes,
2,144 pairs of consecutive seasons (509 with a change of club). Per-90 indicators, standardised by
competition and season.

| Indicator | Split-half | Next season | Next season, new club |
|---|---|---|---|
| Goals prevented | 0.13 | 0.06 | 0.02 |
| Goals prevented per unit of shot value faced | 0.15 | 0.06 | 0.01 |
| Saves | 0.39 | 0.28 | −0.03 |
| Saves inside the box | 0.37 | 0.25 | −0.13 |
| Goals conceded | 0.38 | 0.30 | 0.12 |
| High claims | 0.47 | 0.47 | 0.37 |
| Punches | 0.36 | 0.36 | 0.32 |
| Sweeper actions | 0.59 | 0.38 | 0.18 |
| Accurate passes | 0.90 | 0.57 | 0.35 |
| Pass accuracy | 0.84 | 0.57 | 0.24 |
| Accurate long balls | 0.79 | 0.52 | 0.16 |
| Long-ball accuracy | 0.61 | 0.47 | 0.25 |
| Provider rating | 0.30 | 0.15 | 0.07 |

The only direct measure of shot stopping, goals prevented, is almost pure noise at the scale of a season
and does not follow a goalkeeper to a new club. Save and conceded-goal counts are stable only at the same
club: they describe the defence in front of the goalkeeper. Distribution and aerial indicators are stable,
but they are styles (and largely team instructions), and **none of the indicators predicts next season's
goals prevented** (0.06 at best). A goalkeeper's plus-minus cannot be separated from his team's (r 0.68 with
the team mean: he plays almost every minute), and his rating follows goals conceded (r −0.67). There is no
criterion against which a goalkeeper index could be validated. **Goalkeepers remain excluded**; a descriptive
profile (distribution, aerial control, playing time) is possible, a value index is not.

### References

Used for method only; no code, data or model was reused.

| Repository | Licence | What was taken |
|---|---|---|
| ML-KULeuven/socceraction | MIT | action-value framing (VAEP, xT) behind the action-value benchmark; it documents no out-of-time validation procedure |
| samy3v/football-market-value-prediction | none published | benchmark-first comparison of regularised linear models with boosted trees, position-specific features, residual analysis; its target is a Transfermarkt market value: nothing reusable |
| erenozden1/transfer-scout | MIT | held-out evaluation only; its target (transfer fee) and features (market value) are Transfermarkt-derived: nothing reusable |

Trendshift could not be consulted (host outside the network allowed to the working session); no other
repository was added. Boosted trees were not tried: with two inputs and correlations near 0.25, the simple
combination already equals every richer variant.

## What the index can and cannot say

It can: rank regular outfield players of the same competition and position on their season's contribution,
better than xG + xA, action value, goals + assists or minutes on every criterion tested; place players of
different competitions on one scale with a documented uncertainty; give an interval that is calibrated for
the season it describes.

It cannot: value a player in money; rate goalkeepers; rate players under 40 % of their team's minutes;
say anything about potential, age or development; separate a player from his team's context (the score
still correlates at about 0.6 with team strength, and its stability drops from 0.42 to 0.21 when the player
changes club); beat the provider's rating at predicting what a player does after a change of club (0.14
against 0.17; the difference disappears once the strength of the new team is removed); compare players of
two competitions without the level shift published with each record. Its 2021-22 to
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

`python scripts/prepare_tpvi_hybrid.py` (`npm run research:tpvi-hybrid`; on demand, outside the scheduled
workflow, about four minutes) writes `public/data/lab/tpvi-hybrid/research.json`: rating audit, candidate
comparison with intervals, goalkeeper study and the computed decision. Aggregates only, no player record.

Files hold identifiers only. Two runs on the same archives give byte-identical files. A change of method
changes `MODEL_VERSION`. The files sit under `/data/lab`, which the server gives to the owner only, in
every mode and for every plan (`server/entitlements/gate.test.ts`).

## Recruitment readiness

Status: **not ready for integration**. Recruitment stays as it is (owner-only, frozen behind the
`transfermarkt` gate); nothing below is built.

What a validated index could support, and with which output:

| Use | Output to use | Condition |
|---|---|---|
| Player discovery in one competition | index and interval, filtered on `quality` and minutes | available now for outfield players |
| Performance ranking | index with its 80 % interval; two players whose intervals overlap are not ranked | available now |
| Tactical comparison | index next to the existing role indices; the index says how much, the roles say how | the index does not replace role fit |
| Cross-league scouting | within-competition score shifted to the **arrival** competition, with the uncertainty of the level gap | never the raw score; gaps to lower divisions rest on few links |
| Overlooked players | high index in a low-level competition, or high index with few minutes | the weakest use: prediction after a move to a stronger competition is 0.19 on 1,309 cases |

Technical plan, in order:

1. A catalogue feature of its own (`server/entitlements/plans.ts`) with its own `rights` key for PitchAPI,
   and a server rule that delivers the per-season files only to accounts holding it; `ENTITLEMENTS_VERSION`
   incremented. The index must not inherit the `transfermarkt` gate nor travel through Recruitment's files.
2. Files stay precomputed by `prepare_tpvi.py`; the browser displays, it does not compute. The arrival-level
   projection is precomputed per target competition, not derived in the client.
3. Display: a 0 to 100 score with its interval and quality flag, « N/D » for goalkeepers and players under
   the minutes floor, the provisional mark for the season in progress. No currency, no fee, no « value » in
   the monetary sense: a transfer fee would need a separately validated monetary model.
4. A validation page generated from `validation.json`, shown with the index.

Blocking before any commercial use:

1. Written confirmation of the right to resell what is derived from PitchAPI data (and of its upstream).
2. Transferred players: the index predicts 0.13 after a change of club. The hybrid does not solve this once
   the destination team is accounted for; the lead on rating-derived weights needs its own validation.
3. Goalkeepers: explicit exclusion in the product (no value index can be validated).
4. Independent birth dates if age or a potential component is wanted: none is available without Transfermarkt.
5. A model-validation decision by the owner on this report.
