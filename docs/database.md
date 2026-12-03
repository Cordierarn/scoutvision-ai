# SaaS database and operations foundation

Tessera's application and customer data (accounts, subscriptions, usage, saved work) will live in a
**Supabase Postgres database in the EU**. The football data does **not**: it keeps its own path
(PitchAPI pipeline → private release artefacts → served by the Node server behind the session), see
[data pipeline](data-pipeline.md).

Phase 2 laid the foundation only. **No product feature reads or writes the database yet**, and
the football application works the same whether a database is configured, unreachable or absent.

## Architecture

```
Browser ──► Node server (server/production.ts) ──► server/db/client.ts ──► Supabase Postgres (EU)
                 │                                     (pool, TLS, timeouts)        schema `tessera`
                 ├─ /healthz   liveness: process alive
                 ├─ /readyz    readiness: football data installed (+ database if required)
                 └─ /api/client-errors ──► server/monitoring.ts ──► Sentry (EU), optional
Heroku release phase: node dist-server/migrate.js ──► db/migrations/*.sql
```

- **Server-only access.** Only the Tessera server holds database credentials (`DATABASE_URL`, a
  Config Var). The browser never receives a database URL, password or Supabase key, and never
  talks to Supabase directly. The build refuses any `VITE_*` variable whose name contains
  `DATABASE`, `POSTGRES`, `SUPABASE`, `SENTRY` or `DSN`. Supabase Auth (Phase 3) may later add
  browser-safe sign-in flows; it will not give the browser database access.
- **Client.** [`postgres`](https://github.com/porsager/postgres) (postgres.js), no ORM, behind
  `server/db/client.ts`:
  - pool of `DATABASE_POOL_MAX` connections (default 5, for a 512 MB dyno and the Supabase pooler);
  - connections opened lazily on the first query, none at boot;
  - TLS `require` by default for any remote host, `verify-full` when `DATABASE_CA_CERT` holds
    Supabase's CA certificate (recommended), `disable` only for a local database (refused for
    remote hosts in production and staging);
  - timeouts: 10 s to connect, 15 s per statement (`statement_timeout`), idle connections closed
    after 30 s, connections recycled after 30 minutes;
  - prepared statements disabled automatically behind the transaction-mode pooler (port 6543);
  - errors exposed as a code only (`ECONNREFUSED`, `28P01`, `3D000`…), never the URL, host or
    password;
  - pool closed on `SIGTERM`, together with the monitoring flush.
- **Configuration.** One validated entry point, `server/config.ts`: environment, release, database,
  monitoring. Messages name the variable, never its value.

## Schema

Everything Tessera owns lives in the private schema **`tessera`**, never in `public`:

