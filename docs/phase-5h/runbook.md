# Phase 5H — runbook: shadow comparison, candidate copy, rollback

| Variable | Values | Default | Effect |
|---|---|---|---|
| `TESSERA_SOURCES` | `off`, `shadow` | `off` | `off`: the `biography` command stops with code 2 before any call |
| `TESSERA_BIOGRAPHY` | `legacy`, `candidate` | `legacy` | `candidate`: also writes a copy of the player files in `.research/`; no value connects it to the product |

```bash
npm run data:pull                                                       # the release, read only
cd scripts
TESSERA_SOURCES=shadow python3 -m sources biography                     # records.jsonl and report.json
TESSERA_SOURCES=shadow python3 -m sources biography --origins <player_birth.parquet>   # origin of each current date
TESSERA_SOURCES=shadow TESSERA_BIOGRAPHY=candidate python3 -m sources biography        # also the candidate copy
python3 -m sources biography-rollback                                   # undoes the copy and compares it with the release
```

`player_birth.parquet` is in `global.tar`, release `data-v2-current` of the private pipeline. Without it, origins are `unknown`.

Outputs in `.research/sources/biography/`: `records.jsonl` (private values), `report.json` (counts), `candidate/` (player files,
provenance per row, `changes.jsonl`, `manifest.json`). The copy refuses any target inside the served data. Answers are kept 30 days in
`.cache/sources/raw/wikidata/`, which holds player names in its queries: never publish it.

## Rollback

1. Unset `TESSERA_BIOGRAPHY` and `TESSERA_SOURCES`. The product never read either.
2. Delete `.research/sources/biography/`. The release was never written; `biography-rollback` proves it by hash.
3. To remove the phase: revert the pull request. There is no migration and no server or client change.

## Review of ambiguous links

`records.jsonl` gives a QID and the reason `only candidate, same nationality, no common club` for the most likely cases. Check a
club, a national team or an official page, never the current date of birth alone. Recording validated links needs a storage decision:
nothing reads them today.
