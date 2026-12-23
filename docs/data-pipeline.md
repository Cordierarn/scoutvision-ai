# Data pipeline

ScoutVision does not ship any data. The source data comes from the private repository
[`Cordierarn/PitchApi-big-5`](https://github.com/Cordierarn/PitchApi-big-5) (PitchAPI, 75
competitions, 2021-22 → current season, updated twice a week). It is prepared by CI and
published to a **private** release; this public repository never contains it.

```
PitchApi-big-5 releases ──► update-data.yml (prepare_data.py, prepare_lab.py, prepare_tpvi.py)
                                   │
                                   ▼
                     release.py validate ──► BLOCKED: nothing is published, the online archive stays
                                   │ READY
                                   ▼
          private release `scoutvision-data` (scoutvision-data.tar.gz) ──► npm run data:pull ──► public/data/
                                   │                                  └──► production server (checked every 6 hours)
                                   └── scoutvision-data.previous.tar.gz (rollback), scoutvision-data.manifest.json
```

| Stage | Where | Input | Output | Stops when |
|---|---|---|---|---|
| Collection | `PitchApi-big-5`, `weekly-update.yml` (Monday and Friday, 08:00 UTC) | PitchAPI | releases `data-v2-*` (tables per competition and season, `global.tar` with references and `reports/*.csv`) | collection error rate above 5 %, references shrinking |
| Reports (RAPM, finishing, forecasts) | same workflow, `continue-on-error` | tables | `reports/rapm.csv`, `rapm_summary.csv`, `finishing.csv`, `forecast_*.csv` in `global.tar` | never: a failed report leaves the previous one in place (detected by the forecast freshness check below) |
| Unchanged source? | `scripts/release.py preflight` (scheduled and dispatched runs) | online manifest, list of source archives | `changed=true` or `false` | never: any doubt or reading error asks for the full run |
| Preparation | `scripts/prepare_data.py` | releases above, `market_value.parquet` | `public/data/` (JSON), `.cache/build-info.json` | missing archive, download still incomplete after three attempts, non-finite value in a JSON payload |
| Laboratory, value index, forecast research, betting seed | `prepare_lab.py`, `prepare_tpvi.py` (optional), `backtest/`, `betting/` | cached tables, football-data odds | `public/data/lab`, `public/data/forecast/replays` | any error (except the value index) |
| Validation | `scripts/release.py validate` | `public/data/`, the online archive | manifest, state `READY` / `DEGRADED` / `BLOCKED` | `BLOCKED`, or `DEGRADED` without `allow_degraded` |
| Publication | `scripts/release.py publish` | validated archive and manifest | online archive, backup, manifest | upload or swap failure (the original archive is put back) |
| Serving | `server/dataSync.ts` | online archive | data directory replaced in one rename | download or extraction failure (installed data stays served) |

## Getting the data

The `gh` CLI must be logged in with read access to `Cordierarn/PitchApi-big-5` (`gh auth login`).

```bash
npm run data:pull        # download the data prepared by CI (~60 MB), no Python needed
```

`scripts/pull_data.sh` downloads `scoutvision-data.tar.gz` from the release and unpacks it into
`public/data/`. Both scripts talk to GitHub through the REST API (`gh api`), not through
`gh release …`, whose GraphQL calls are blocked in some environments. A `GH_TOKEN` that does not look like a GitHub token is ignored; in a Codespace,
the injected `GITHUB_TOKEN` only sees this repository: use `gh auth login`.

## Building the data yourself

```bash
pip install -r scripts/requirements.txt
npm run data:prepare                                     # all seasons and competitions
python3 scripts/prepare_data.py --seasons 2026-27        # current season only
python3 scripts/prepare_data.py --no-market-values       # without Transfermarkt
python3 scripts/prepare_data.py --jobs 1                 # one process (reference run, same files byte for byte)
npm run data:lab                                         # Laboratory, after prepare_data.py
```

Archives are cached in `.cache/pitchapi/`; the output goes to `public/data/`
(both are git-ignored: the source data is private).

