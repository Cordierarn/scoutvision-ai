# Methodology

Indicators are built by `scripts/prepare_data.py` (models in `scripts/models.py`, NumPy only) or
taken from the PitchApi-big-5 analyses in `global.tar/reports/`. Recruitment and the transfer
projection have their own page: [recruitment-model.md](recruitment-model.md). Tactical roles:
[tactical-roles.md](tactical-roles.md).

Every index and projection below is a scouting aid. None of them is a verdict on a player.

## Shrunk per-90 metrics and percentiles

- Per-90 metrics are PitchAPI's **shrunk** per-90 values (pulled towards the role average when
  minutes are low).
- Each metric `X` has a percentile `X pct` (0-100) among players of the same role (GK, CB, FB,
  WB, DM, CM, AM, W, ST) and the same competition level. Role scores, the Gem Hunter thresholds
  and the radars all use these percentiles. Since the P4 work the radar of each position family
  also carries one possession-value axis already computed by the pipeline (`utils/positionMetrics.ts`):
  xT per 90 for full-backs, attacking midfielders and wingers, VAEP per 90 for midfielders and
  strikers, VAEP defensive per 90 for centre-backs, none for goalkeepers. The comparison's default
  axes and the profile's strengths and limits follow the same lists; no model was added or changed.
- A percentile ranks the value, not its quality: for metrics where less is better (losses of
  possession, fouls…) the role indices count 100 − percentile.
- Only players with at least 40% of their team's minutes are included (PitchAPI `player_season`
  threshold).

## Reliability of per-90 metrics and small samples (`scripts/reliability.py`)

PitchAPI shrinks each per-90 value with one constant per metric, the same for every competition
and season: `shrunk = (raw × minutes + prior × k) / (minutes + k)`, prior = role average. This is
empirical Bayes, so the share of signal in a value observed over m minutes is `R = m / (m + k)`.

- **Calibration.** Each player season is split into odd and even matches (`player_match`). The
  correlation between the two halves, within the same role and competition, is the observed reliability
  of half a season. k is fitted per metric so that m / (m + k) reproduces it, by weighted least squares
  over minute bins. On 174 competition-seasons the mean absolute gap between predicted and observed
  reliability is about 0.02. PitchAPI's own constants are close overall, but off by 0.1 to 0.2 on some
  metrics, in both directions; the recalibrated k is used.
- **Minutes needed.** The time to reach R = 0.7 ranges from about 300 minutes (crosses, passes)
  to about 2 100 for xG per 90 (23 full matches) and more than a season for goals or assists per 90.
- **Interval.** The true spread between players of a role is the covariance of the two halves. A value
  carries a 90 % interval of ± 1.645 × true SD × √(1 − R).
- **Player card.** Under the percentiles, the panel lists the radar's per-90 metrics by reliability
  level, from the player's minutes. Each row tooltip gives the reliability, the interval and the full
  matches needed. Rates (%, PAdj) are not modelled: they need a binomial model on attempts.
- **Small samples** (Gem Hunter › Petits temps de jeu). Players below PitchAPI's threshold (40 % of
  their team's minutes) are rebuilt from `player_match`, from 4 matches and 180 minutes, for the two
  latest seasons. Each per-90 value is shrunk like PitchAPI's (role prior, PitchAPI's k), so it is
  comparable with the base. Its percentile, and the percentiles of its interval bounds, are computed
  among qualified players of the same season, tier and role, the grouping of the app's percentiles.
  These recomputed percentiles sit about 2 to 3 points from PitchAPI's on qualified players. Only the
  per-90 metrics of each position's comparison list are published (`small_samples/{season}.json`).
  The « Prudent » sort ranks players by the lower bound of the interval.

## Similar players

- Score between a reference and a candidate: for each metric of the position's fixed list
  (`SIMILARITY_METRICS`, 12 metrics), `delta = |P_ref − P_candidate|` on the pipeline percentiles;
  similarity = 100 − mean(delta) over the metrics available for both players. The "why similar"
  panel and the radar read exactly these components (`utils/similarity.ts`).
- A missing metric is ignored and the mean is renormalised; below 8 comparable metrics out of 12
  there is no score (measured on 2025-26 and 2026-27, coverage is 12, 11 or 9 for more than 99 %
  of outfield players; the exceptions are strikers at 7 and goalkeepers at 5-6).
- Dimensions (`SQUAD_DIMENSIONS`), role indices and team context are shown side by side as
  explanations; none of them enters the score. Components are declarative so that future metrics
  are added without changing the computation.
