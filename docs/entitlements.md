# Plans, entitlements and usage quotas

Phase 4A of the SaaS transformation: what an account may do is decided **on the server**, from a
versioned catalog, and AI usage is counted in the SaaS database. Plans are assigned by the
administration tool and, when billing is on (Phase 4B, Stripe test mode only), by a synchronized
Stripe subscription: see [billing](billing.md).

Nothing here opens the product: registration stays closed, and the rules below apply only once
`TESSERA_ENTITLEMENTS=enforce` is set (see [Rollout](#rollout)).

## Architecture

```
identity (session gate)          →  owner? → full rights, no database read, no quota
                                 ↘  customer → tessera.plan_assignments ┐
                                               (+ billing, if on)        ├→ best valid assignment → catalog (plans.ts) → Entitlements
                                               tessera.billing_subscriptions → policy ┘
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
- Changing a rule bumps `ENTITLEMENTS_VERSION` and updates this page. Version 3 (Phase 4B): a plan can
  also come from a synchronized subscription ([billing](billing.md#subscription-status-policy-billing_policy_version--1));
  the effective assignment is the best valid one between the administration tool and billing. The
  plans' contents are unchanged. No subscription opens an owner feature or lifts a data-rights hold.
  Version 4 (phase 5F): new feature `players.bio` (height, preferred foot, date of birth), granted by Free and Pro but
  held under the `transfermarkt` right like market values, so these three fields are `null` for every customer account
  until the right is confirmed. Age is not concerned (gate DR-AGE). Field-level rights:
  [data-rights.json](launch/data-rights.json).

Adding a plan (Scout, Club) is one entry in `PLANS`; a data scope can already express "the last N
seasons" and "these competitions". Organisations and seats are not modelled.

## Feature matrix (catalog version 4)

Enforcement says where the rule is real:

- **dataset**: the server refuses or filters the `/data` files the feature needs;
- **endpoint**: the server refuses the API call;
- **client**: the feature runs in the browser on data the account already received. Hiding it is a
  convenience, **not a protection**. What an account must not see is never delivered (data scope).

| Feature | Free | Pro | Owner | Enforcement | Entry point → server resource | Denied behaviour |
|---|---|---|---|---|---|---|
| `players.read` Player database, player card | yes, in scope | yes | yes | dataset | Base joueurs, Fiche joueur → `/data/index.json`, `/data/players/<season>.json`, `/data/models/{age_curves,reliability}.json` | `403 plan_required` |
| `players.bio` Height, preferred foot, date of birth | yes, once [data rights](#data-rights) are confirmed | yes, once [data rights](#data-rights) are confirmed | yes | dataset | Fiche joueur, profile filters, AI facts → three fields of every player row | the fields are `null` in player files; the card and the filters say "unavailable for now" |
| `players.shots` Shot maps | yes, in scope | yes | yes | dataset | Fiche joueur, Analyse d'équipe → `/data/shots/<season>/<competition>.json` | `403` |
| `players.heatmaps` Heatmaps | yes, in scope | yes | yes | dataset | Fiche joueur → `/data/heatmaps/<season>/<competition>.json` | `403` |
| `prospects.small_samples` Small samples | yes, in scope | yes | yes | dataset | Chasseur de pépites → `/data/small_samples/<season>.json` | `403` |
| `teams.analyze` Team analysis | yes, in scope | yes | yes | dataset | Analyse d'équipe → `/data/teams/<season>.json`, `/data/lineups/<season>/<competition>.json` | `403` |
| `teams.networks` Pass networks | yes, in scope | yes | yes | dataset | Analyse d'équipe → `/data/networks/<season>/<competition>.json` | `403` |
| `recruitment.use` Recruitment | **no** | yes, once [data rights](#data-rights) are confirmed | yes | dataset | Recrutement → `/data/models/transfer.json` | `403`; the view is replaced by an explanation |
| `market.values` Market values, contracts | **no** | yes, once [data rights](#data-rights) are confirmed | yes | dataset | cards, lists, recruitment → `/data/market.json` **and** three fields of every player row | `403` on the file; the fields are `null` in player files |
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

## Data rights

Being able to deliver a dataset is not the same as being allowed to redistribute it to paying
customers. A feature of the catalog can therefore declare the third-party source it depends on
(`rights` in `FEATURES`), and the server withholds it from **every customer account, whatever the
plan**, until that right is declared confirmed on the server.

| Right | Features withheld until confirmed | What a customer account gets meanwhile |
|---|---|---|
| `transfermarkt` | `market.values`, `recruitment.use`, `players.bio` (version 4) | `403 not_available` on `/data/market.json` and `/data/models/transfer.json`; `Market value`, `Contract expires`, `Estimated value`, `Height`, `Foot` and `Birth date` are `null` in every player row; the Recruitment view, the card and the profile filters say the function is unavailable for now, without pointing to another plan |

- `TESSERA_DATA_RIGHTS` lists the confirmed rights, comma-separated. **Default: none.** An unknown
  value stops the server at startup rather than being ignored.
- Setting it is a **product-owner decision** taken once the redistribution rights for the source are
  confirmed; it is not a technical step of the activation. The startup log states the confirmed rights.
- The owner is not concerned: the owner's own use is not redistribution.
- The session summary lists the withheld features in `pending`, so the interface says "unavailable for
  now" instead of proposing an upgrade that would not unlock anything.
- Nothing is removed or recomputed: the pipeline, the artifacts and the frozen models are unchanged.

Consequence to know before activation: with `TESSERA_ENTITLEMENTS=off` every active account receives
market values, Recruitment, height, foot and date of birth as before; with `enforce` and no confirmed right, **no
customer account does, Pro included**. When the right is confirmed, Free gets height, foot and date of birth back
(as before version 4) but still not market values or Recruitment.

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
  (`FIELD_FEATURES`); refusing `/data/market.json` alone would not have been enough. Since version 4,
  `Height`, `Foot` and `Birth date` follow `players.bio` the same way. Every field of `FIELD_FEATURES` must have a
  `GATE` record in [data-rights.json](launch/data-rights.json) (`server/launch/dataRights.test.ts`).
- **Files without a competition per row** (`market.json`, `models/transfer.json`) are never delivered
  to a restricted scope.
- **Manifest.** `/data/index.json` is rewritten to the seasons and competitions of the plan, with
  counts taken from the filtered files, so the interface only offers what can be loaded.
- **Owner and unrestricted plans**: files are served by the original static path, unchanged (a Pro
  account without a confirmed data right still gets the copy with the withheld fields).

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

The account page (`/compte`) shows these quotas from the session summary only (`quotas` of
`/api/auth/session`): for the day and for the month, the remaining requests, the limit and the reset
time the server sent (`resetsAt`, shown in the reader's local time). It computes none of them
(`describeQuotas` in `components/auth/account/accountView.ts`): the remaining count is the server's,
a quota without a limit or with a limit of zero is not listed, an unreadable date is not shown, and the
owner has no quota. Reading the page makes no AI request.

## Database

Migration `0004_offres_et_quotas.sql`, additive, in the private schema `tessera`, RLS enabled without
policy (server-only access), see [database](database.md#schema).

| Table | Content |
|---|---|
| `tessera.plan_assignments` | one row per account: `plan` (name, checked against the catalog by the code), `source` (`manual` today), `valid_until`, `assigned_by`, `note`. No row = default plan |
| `tessera.usage_counters` | `(user_id, feature, period) → used` |
| `tessera.usage_totals` | `(feature, period) → used`, all customers together |

Plan names are not a database enum: adding a plan is a code change, not a migration. Billing has its
own tables (migration `0005`, [billing](billing.md#database)); it never writes `plan_assignments`.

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
| `TESSERA_DATA_RIGHTS` | empty (default) or `transfermarkt` | Confirmed [data rights](#data-rights); without it, market values, contracts, Recruitment, height, foot and date of birth are withheld from customer accounts |

The startup log states the mode (`Offres : …`). Deploying this phase changes nothing until the
variable is set. With `enforce`, an active account **without an assignment is Free**: assign `pro` to
existing customer accounts *before* switching, if they must keep their current access. Rollback:
`TESSERA_ENTITLEMENTS=off`; no data is removed.

`GET /api/auth/session` then carries `entitlementsEnforced: true` and `entitlements`
(`plan`, `label`, `features`, `pending`, `data`, `quotas`, `upgrade`). Owner-only feature names are sent to the
owner only. If enforcement is on and the summary is missing, the interface shows an error instead of
assuming full access.

### Activation procedure

Switching `TESSERA_ENTITLEMENTS` is a production configuration change: it is done by an operator with
access to the Heroku Config Vars, on an explicit decision, never as a side effect of a deployment.
`npm run verify:entitlements` checks an instance from the outside with one account: it only reads,
takes the credentials on standard input (nothing is printed or stored), prints statuses and counts
only, and logs out at the end.

```bash
printf '%s\n%s\n' "<e-mail>" "<password>" | npm run verify:entitlements -- https://<app>.herokuapp.com --expect <off|free|pro|owner>
```

| `--expect` | Account | Verifies |
|---|---|---|
| `off` | any active account | no plan in the session, files served as before, owner-only files still refused to a customer |
| `owner` | the owner | `owner` plan, unlimited quotas, every file including Pronostics and the Laboratory, market fields present |
| `free` | a customer (refuses to run with the owner) | one season, five competitions, filtered rows, market fields `null`, older seasons and other competitions `403`, AI `403 plan_required`, owner-only files and calls `403`, forged headers and parameters ignored, no route writes a plan, encoded and alternative paths refused |
| `pro` | a customer | every season, exports and AI allowed with finite quotas, market files according to the confirmed rights, an incomplete AI call counts no unit, owner-only files and calls `403` |

1. **Preconditions.** `/readyz` is `ready` with `database: ok`; `GET /api/account/config` answers
   `mode: supabase`, `signupOpen: false`; the release contains migration `0004`.
2. **Test customer** (never the owner's account, never a row written by hand). Create the user in the
   Supabase dashboard (Authentication → Users) with a dedicated address, marked as confirmed, and a
   password kept by the operator. Then:
   ```bash
   heroku run --app <app> -- node dist-server/admin.js show <e-mail>      # uuid, status
   heroku run --app <app> -- node dist-server/admin.js activate <uuid>
   ```
   No plan is assigned: the account resolves to Free. Registration stays closed.
3. **Before the switch**: `--expect off` with the test customer and `--expect owner` with the owner.
   Assign `pro` to any existing customer account that must keep its current access.
4. **Switch**: `heroku config:set TESSERA_ENTITLEMENTS=enforce --app <app>` (the dyno restarts). The
   log must state `Offres : appliquées aux comptes clients (enforce)` followed by the confirmed data
   rights; `(off)` or a warning means the switch had no effect.
5. **After the switch**: `--expect free` with the test customer, `--expect owner` with the owner, and
   the owner opens Pronostics and the Laboratory in the browser.
6. **Free → Pro → Free**:
   ```bash
   heroku run --app <app> -- node dist-server/admin.js plan <uuid> pro --by <name> --note "validation"
   # 30 seconds later (rights cache): --expect pro ; in the browser, one AI report, one CSV and one PDF export
   heroku run --app <app> -- node dist-server/admin.js plan-clear <uuid>
   # 30 seconds later: --expect free
   ```
7. **Rollback**, at any step: `heroku config:set TESSERA_ENTITLEMENTS=off --app <app>`, then
   `--expect off`. Assignments and counters are kept; authentication and the rest of the configuration
   are not touched.

The whole sequence, including quotas (20 per day, concurrent calls, restart, provider failure, global
cap, isolation between accounts, day change) was rehearsed on the production build with a local
Supabase Auth server, PostgreSQL and a stand-in AI provider. Two details of the checks:

- An AI call that does not succeed is given back **just after** the response is sent: a counter read
  in the same instant may still show the unit (the script waits for it).
- The per-IP limiter (20 AI calls per 10 minutes) sits behind the quota: from a single address it
  answers `429` before a Pro account reaches its daily limit in one burst; the call it refuses is not
  counted.

## Billing

Implemented in Phase 4B, off by default and test mode only: [billing](billing.md). The entitlement
service still never calls a payment provider: it reads the synchronized subscription rows through
`billingAwareUsageStore`, and the status policy turns them into an assignment with an end date.
Instead of writing `plan_assignments` (as planned in Phase 4A), billing keeps its own rows, so a
manual assignment and a subscription never overwrite each other.

## Tests

| File | Covers |
|---|---|
| `server/entitlements/plans.test.ts` | catalog invariants, resolution (missing, unknown, expired, in-progress assignment), owner, data rights (default withheld, confirmed), summary, Paris periods and DST |
| `server/entitlements/datasets.test.ts` | allowlist, filters, withheld fields, future scopes, cache |
| `server/entitlements/gate.test.ts` | the real HTTP gate: identities, direct file access, forged plan, unconfirmed data rights, quotas, concurrency, refund, global cap, isolation, database failure |
| `server/entitlements/store.integration.test.ts` | PostgreSQL: privileges, constraints, concurrent reservations over several pools, rollback, restart, reset, administration tool |
| `services/entitlements.test.ts` | browser summary, locked features, no export file, no request for locked datasets |
| `scripts/verify_entitlements.mjs` | a running instance from the outside, one account at a time (`npm run verify:entitlements`), see [Activation procedure](#activation-procedure) |