Models are fitted on the seasons being prepared: run `prepare_data.py` without `--seasons` for
the full fit (age curves and styles use every season). The "model vs market" evaluation
downloads odds from football-data.co.uk: without access to that site the build has no market
evaluation, so a local build should not replace the published archive.

RAPM, finishing and forecasts come from `python -m pitchapi_big5 rapm`, `finishing`
and `forecast`, run by the PitchAPI workflow before `publish-data` (a failed report does not
stop that workflow: see "Known limits").

## Run time and parallel work

Three parts of the pipeline are made of independent pieces of work and run in several processes
(`scripts/parallel.py`): one process per core, four at most, `--jobs N` or `SCOUTVISION_JOBS=N` to choose,
`--jobs 1` to keep everything in one process.

| Step | Unit of work | Why it is independent | What stays in the main process |
|---|---|---|---|
| `prepare_data.py` | the three detail files of one competition × season archive (pass networks, line-ups, heatmaps) | each file is computed from one archive and read by no model | players, teams, shots, every model fitted across seasons, `index.json` (written last, once every detail file is written) |
| `backtest.run_models` | the walk-forward of one candidate model | a model only reads the point-in-time dataset | selection, every write (predictions, registry, report), in the order of the candidates |
| `backtest.season_replay` | the replays of one competition × season | each simulation draws from its own generator, created from the same seed | the assembly of `season_replays.json`, in the order of the tasks |

Rules that keep the result independent of the number of processes:

- no formula, parameter, threshold or model is involved: the functions called are the same, only the process that
  calls them changes;
- results are taken back in the order of the requests, never in the order of completion, and one file has one writer;
- worker processes are started fresh (`spawn`); an error in a worker is raised unchanged in the main process, so a
  non-finite value still stops the run and names its file, and `index.json` is not written;
- the tests compare one process with several on fictitious data (`test_prepare_detail_files`,
  `test_parallel_equivalence`, `test_release_preflight`), byte for byte for the files and by content hash for the
  predictions and the replays.

Measured on 2026-12-21 on the real source (collection of 2026-12-18, 75 competitions, 6 seasons), four cores,
archives already in the cache:

| Step | One process | Four processes | Same result |
|---|---|---|---|
| `prepare_data.py` | 788 s | 322 s | 1 117 files of 1 117 identical byte for byte (`index.json` compared without its generation date), also identical to the archive published by the sequential workflow run of the same day |
| `backtest.run_models --phase all` | 942 s | 382 s | 41 prediction hashes of 41, selection, scores and registry identical |
| `backtest.season_replay` | 604 s | 150 s | 402 replays of 402, same order, same result hashes |

On GitHub (hosted runner, empty cache, same source), last run before the change and first run after it, both on
2026-12-21:

| Step | Before | After |
|---|---|---|
| Preparation | 15 min 19 s | 10 min 21 s |
| Laboratory | 2 min 49 s | 3 min 29 s |
| Value index | 1 min 49 s | 1 min 53 s |
| Forecast research | 23 min 59 s | 14 min 05 s |
| of which candidate models | 832 s | 504 s |
| of which season replays | 442 s | 150 s |
| Betting seed | 5 min 34 s | 6 min 43 s |
| Whole run | 51 min 07 s | 37 min 37 s |

Both runs print the same results (volumes per season, 41 candidate lines, grid selection, scores, 400 replay
lines). The Laboratory, the value index and the betting seed are not changed: their differences are the variation
from one run to the next. The gain is smaller than on the four cores of the first table: a hosted runner gives
four virtual cores, and the preparation also downloads the source archives, one after the other. The run after the
change stopped at the validation, as the rule requires: the source had not changed since the morning run, so the
archive had no new match (`DEGRADED`, not published).

A scheduled or dispatched run first asks whether anything has to be computed (`release.py preflight`). The run is
skipped, with a notice in its summary, only when the archive online is `READY`, described by its manifest, built
by the same pipeline code (`pipelineFingerprint` of the manifest: tracked files of `scripts/` except the tests,
`utils/rolePresets.json` and the workflow itself) from the same source archives (`sources` of the manifest, compared
with the releases as they are now) and not older than `market_value.parquet`. Otherwise, and on any reading error,
the full run takes place. A manual run always computes. A skipped run does not refresh the odds of football-data:
they are read again at the next collection.