| Object | Created by | Why |
|---|---|---|
| schema `tessera` | migration runner + `0001` | Supabase's Data API (PostgREST) only exposes the schemas it is told about; a private schema keeps the data out of it |
| `tessera.schema_migrations` (version, name, checksum, applied_at) | migration runner | migration history and checksums |
| privileges (`0001_schema_prive_tessera.sql`) | migration `0001` | no privilege for `PUBLIC`, nor for Supabase's browser roles `anon` and `authenticated` (if they exist), now or on future objects |
| `tessera.profiles` (user_id uuid PK → `auth.users` on Supabase, display_name ≤ 80, account_status `pending`/`active`/`suspended`, created_at, updated_at) | migration `0002` | application profile of a Supabase Auth account; RLS on, no policy (server-only access) |
| `tessera.owners` (user_id → profiles, granted_at, granted_by, note; at most one row) | migration `0002` | the owner, designated by the administration tool only; see [authentication](authentication.md) |
| `tessera.auth_flows` (id_hash PK, kind `signup`/`recovery`, payload, created_at, expires_at) | migration `0003` | pending email-link PKCE flows: verifier encrypted with a key derived from the link's flow id, row deleted on first use, expired rows purged after a day; RLS on, no policy (server-only access); see [authentication](authentication.md#email-links) |
| `tessera.plan_assignments` (user_id PK → profiles, plan, source, valid_until, assigned_by, note, created_at, updated_at) | migration `0004` | commercial plan of an account, written by the administration tool only (later by billing); no row = default plan; RLS on, no policy; see [entitlements](entitlements.md) |
| `tessera.usage_counters` (user_id → profiles, feature, period; used ≥ 0) and `tessera.usage_totals` (feature, period; used ≥ 0) | migration `0004` | persistent usage quotas (AI requests per account per day and month, and the global daily total), incremented atomically; RLS on, no policy |
| `tessera.billing_customers` ((user_id → profiles **on delete restrict**, livemode) PK, stripe_customer_id unique) | migration `0005` | the Stripe customer of an account, per mode, written by the server only; RLS on, no policy; see [billing](billing.md#database) |
| `tessera.billing_subscriptions` (stripe_subscription_id PK, (user_id, stripe_customer_id) → billing_customers, status, plan, price, period, cancellation, `synced_at`) | migration `0005` | last state read from Stripe; rights are derived from it at read time; RLS on, no policy |
| `tessera.stripe_webhook_events` (event_id PK, type, livemode, status, attempts, customer, error code) | migration `0005` | idempotency of Stripe events; metadata only, never the payload; RLS on, no policy |

**Business tables arrive with the features that use them.** Phase 3 added the application profile,
keyed by the **Supabase Auth user id (`uuid`, referencing `auth.users`)**, and the owner mapping.
Phase 4A added plan assignments and usage counters ([entitlements](entitlements.md)); Phase 4B the
billing copy of Stripe's state ([billing](billing.md)). No payment-card data is stored. Organisations,
billing and saved work come later. There will never be a second password
store: Supabase Auth owns identity. Tessera only **reads** `auth.users` and `auth.sessions`.

## Migrations

- **Files**: `db/migrations/NNNN_name.sql` (lower-case, numbered from `0001` without gaps), plain
  SQL, committed and reviewed like code. `server/db/migrations.ts` loads, checks and applies them.
- **Order and history**: applied in numeric order, each in its own transaction, recorded in
  `tessera.schema_migrations` with a SHA-256 checksum. An applied migration is never edited: a
  different checksum stops the run. Fix forward with a new migration.
- **Concurrency**: each transaction takes a transaction-level advisory lock
  (`pg_advisory_xact_lock`). Two simultaneous runs never apply the same migration twice, even
  behind Supabase's pooler. `lock_timeout` 10 s and `statement_timeout` 60 s inside a migration.
- **Non-destructive by default**: `DROP` (table, column, schema, index…), `TRUNCATE`, `DELETE FROM`
  and column type changes are refused unless the file carries the line
  `-- tessera:destructive-approuvee`. That line requires an explicit product-owner decision,
  because the delivery policy stops on destructive data operations. Production is never rolled
  back by destructive SQL; if a deploy is rolled back, the previous code must keep working with the
  newer schema (additive migrations), and the runner only reports a database "ahead" of the code.
- **Statements that cannot run in a transaction** (`CREATE INDEX CONCURRENTLY`) are not supported
  by the runner yet; add support in the phase that first needs it.

### Where migrations run

| Environment | How | Database |
|---|---|---|
| Local | `npm run db:migrate` (builds, then runs `dist-server/migrate.js`), with `DATABASE_URL` in `.env.local` or the shell | a local Postgres, or a personal Supabase project |
| CI (every PR and push to `main`) | Vitest integration tests (`server/db/database.integration.test.ts`) and the built runner twice on an empty database | throwaway `postgres:17` service container: no secret, never production |
| Staging | Heroku **release phase** (`Procfile`: `release: node dist-server/migrate.js`) on promotion/deploy | staging Supabase project |
| Production | the same release phase, on every deploy from `main` | production Supabase project |

The release phase runs before the new release goes live:
- no `DATABASE_URL`: nothing to do, success. That is production's state until the Supabase
  project exists;
- a migration fails, or the database is misconfigured or unreachable: the deploy is refused and
  the previous release keeps serving;
- `TESSERA_SKIP_MIGRATIONS=1`: skips migrations. Emergency only, for example to deploy a fix that
  does not need the database during a database outage.

### Writing a migration

1. Add `db/migrations/NNNN_short_name.sql` (next number), additive and idempotent where possible
   (`create table if not exists`, `add column if not exists`), objects in schema `tessera`.
2. `npm test` checks names, numbering and destructive statements. With
   `TESSERA_TEST_DATABASE_URL` (a local test server), the integration tests apply every migration
   to fresh databases.
3. The PR runs the same tests on the CI Postgres. On merge, staging (once it exists) then production
   apply it in their release phase.

## Readiness semantics

| Endpoint | Meaning | Answer |
|---|---|---|
| `GET /healthz` | liveness: the process answers | always `200 ok` |
| `GET /readyz` | readiness: can serve the expected workload | `200 {"status":"ready",…}` or `503 {"status":"not_ready",…}` |

`/readyz` body: `{"status":…, "checks":{"data":"ready|loading","database":"disabled|misconfigured|unknown|ok|unavailable"}}`.
Only states are returned: no URL, host, error message or stack. The database is never queried per
request: a background probe runs `select 1` every 30 s (3 s timeout), logs only state changes,
and `/readyz` reads its last result.

- **Phase 2 (now)**: ready = football data installed. The database state is informational. An
  absent, misconfigured or unavailable database never makes the app unavailable, and never stops
  the server from starting: a misconfigured `DATABASE_URL` is logged and the database stays
  disabled.
- **From the phase where customer features depend on Postgres** (Phase 3, authentication), set
  `TESSERA_DATABASE_REQUIRED=1`. Any Supabase authentication mode (`TESSERA_AUTH_MODE=supabase_test` or
  `supabase`) implies it:
  - the server refuses to start without a valid `DATABASE_URL`;
  - `/readyz` answers `503` while the database is unavailable;
  - an external monitor on `/readyz` then pages on database outages.

  Football pages that need no account could still be served during a database outage; whether
  they are is a Phase 3 design decision, not a default.

## Error monitoring (Sentry, EU)

Optional and off without `SENTRY_DSN`. Built on `@sentry/core` only: a minimal client, a fetch
transport, a scope owned by Tessera. There is no automatic instrumentation; the full `@sentry/node`
SDK was rejected at 77 MB of dependencies.

- **Captured**:
  - unexpected server errors (the gate's `500` path);
  - uncaught exceptions: the process still exits and Heroku restarts it, as before;
  - fatal browser errors. In production builds the browser posts uncaught exceptions and unhandled
    rejections, React render errors included, to `POST /api/client-errors`: same origin, behind
    the session, at most 5 per page and one per message.
- **Sent**: error type, message, stack (file paths without origin or query), environment
  (`TESSERA_ENV`), release (`TESSERA_RELEASE`, or Heroku's `HEROKU_SLUG_COMMIT` when dyno
  metadata is enabled), and tags `source`, `kind` and page path without query or fragment.
- **Never sent**: request headers, cookies or bodies, user identity, server name, breadcrumbs,
  football or customer data. The DSN never reaches the browser.
- **Failures**: a monitoring failure (network, quota, refused DSN) is logged once and never affects
  Tessera.
- **Without Sentry**: browser errors still appear in the Heroku logs, one line each
  (`Erreur navigateur …`).

## Variables

| Variable | Secret | Purpose |
|---|---|---|
| `TESSERA_ENV` | no | `production`, `staging`, `development` or `test`; default `production` when `NODE_ENV=production`. Set `staging` on the staging app |
| `DATABASE_URL` | **yes** | Supabase pooler URL, **session mode** (IPv4, port 5432; Supabase's direct host is IPv6-only, which Heroku does not reach). Absent: database disabled |
| `DATABASE_CA_CERT` | no | Supabase CA certificate (PEM, *Database settings → SSL configuration*): full TLS verification |
| `DATABASE_POOL_MAX` | no | 1 to 20, default 5 |
| `DATABASE_PREPARE` | no | override prepared statements (default off on port 6543, on elsewhere) |
| `TESSERA_DATABASE_REQUIRED` | no | `1` from the phase where customer features depend on the database |
| `TESSERA_SKIP_MIGRATIONS` | no | `1` to skip the release-phase migrations (emergency) |
| `TESSERA_RELEASE` | no | release name for monitoring (default: Heroku commit, if dyno metadata is enabled) |
| `SENTRY_DSN` | semi (server only) | Sentry project DSN, EU region (`*.ingest.de.sentry.io`) |
| `TESSERA_TEST_DATABASE_URL` | local only | test Postgres server for the integration tests; they create and drop their own databases. Never production |

## External setup (manual, once)

These steps need accounts that the repository cannot create. Nothing in the code waits on them:
until they are done, production runs exactly as before, with database disabled and monitoring off.

1. **Supabase (production)**:
   1. Create a project in an **EU region** (Ireland `eu-west-1`, next to Heroku's EU region).
   2. In *Project settings → Data API*, keep exposed schemas to `public` only (never add `tessera`).
   3. Create a dedicated database role for the server, or use the `postgres` role at first.
   4. Copy the **session pooler** connection string into the Heroku Config Var `DATABASE_URL`, and
      the CA certificate into `DATABASE_CA_CERT`.
   5. The next deploy (or *Restart all dynos* plus a deploy) applies the migrations in the release
      phase. `GET /readyz` then shows `"database":"ok"`.
2. **Staging**:
   1. Create a second Heroku app (EU), a Heroku **pipeline** with staging → production, and a
      separate Supabase project.
   2. Staging Config Vars: `TESSERA_ENV=staging`, its own `DATABASE_URL` and its own auth
      variables, plus `PITCHAPI_DATA_TOKEN` (read-only). Give it no production database or
      secrets.
   3. Deploy `main` to staging automatically. Promote to production from the pipeline; production
      then keeps deploying from `main` until the owner switches to promotion-only.
   4. This adds a recurring dyno cost: an owner decision.
3. **Sentry**: create an organisation in the **EU data region** and a Node project, then set
   `SENTRY_DSN` on each app. Optionally enable Heroku dyno metadata (`heroku labs:enable
   runtime-dyno-metadata`) so events carry the commit.
4. **Uptime monitor** (optional): point an external monitor at `GET /readyz`.