- Historical "statistical twins" are not part of the page: the laboratory experiment
  ([laboratory](laboratory.md), *Statistical twins*) is rated **partial** (on par with the age
  curves for under-23s, not better overall) and only its aggregate result is stored.

## Minutes threshold during a season in progress

The Gem Hunter (500 min) and Similar players (900 min) use full-season minutes thresholds. While
the loaded season is in progress, the default threshold is the full-season value multiplied by the
share of the season already played (`utils/seasonProgress.ts`), rounded to 10 minutes, never
below 90: a player who started every round played so far is not excluded. The share is measured
on matches when the competition has a plausible round-robin calendar (8 to 24 teams, matches
played by the most advanced team over 2 × (teams − 1)); without a competition filter it is the
median over the measurable leagues; otherwise it is the elapsed time of the season window. The
adjusted value is labelled in the interface ("ajusté à la saison"), can be changed, and a
threshold typed by the user is never overwritten. Thresholds used as signals (for example the
"few minutes" flag of recruitment) are unchanged.

## Team analysis

- Team ranks: one function for the team page and Recruitment, `teamRank` (`utils/recruitment.ts`),
  read through the `TEAM_METRICS` registry (`utils/teamMetrics.ts`). Cohort = teams of the same
  competition and season. Mid-rank convention: share of the cohort below, ties counted for half,
  the team included; the leader of n teams is at 100 − 50/n (97.2 of 18), the last at 50/n. A
  missing value (`null`, `""`, `NaN`) has no rank, is shown "N/D" and stays out of the cohort.
- Header totals come from team_season (`Goals per 90 × Matches`), never from the sum of the players
  in the data, who are filtered by playing time (median 12 per team).
- Own goals: in the shot files an own goal belongs to the player who scores it, i.e. to the team
  that concedes. It is credited to the opponent, listed apart, and kept out of xG, shots on target,
  conversion and the shot map (`utils/teamShots.ts`). Measured on one Ligue 1 club in 2025-26: 32 goals
  for (31 from shots, 1 own goal), as in team_season; the former count was 34. Shots against = shots of the other team
  in the team's matches. Known limit: a match where the team has no shot at all is not in the shot
  file under its name, so the opponent's shots of that match are missing from "shots against"; the
  published data has no list of played matches (5 such matches of 10,826 in 2025-26).
- Formations: most used first. A slot without coordinates (`x = y = 0` in the files) is not placed
  and marks the formation incomplete; when a formation has more than 11 slots, slots at exactly the
  same coordinates (two position_id grids) are merged (`utils/teamLineups.ts`). Position held = read
  from the formation string (lines by depth, then left to right): it differs from the player's
  registered position family in 8.8 % of starters in 2025-26 (2.7 % by line), against 20 % and 7 %
  with the slot geometry alone. "Out of position" is shown only two lines apart or more (34 of 6,625).
- Style reliability: measured on 1,286 complete league team-seasons (≥ 20 matches, match-level
  team data of the PitchAPI cache, existing centroids unchanged). Style of the first N matches = the
  final style in 30 % of cases after 1 match, 48 % after 3, 55 % after 5, 64 % after 8, 66 % after 10,
  74 % after 15, 80 % after 20 (most frequent style: 23.5 %). The style is not named below 5 matches,
  shown as a trend from 5 to 9 and as the observed style from 10. Between two complete seasons, 47 %
  of clubs change style. Style map: PC1 63.9 % and PC2 24.2 % of the variance (88 %, data of 2026-10-30, 2,328 team-seasons), one point per
  team-season.
- Pass network (`utils/passNetwork.ts`): PitchAPI builds one network per match on the starting
  eleven, up to the first substitution (players who come on are never in it). The season file
  keeps, per team, the number of matches with a network, each player's mean position (mean of
  the match means), matches, passes given and received, and per link the summed passes and the
  matches where it appears. The app makes links undirected (both directions added) and reports
  every "per match" value to the team's matches with a network, so two teams read on the same
  base; a pair that only played together half the season is therefore diluted, on purpose.
  Default view: players in at least 50 % of the matches and links of at least 2 passes per
  match; a link is shown only when both players are. Node size = passes given + received per
  match (square-root scale), stroke width = passes per match, both relative to what is shown.
  Coordinates: `avg_x` is in metres from the own goal, `avg_y` in metres from the attacker's
  right touchline (checked against the lineups: correlation −0.83 with `pitch_y`, 2025-26
  Ligue 1); the pipeline normalises both to the lineup frame (0–1, y from the left).
- Depth (`slotDepth`): starter, backup and third option of each slot of the formation, with the
  signals Recruitment already uses (no backup, rotation, contract ≤ 12 months, age decline, no
  regular player). No need level: that stays in `slotNeeds`, which now reads `slotDepth` (identical
  output on 1,356 teams and 14,905 slots of 2025-26 and 2026-27).