Considered and not kept:

- GitHub Actions cache or artifacts for the source archives or the intermediate results: this repository is
  public and the data is private, so nothing is stored there; the only store is the private release.
- Reusing the detail files of closed seasons from the archive online: once they are computed in parallel the
  main process is the longest part of the preparation, so the gain would be small, for a result that would then
  depend on the previous archive.
- Running the Laboratory and the value index at the same time as the forecast research: the four cores are
  already used by the steps above.
- Rewriting the aggregations of the detail files: it would change the code that computes them, which is outside an
  orchestration change.

## Missing values

A missing value stays missing: it is never replaced by zero, a mean or an estimate.

- `write_json` is strict (`allow_nan=False`): a `NaN` or an infinity stops the run instead of producing a file the
  browser cannot parse, and the error names the file and the path of the value
  (`index.json : … « competitions[38].rapmReliability.off »`).
- Tabular files (`players`, `teams`, `shots`…) go through `clean`: `NaN`, infinities, `None` and `pd.NA` become `null`.
- RAPM reliability: the collection pipeline does not compute it when at most five players have enough minutes in
  both halves of the matches (empty cells in `rapm_summary.csv`). `rapmReliability` is an optional object whose three
  numbers are required by the application, so such a competition has no `rapmReliability` field and the application
  shows no reliability line. `finite_or_none` treats `NaN`, infinities, `None`, `pd.NA`, `pd.NaT` and empty text as
  missing; text that is not a number, or an unexpected type, is corrupted data and stops the run with the field name.
- Odds (football-data): a price of zero (published for a fixture without a price) or a non-finite price is a
  missing price, and a fixture whose reference price is unusable gets no `market` block. Every other value is read
  as before, so the evaluations already published keep their figures on the same inputs.

No model, weight, threshold or formula is involved: these rules only decide whether a value that could not be
computed is written as absent.

## Release checks (`scripts/release.py validate`)

Nothing is published before this step. It reads `public/data/`, compares it with the archive online and writes the
manifest. The state and its reasons appear in the run summary.

| Check | Rule | State |
|---|---|---|
| Strict JSON | every file parses, no `NaN` / `Infinity` token, no empty or unexpected file | `BLOCKED` |
| Schema | `index.json` fields; `players/<season>.json` and `teams/<season>.json` in column / row form with the required columns; a complete `rapmReliability` or none | `BLOCKED` |
| Consistency | no duplicate key, no empty identifier, no negative minutes or matches, row counts equal to `index.json`, competitions known to the index | `BLOCKED` |
| Completeness | no competition or season lost; players, teams and competitions of a season do not drop by more than 2 % (closed season) or 10 % (latest season); no player column lost; at most 2 % of the files of the online archive missing | `BLOCKED` |
| Generation | generated less than 24 hours ago and after the online archive | `BLOCKED` |
| Source going backwards | last match played, and matches played by the teams of the latest season, not below the online archive | `BLOCKED` |
| Source freshness | last collection of the source at most 8 days before generation; last match played at most 8 days before; first forecast match at most 8 days before; at least one more match than the online archive | `DEGRADED` |
| RAPM | players with RAPM of a season not halved | `DEGRADED` |

Four dates are kept apart in the manifest: `collectedAt` (latest archive published by the collection),
`dataThrough` (last match played), `generatedAt` and `publishedAt`. A recent publication date never proves fresh
data: on 2026-12-08 the archive online had just been re-uploaded and still carried the generation of 2026-11-06.
Thresholds: the source is collected twice a week, so eight days means two missed collections; with 75 competitions
on two hemispheres a match is always played somewhere within a week. A competition without a match for more than 45
days (winter break, off-season) is listed in the notes and does not change the state.

