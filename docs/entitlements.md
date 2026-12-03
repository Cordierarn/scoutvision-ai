# Plans, entitlements and usage quotas

Phase 4A of the SaaS transformation: what an account may do is decided **on the server**, from a
versioned catalog, and AI usage is counted in the SaaS database. No payment is involved: plans are
assigned by the administration tool, and a future billing phase only has to write the same table.

Nothing here opens the product: registration stays closed, and the rules below apply only once
`TESSERA_ENTITLEMENTS=enforce` is set (see [Rollout](#rollout)).

## Architecture

```
identity (session gate)          →  owner? → full rights, no database read, no quota
                                 ↘  customer → tessera.plan_assignments → catalog (plans.ts) → Entitlements
Entitlements  →  /data/*   dataset gate: allow, filter, withhold fields, or 403
              →  /api/*    AI calls: feature check, then one unit reserved in tessera.usage_counters
              →  /api/auth/session   public summary for the interface (never an input)
```

| Module | Role |
|---|---|
| `server/entitlements/plans.ts` | The catalog: features, plans, data scope, quotas, `ENTITLEMENTS_VERSION`. Pure code, no I/O. `resolveEntitlements` turns (owner?, assignment, now) into the effective rights |
| `server/entitlements/datasets.ts` | Allowlist of `/data` files and the per-plan decision: serve as is, serve a filtered copy, or refuse. **Default deny**: a file that is not declared is not served to a customer |
| `server/entitlements/usage.ts` | Quota periods (Europe/Paris) and the PostgreSQL store: plan assignment, atomic reservation, refund, usage |
| `server/entitlements/service.ts` | Glue: resolves rights (30 s cache per account), reserves and settles an AI call, builds the summary sent to the browser |
| `server/entitlements/admin.ts` | Plan assignment, used by `dist-server/admin.js` only |
| `server/privateServer.ts` | The single access gate calls the service; there is no other path to `/data` or `/api` |
| `services/entitlements.ts`, `components/ui/PlanLock.tsx` | Browser side: keeps the summary, hides what the server would refuse and says why. Protects nothing |

Rules of the engine:

- **The browser never sends a plan.** The plan comes from the database row of the authenticated
  account. Headers, query strings and request bodies are ignored for authorization, and no HTTP route
  writes a plan.
- **The owner is not a plan.** `tessera.owners` (Phase 3) decides who the owner is. The owner gets
  `OWNER_ENTITLEMENTS` without any read of the plan tables, with no quota, and stays fully served when
  the database is down. Nothing in billing can ever reduce it.
- **Owner-only features are not in the catalog of plans.** `owner.forecast`, `owner.betting` and
  `owner.laboratory` (Pronostics, Labo paris, Laboratory) cannot be put in a `PlanDefinition` (the type
  refuses it) and `resolveEntitlements` forces them to `false` for every customer. The gate also keeps
  its earlier, independent refusal (`ownerOnlyPath`: `/data/forecast*`, `/data/lab*`, `/api/ai/betting*`).
- **Fail closed.** No assignment, an unknown plan name or an expired assignment resolve to the default
  plan (`free`). If the database cannot be read, a customer request to `/data` or to an AI endpoint
  gets `503` with `Retry-After`, never a default access.
- **No price in the code.** A plan is an identifier, a label and rights.
- Changing a rule bumps `ENTITLEMENTS_VERSION` and updates this page.

Adding a plan (Scout, Club) is one entry in `PLANS`; a data scope can already express "the last N
seasons" and "these competitions". Organisations and seats are not modelled.

## Feature matrix (catalog version 1)

Enforcement says where the rule is real:

- **dataset**: the server refuses or filters the `/data` files the feature needs;
- **endpoint**: the server refuses the API call;
- **client**: the feature runs in the browser on data the account already received. Hiding it is a
  convenience, **not a protection**. What an account must not see is never delivered (data scope).

| Feature | Free | Pro | Owner | Enforcement | Entry point → server resource | Denied behaviour |
|---|---|---|---|---|---|---|
| `players.read` Player database, player card | yes, in scope | yes | yes | dataset | Base joueurs, Fiche joueur → `/data/index.json`, `/data/players/<season>.json`, `/data/models/{age_curves,reliability}.json` | `403 plan_required` |
| `players.shots` Shot maps | yes, in scope | yes | yes | dataset | Fiche joueur, Analyse d'équipe → `/data/shots/<season>/<competition>.json` | `403` |
| `players.heatmaps` Heatmaps | yes, in scope | yes | yes | dataset | Fiche joueur → `/data/heatmaps/<season>/<competition>.json` | `403` |
| `prospects.small_samples` Small samples | yes, in scope | yes | yes | dataset | Chasseur de pépites → `/data/small_samples/<season>.json` | `403` |
| `teams.analyze` Team analysis | yes, in scope | yes | yes | dataset | Analyse d'équipe → `/data/teams/<season>.json`, `/data/lineups/<season>/<competition>.json` | `403` |
| `teams.networks` Pass networks | yes, in scope | yes | yes | dataset | Analyse d'équipe → `/data/networks/<season>/<competition>.json` | `403` |
| `recruitment.use` Recruitment | **no** | yes | yes | dataset | Recrutement → `/data/models/transfer.json` | `403`; the view is replaced by an explanation |
| `market.values` Market values, contracts | **no** | yes | yes | dataset | cards, lists, recruitment → `/data/market.json` **and** three fields of every player row | `403` on the file; the fields are `null` in player files |
| `comparison.use` Comparison | yes | yes | yes | client | Comparaison | none (data scope applies) |
| `similarity.use` Similar players | yes | yes | yes | client | Joueurs similaires | none |
| `prospects.use` Gem Hunter | yes | yes | yes | client | Chasseur de pépites | none |
| `watchlist.use` Watchlist | yes | yes | yes | client | Liste de suivi (browser storage) | none |
| `reports.dossier` Scouting reports | yes | yes | yes | client | Rapports de scouting (browser storage) | none |
| `export.csv` CSV export | **no** | yes | yes | client | Base joueurs, Chasseur, Liste de suivi | button replaced by a note; `exportToCSV` produces no file |
| `export.pdf` PDF export | **no** | yes | yes | client | Fiche joueur, Rapports de scouting | button replaced by a note; no file produced |
| `ai.scout_report` AI report | **no** | yes (quota) | yes | endpoint | Fiche joueur, dossier → `POST /api/scout-report` | `403 plan_required`, message shown in place |
| `ai.compare` AI comparison | **no** | yes (quota) | yes | endpoint | Comparaison, Recrutement → `POST /api/ai/compare` | `403` |
| `ai.hunter` Hunter assistant | **no** | yes (quota) | yes | endpoint | Chasseur de pépites → `POST /api/ai/hunter` | `403` |
| `ai.opposition` Opposition briefing | **no** | yes (quota) | yes | endpoint | Analyse d'équipe → `POST /api/ai/opposition` | `403` |
| `owner.forecast` Pronostics | never | never | yes | endpoint | `/data/forecast*` | `403`, view absent from the navigation |
| `owner.betting` Labo paris | never | never | yes | endpoint | `/data/forecast/*`, `POST /api/ai/betting-*` | `403` |
| `owner.laboratory` Laboratory | never | never | yes | endpoint | `/data/lab/*` | `403` |

| | Free | Pro | Owner |
|---|---|---|---|
| Seasons | the latest one | all | all |
| Competitions | `ENG`, `ESP`, `FRA`, `GER`, `ITA` | all | all |
| AI requests | 0 | 20 per day, 200 per month | unlimited, outside the global cap |

The Free and Pro contents are **provisional product choices**, written in one place (`PLANS`).

## Data access

All analytics run in the browser on JSON files served under `/data`. Restricting the interface would
therefore protect nothing: a Free account could read the complete files by URL. The only real
restriction is **what the server delivers**, so that is where the plan applies.

- **Allowlist.** `DATASET_RULES` maps each file pattern to the feature that grants it. Any other path
  under `/data` is refused to customers, including a file the pipeline might add later.
- **Seasons.** A plan limited to the last N seasons gets `403` on any older season file.
- **Per-competition files** (shots, heatmaps, lineups, networks): served as is when the competition is
  in scope, `403` otherwise.
- **Mixed files** (`players/<season>.json`, `teams/<season>.json`, `small_samples/<season>.json`):
  the server builds a copy with the rows of the allowed competitions only. The copy is cached in
  memory, keyed by the source file (size, date) and the scope, and served with its own `ETag` and
  `Cache-Control: private, no-cache`. Rows that are delivered are byte-identical to the pipeline's
  output: nothing is recomputed.
- **Withheld fields.** The pipeline copies `Market value`, `Contract expires` and `Estimated value`
  into every player row. Without `market.values` these fields are set to `null` in the copy
  (`FIELD_FEATURES`); refusing `/data/market.json` alone would not have been enough.
- **Files without a competition per row** (`market.json`, `models/transfer.json`) are never delivered
  to a restricted scope.
- **Manifest.** `/data/index.json` is rewritten to the seasons and competitions of the plan, with
  counts taken from the filtered files, so the interface only offers what can be loaded.
- **Owner and unrestricted plans**: files are served by the original static path, unchanged.

The football pipeline, its artifacts and every calculation are untouched; no football data moved to
PostgreSQL.

### Limits to know

- Client features cannot be enforced by the server. Comparison, similarity, the Gem Hunter, the
  watchlist, dossiers and both exports work on rows already in the browser; a determined user can
  reproduce an export from the rows they are allowed to load. The protection is the data scope.
- Ranks computed in the browser over the loaded population (for instance a rank among the players of
  the list) reflect the plan's scope. Pipeline percentiles inside the rows are unchanged.
- `/cdn` images (logos, portraits) are not plan-restricted.
- A Free row carries every metric of that row. Withholding metric families would be a new product
  rule (one more entry in `FIELD_FEATURES`), not a technical obstacle.
- A dossier's JSON backup (Rapports de scouting → Exporter) stays available on every plan: it is the
  account's own work.

## AI quotas

Customer AI endpoints: `POST /api/scout-report`, `/api/ai/compare`, `/api/ai/hunter`,
`/api/ai/opposition`. They share one quota, `ai.requests`.

1. Identity and rights are resolved by the server; the feature must be in the plan (`403` otherwise).
2. **One unit is reserved before the provider is called**, in a single transaction: the account's day
   counter, its month counter and the global day total are each incremented by
   `insert … on conflict do update … where used < limit returning`. If any of them is at its limit the
   transaction rolls back and the call is refused: `429` with `code` `quota_exhausted` or
   `global_limit`, `resetsAt` and `Retry-After`.
3. The provider is called. Any outcome other than a `2xx` response (validation error, provider
   failure, timeout, aborted connection) **refunds** the unit.

| Property | How |
|---|---|
| Persistent | counters live in `tessera.usage_counters` / `tessera.usage_totals`; a dyno restart changes nothing |
| Concurrent | the conditional upsert takes the row lock; N parallel requests from any number of tabs or dynos never exceed the limit (tested with 60 parallel reservations for a limit of 20, across two pools) |
| Reset | periods are calendar days and months in Europe/Paris (`D:2026-01-15`, `M:2026-01`); a new period is a new row, old rows stay as usage history |
| Cost protection | `TESSERA_AI_GLOBAL_DAILY_CAP` (default 500) bounds all customer calls per day; `0` switches customer AI off. The per-IP limiter and the provider deadline remain |
| Retries | a failed call costs nothing; a successful one costs one unit, a client retry of a success costs another |
| Owner | never refused, not counted in the global total; successful calls are recorded for information, best effort |
| Database down | customers get `503` (no call to the provider); the owner is served |

If the process dies between the reservation and the refund, the unit stays counted: the error is on
the side of cost protection.

While entitlements are off, the previous in-memory limit (20 AI calls per day for non-owner accounts)
keeps applying, unchanged.

## Database

Migration `0004_offres_et_quotas.sql`, additive, in the private schema `tessera`, RLS enabled without
policy (server-only access), see [database](database.md#schema).

| Table | Content |
|---|---|
| `tessera.plan_assignments` | one row per account: `plan` (name, checked against the catalog by the code), `source` (`manual` today), `valid_until`, `assigned_by`, `note`. No row = default plan |
| `tessera.usage_counters` | `(user_id, feature, period) → used` |
| `tessera.usage_totals` | `(feature, period) → used`, all customers together |

Plan names are not a database enum: adding a plan is a code change, not a migration. There is no
billing table: nothing is created before the phase that needs it.

## Administration

Plans are assigned with the administration tool only (on Heroku: `heroku run`), by account `uuid`:

```bash
node dist-server/admin.js show <email|uuid>                       # status, plan, AI usage
node dist-server/admin.js plan <uuid> <free|pro> --by <name> [--until YYYY-MM-DD] [--note <text>]
node dist-server/admin.js plan-clear <uuid>                       # back to the default plan
```

`--until` is the last valid day (until the end of that day, UTC); after it the account falls back to
`free`. A change is effective within 30 seconds (rights cache). The owner needs no plan: a row
assigned to the owner's account is ignored, the owner override wins.

## Rollout

| Variable | Values | Effect |
|---|---|---|
| `TESSERA_ENTITLEMENTS` | `off` (default) | Behaviour identical to the previous release: every active account is served as before |
| | `enforce` | Plans, data scope and quotas apply to Supabase customer accounts. Requires `TESSERA_AUTH_MODE=supabase` and the database; otherwise a startup warning and no effect |
| `TESSERA_AI_GLOBAL_DAILY_CAP` | integer ≥ 0, default 500 | Daily ceiling of customer AI calls |

The startup log states the mode (`Offres : …`). Deploying this phase changes nothing until the
variable is set. With `enforce`, an active account **without an assignment is Free**: assign `pro` to
existing customer accounts *before* switching, if they must keep their current access. Rollback:
`TESSERA_ENTITLEMENTS=off`; no data is removed.

`GET /api/auth/session` then carries `entitlementsEnforced: true` and `entitlements`
(`plan`, `label`, `features`, `data`, `quotas`, `upgrade`). Owner-only feature names are sent to the
owner only. If enforcement is on and the summary is missing, the interface shows an error instead of
assuming full access.

## Billing later (not implemented)

```
Stripe subscription state → verified webhook → tessera.plan_assignments (source 'billing', valid_until = period end)
                                             → entitlement resolution → server authorization
```

The entitlement service never calls a payment provider: Stripe would be one more writer of
`plan_assignments`, exactly like the administration tool. Points settled for that phase by the review
of open-saas, paykit, autumn-js and stripe-node: webhook signature on the raw body, an idempotency
table for event ids, state re-read from the provider rather than trusted from the event payload,
access only for `active` / `trialing`, and `valid_until` as the safety net when a webhook is lost.
No dependency was added and no code was copied.

## Tests

| File | Covers |
|---|---|
| `server/entitlements/plans.test.ts` | catalog invariants, resolution (missing, unknown, expired, in-progress assignment), owner, summary, Paris periods and DST |
| `server/entitlements/datasets.test.ts` | allowlist, filters, withheld fields, future scopes, cache |
| `server/entitlements/gate.test.ts` | the real HTTP gate: identities, direct file access, forged plan, quotas, concurrency, refund, global cap, isolation, database failure |
| `server/entitlements/store.integration.test.ts` | PostgreSQL: privileges, constraints, concurrent reservations over several pools, rollback, restart, reset, administration tool |
| `services/entitlements.test.ts` | browser summary, locked features, no export file, no request for locked datasets |