## Indicators

| Indicator | Where | Method |
|---|---|---|
| **RAPM** (attack, defence, net) | player card, report | regularized plus-minus in xG/90 from the pipeline (two-season window, European leagues); percentile within the league; league reliability shown when the pipeline could measure it (not shown for a league with too few players in both halves of the split), defence is often unreliable |
| **Finishing skill** | player card, report | pipeline player effect, shrunk: goals above xG per 100 shots over the career (not raw goals − xG, too noisy) |
| **Pass share / relay role** | player card | pass network until the first substitution: share of the team's passes, mean betweenness; percentiles by role and level |
| **Team playing style** | tactics tab, player card | k-means (6 styles) on possession, territory, PPDA, line height, directness, build-up, fitted on all team-seasons; map on the first two PCA axes (87% of variance) |
| **Development** | player card, report | one-season change of role percentiles: regression to the mean (β ≈ −0.5) separated from the age effect; one-year projection |
| **Estimated value** | player card, Gem Hunter | ridge on log10(Transfermarkt value), out-of-fold predictions (R² ≈ 0.70, typical error ×1.7); current season only |

### Development

Age curves per role and metric (`public/data/models/age_curves.json`): regression-to-the-mean
coefficient and age effect, in percentile points per season. The one-year projection applies
both; the two effects are estimated separately so that a young player's expected progression is
not confused with a return to the average after an unusual season.

### Reliability shown in the app

The player card states the reliability of each indicator independently of the season: pass
network from 5 matches, RAPM percentile from 600 minutes over two seasons, finishing measured over
the career (estimate pulled towards the average under 50 shots).

## Forecasting

| Indicator | Where | Method |
|---|---|---|
| **Forecasts** | Forecasts page | leagues: pipeline `forecast` model (xG attack/defence strengths, home advantage). European cups (UCL, UEL, UECL): pipeline `forecast` model as well (current data). Fallback when the pipeline does not cover the cups: joint all-competition Poisson model in `scripts/models.py` (league level + team deviation, linked through cup matches, Dixon-Coles) |
| **Season outlook & match leverage** | Forecasts page | 20,000 simulations of the remaining fixtures (pipeline 1-X-2 probabilities): P(title), P(top 4), P(bottom 3); leverage of a match = change in P(objective) between a win and a loss (Serie A study, 2026) |
| **Model vs market** | Forecasts page | reference result of the research benchmark (`docs/forecast-research.md`): frozen walk-forward predictions vs margin-free Pinnacle closing odds (power de-vig), paired log-loss with a block-bootstrap 90 % interval, optimal weight in a logarithmic pool, divergence buckets. 2025-26 (8,256 matches): ScoutVision reproduced 1.0129 vs closing 1.0005, delta +0.0160 [+0.0132; +0.0190], weight 0: the closing market stays more accurate than the sports models tested; large model-market gaps are mostly model noise. Period-bound, not a general law. No bets, no ROI, no odds on upcoming matches |

### European cup fallback model

The joint cup model (`forecast_cups` in `scripts/prepare_data.py`) only forecasts cups missing
from the pipeline's forecasts. **Historical validation of this fallback model**, from a run in
which it was used: out-of-sample RPS 0.209 vs 0.236 for 1-X-2 frequencies on 286 past cup
matches.

The current data does not use it: the pipeline's forecasts already cover UCL, UEL and UECL
(data of Oct. 28, 2026: `forecast.json` has an empty `cupModel` and no match forecast by the
joint model). This result is therefore not a validation of the forecasts currently shown for
these matches.

## Not shown on purpose

Substitution and coach rankings. The pipeline's own study (`docs/analyses/remplacements.md` in
PitchApi-big-5) finds them not reproducible (split-half correlation ≈ 0).

## Where the inputs come from

RAPM, finishing and forecasts come from `python -m pitchapi_big5 rapm`, `finishing` and
`forecast`, which the weekly PitchAPI workflow does not run: run them (or add them to that
workflow, before `publish-data`) to keep these indicators current.

Models are fitted on the seasons being prepared: run `prepare_data.py` without `--seasons` for
the full fit (age curves and styles use every season).

## Validation

- Transfer projection: last closed season left out of the fit
  ([recruitment-model.md](recruitment-model.md#out-of-sample-validation)).
- Estimated value: out-of-fold predictions (5 folds).
- European cup fallback model: past cup matches left out (historical validation, see above).
- Laboratory: every forecast validated on matches or seasons left out of the fit
  ([laboratory.md](laboratory.md)).