- `READY`: published.
- `DEGRADED`: not published by a scheduled run. The owner may publish it by starting the workflow by hand with
  `allow_degraded` (the reasons are in the summary and in the manifest).
- `BLOCKED`: never published. The archive online stays served.

The manifest (`scoutvision-data.manifest.json`, a separate asset of the private release, not part of the archive
served to the application) records the release id, the pipeline commit and the fingerprint of the pipeline code,
the four dates, the source releases read,
competitions, per-season volumes (players, teams, team matches, minutes, missing rate, players with RAPM), the
SHA-256 of every file and of the archive, and the validation result.

## Publication and rollback (`scripts/release.py publish`, `rollback`)

The server reads one asset, `scoutvision-data.tar.gz`, and replaces its data directory in a single rename, so the
application never serves a mix of two archives. The publication keeps that property on the release side:

1. the candidate is uploaded as `scoutvision-data.next.tar.gz` and its size is checked online;
2. the archive online is renamed `scoutvision-data.previous.tar.gz` (the backup: renamed, not uploaded again);
3. the candidate is renamed `scoutvision-data.tar.gz`; if this fails after three attempts, the original archive is
   renamed back;
4. the archive online is downloaded and its SHA-256 compared with the validated archive;
5. the manifest is uploaded (the previous one becomes `scoutvision-data.manifest.previous.json`).

Between steps 2 and 3 the release has no current archive for about a second: a server checking at that moment
keeps its installed data and tries again. The old step (`gh release upload --clobber`) deleted the archive online
before uploading 120 MB, and left the release without data when the upload was refused (2026-10-22).

Rollback: *Actions* > *Mise à jour des données ScoutVision* > *Run workflow* with the action `rollback` (or
`python scripts/release.py rollback` with a token that can write to the data repository) puts the backup
online again and keeps the withdrawn archive as `scoutvision-data.failed.tar.gz`. The production server installs it
at its next check (`SCOUTVISION_DATA_REFRESH_HOURS`, 6 hours by default) or at its next restart. The backup is the
last archive published by the data workflow; it is replaced only by the next successful publication.

The action `drill` of the same workflow runs a publication, a patch and a rollback against a temporary release of
the data repository with fictional files (`python scripts/release.py drill`): it exercises the GitHub calls and the
rights of the token without touching the archive online. Run it after any change to `scripts/release.py`.

