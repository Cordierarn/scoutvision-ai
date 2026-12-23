# Phase 5G — runbook: ingestion, cache, monitoring, rollback

All commands run from `scripts/` (or `npm run data:sources -- …` from the root). Nothing here writes the release or
`public/data`.

## Switches

| Variable | Values | Default | Effect |
|---|---|---|---|
| `TESSERA_SOURCES` | `off`, `shadow` | `off` | `off`: every source command exits with code 2 before any call. `shadow`: dual read, reports only |
| `PITCHAPI_KEY` | server-side key | none | read by the adapter only, sent in `X-API-KEY`; never `VITE_`, never logged, never stored in the raw zone |

There is no `primary` mode: switching the product to a new source is not possible in phase 5G.

## Commands

```bash
python3 -m sources registry                     # validate docs/phase-5g/source-registry.json (no network)
python3 -m sources baseline                     # volumes and non-null fields of public/data
TESSERA_SOURCES=shadow python3 -m sources shadow --competition ENG --league <PitchAPI league id> --season 2025-26 --api-season 2025/2026
TESSERA_SOURCES=shadow python3 -m sources reconcile --competition ENG --league <id> --season 2025-26 --api-season 2025/2026
TESSERA_SOURCES=shadow python3 -m sources wikidata --competition ENG --season 2026-27
TESSERA_SOURCES=shadow python3 -m sources pappalardo
```

League ids are in `config/competitions.yaml` of the private PitchApi-big-5 repository. Calendar-year leagues use
`--season 2026-27 --api-season 2026` (the release files the calendar season under the current European season).

## Raw zone and cache

- `.cache/sources/raw/<source>/<terms version>/<sha256>.json.gz`: exact payload, gzip, written once.
- `.cache/sources/raw/<source>/manifest.jsonl`: one line per read: endpoint, parameters without any key, sha256, size,
  `retrieved_at`, `api_version`, `source_terms_version`, status.
- `--cache-ttl` (seconds, default 1 day) serves a recent identical read from the raw zone instead of calling again.
  Integrity is checked on every read (sha256).
- Historical data: `.cache/sources/historical/pappalardo/v5/` with its own `manifest.json` (files, MD5, attribution).
- Reports: `.research/sources/*.json`, aggregates only. Both directories are ignored by Git.

## Monitoring

- Adapter counters in every report: `calls`, `cache_hits`, `http_429`, `retries`, `errors`.
- Quota: daily counter (UTC) for PitchAPI's free plan (15,000): an alert is recorded at 80 %, calls stop at 95 %.
- 429: waits for `Retry-After`; 5xx and network errors: exponential backoff (1, 2, 4, 8 s, cap 60 s), 5 attempts; other
  4xx: no retry. Documented "no data" codes (`ANALYTICS_UNAVAILABLE`, `RESOURCE_NOT_FOUND`, …) return `None`.
- Comparison: a report lists its `critical` divergences; any entry must be explained in the coverage report before a
  decision is taken on it. openfootball reports `state: degraded` with the list of differences.

## Rollback

1. Unset `TESSERA_SOURCES` (or set `off`). The commands stop before any call.
2. The release is untouched: `prepare_data.py`, `prepare_lab.py` and `prepare_tpvi.py` do not import the package
   (tested). The application never reads the raw zone or the reports.
3. To remove the prototype entirely: delete `scripts/sources/`, `scripts/tests/test_sources.py`, `docs/phase-5g/` and
   the `data:sources` script; delete `.cache/sources` and `.research/sources` locally. No migration to undo.

## Adding a source

1. Add its record to `docs/phase-5g/source-registry.json` (licence, uses, evidence, verdict) and run `registry`.
2. The adapter calls `registry.require(id, use)` before any call; a REJECT, BLOCKED or REFERENCE ONLY source, or an
   undeclared use, is refused.
3. The host of a rejected source must not appear in tracked code or fixtures (test `test_no_blocked_host_in_tracked_code_or_fixtures`).
4. A field that would reach the product needs its record in `docs/launch/data-rights.json` and the written approvals
   of its gate first.