The betting lab adds its suggestions with `python scripts/release.py patch`: one file of the archive online is
replaced, no data date changes, the backup is untouched, and the patch is abandoned if the archive online changed
between its download and the swap (the two workflows used to overwrite each other's upload).

## Monitoring

- Run summary of *Mise à jour des données ScoutVision*: state, the four dates, generation of the archive it
  replaces, volumes per season, players with RAPM, competitions without RAPM reliability, reasons.
- A failed scheduled run opens the issue "Mise à jour des données en échec" (or comments on it). The issue only
  holds the link of the run.
- `data-freshness.yml` reads the online manifest every day (`python scripts/release.py status --max-age-days 8`) and
  opens the issue "Données en ligne périmées ou non validées" when the data online was generated more than eight
  days ago, has no manifest, or is not the archive its manifest describes.
- `python scripts/release.py status` prints the same summary locally.

## Recovery

1. Open the failed run: the failing step and its last lines say which stage stopped. A non-finite value names its
   file and path; a `BLOCKED` validation lists its reasons.
2. Nothing was published: the archive online and its backup are unchanged. Fix the cause in a pull request (test
   first, `npm run test:data`), merge, then *Actions* > *Mise à jour des données ScoutVision* > *Run workflow*.
3. A `DEGRADED` archive (stale source, for example a missed collection) is published only with `allow_degraded`.
4. After a bad publication: `python scripts/release.py rollback`, then fix and publish again.

### Incident of November and December 2026

Every scheduled run failed from 2026-11-09 to 2026-12-18 (12 runs); production kept serving the data generated on
2026-11-06. Three successive causes, all a missing value written as `NaN` and refused by the strict JSON writer:
a team without a logo in `forecast.json` (fixed on 2026-11-17), a fixture with a zero price in `forecast.json`
(2026-11-27, once), and the RAPM reliability of competitions for which the collection pipeline could not compute
it, in `index.json` (every run from 2026-11-20, hidden by the first cause before that). The failures were only visible in the *Actions* tab. Fixed by the rules of
"Missing values"; the checks, the publication by swap, the alert issue and the daily watch were added at the same
time. No model or formula was changed.

### Known limits

- The collection (`PitchApi-big-5`) runs its report step with `continue-on-error`: a failed RAPM or forecast report
  leaves the previous one in the release. The forecast freshness check detects stale forecasts; a stale RAPM report
  is not detected by a date.
- A download from the source releases is tried three times; after that, the error stops the run before anything is
  published. A run is not resumed from a failed step: it starts again, with the archives of the runner's cache only
  (a hosted runner starts empty).
- A pipeline change merged while the source is unchanged gives, at the next scheduled run, an archive with no new
  match: `DEGRADED`, not published without `allow_degraded`.
- The production server exposes no data version on a public endpoint: the installed archive is confirmed by its
  log line (`Données installées : … du <date>`) or by `index.json` read with an account.

## Automatic data updates

`.github/workflows/update-data.yml` runs every Monday and Friday at 10:30 UTC
(after the PitchApi-big-5 update at 08:00) and on demand (*Actions* > *Run workflow*).
A scheduled run whose result is already online stops after its first step (see "Run time and parallel work").
It runs `scripts/prepare_data.py`, `scripts/prepare_lab.py` and `scripts/prepare_tpvi.py` (owner-only
player value index; a failure of this last step does not block the publication; the hybrid research of
`scripts/prepare_tpvi_hybrid.py` is run on demand only and is not part of the workflow), validates the result and publishes `scoutvision-data.tar.gz` to the
**private** release `scoutvision-data` of PitchApi-big-5 (see "Release checks" and "Publication and rollback"). Nothing is committed
to this public repo, and no artifact or cache holds the data.

The workflow runs on the branch it is started from: scheduled and dispatched runs use `main`, so the role
presets and scripts of `main` decide what is published.

### One-time setup

1. Create a fine-grained personal access token: repository access *only*
   `Cordierarn/PitchApi-big-5`, permission *Contents: Read and write*.
2. Add it to this repo: *Settings* > *Secrets and variables* > *Actions* >
   *New repository secret*, name `PITCHAPI_DATA_TOKEN`.
3. Market values: `market_value.parquet` (output of
   `python -m pitchapi_big5 market-values`) lives in the `scoutvision-data`
   release; `prepare_data.py` reads it automatically. To refresh it:
   `gh release upload scoutvision-data data/external/transfermarkt/market_value.parquet --clobber`
   (from PitchApi-big-5). Values under €10k are treated as missing: Transfermarkt never shows
   one, so they come from a misread unit (`150 Tsd. €` read as €150). The log of
   *Préparation des données* counts them per league.
4. The *Publication* step keeps the betting lab suggestions (`forecast/suggestions/`) of the
   archive already online: `betting-odds.yml` adds them, and a data update would otherwise
   remove them until the lab's next run.

### Optional: trigger right after the PitchAPI update

Add this last step to the PitchApi-big-5 workflow (with a secret `SCOUTVISION_DISPATCH_TOKEN`: a
fine-grained PAT on `Cordierarn/scoutvision-ai` with *Contents: Read and write*):

```yaml
      - name: Notify ScoutVision
        run: gh api repos/Cordierarn/scoutvision-ai/dispatches -f event_type=pitchapi-data-updated
        env:
          GH_TOKEN: ${{ secrets.SCOUTVISION_DISPATCH_TOKEN }}
```

## Manual update procedure

1. *Actions* > *Mise à jour des données ScoutVision* > *Run workflow* (on `main`, or on a
   branch whose presets or scripts should be published).
2. Check that the run succeeded: the summary gives the state of the archive, its four dates and the volumes per season.
3. `npm run data:pull` to fetch the new archive locally.
