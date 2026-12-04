# Phase 5E — read-only audit (step 1)

Audit date: 2026-12-04. Baseline commit: `934f9bb` (merge of PR #110, phase 5D), deployed on Heroku.
Every finding below was read in the code or measured on the build; production observations were made without an
account. The production URL is never written in the repository; it is shown as `<prod>`.

## Repository and runtime

| Item | State | Evidence |
|---|---|---|
| Branch | `claude/blissful-mendel-1kdvcv`, recreated from `origin/main` at `934f9bb` | `git log` |
| Working tree | clean before the phase | `git status` |
| Remote | `origin` → GitHub `Cordierarn/scoutvision-ai` (public repository) | `git remote -v` |
| Runtime | Node 22 (`engines`), npm 10.9; Python 3.11 in CI (3.13 locally) for the data pipeline | `package.json`, `ci.yml` |
| Framework | React 19 + Vite 6 + Tailwind 3 (client); Node `http` server without a framework (`server/privateServer.ts`); public pages rendered on the server with `renderToStaticMarkup` | `package.json`, `server/site/` |
| Heroku | `release: node dist-server/migrate.js`, `web: node dist-server/production.js`; deployment from `main` (GitHub deployment `tessera`, status `success` for `934f9bb`) | `Procfile`, GitHub deployments API |
| Supabase | Auth (publishable key only; secret keys refused at start-up) and Postgres (schema `tessera`, 5 non-destructive migrations); production answers `/readyz` with `database: ok` | `server/config.ts`, `db/migrations/` |
| Stripe | Test mode only, off by default (`TESSERA_BILLING=off`); `live` and `sk_live_`/`rk_live_` keys refused | `server/config.ts:329-356`, [stripe-live-runbook.md](stripe-live-runbook.md#audit) |
| CI | `frontend`, `python`, `site` jobs on every PR and push to `main`; 5E adds `supply-chain` | `.github/workflows/ci.yml` |
| Production config | Heroku Config Vars are not readable from this session: the auth mode, billing and entitlements settings are inferred from public behaviour only (login page served by the Supabase account bundle, `/readyz` database `ok`) | — |

## Routes

| Route | Audience | Notes |
|---|---|---|
| `/` | public without a session (landing); the application with a session | `Vary: Cookie` |
| `/features`, `/pricing`, `/help` | public | indexable only with `TESSERA_SITE_INDEXING=on` |
| `/legal`, `/privacy`, `/terms` | public | drafts, always `noindex` |
| `/contact` | public, only with `TESSERA_CONTACT_EMAIL` | 404 otherwise |
| `/robots.txt`, `/sitemap.xml`, `/social/tessera-1200x630.png` | public | |
| `/healthz`, `/readyz` | public | liveness (`ok`), readiness (data and database state only) |
| `/compte/connexion`, `/compte/inscription`, `/compte/*` | public account pages (sign-in bundle, no application code) | |
| `/auth/confirm` | public, e-mail link landing (PKCE flow id `f`) | fixed internal redirects only |
| `/login` | legacy sign-in, 302 to `/compte/connexion` in Supabase modes | |
| `/api/account/*` | public endpoints for sign-in, sign-up, recovery; authenticated for profile, password, entitlements | same-origin check on every POST |
| `/api/auth/*` | legacy session endpoints | |
| `/api/billing/webhook` | Stripe only (signature), 404 when billing is off | |
| `/api/billing/*` | authenticated, same-origin | 404 when billing is off |
| `/api/scout-report`, `/api/ai/compare`, `/api/ai/hunter`, `/api/ai/opposition` | authenticated, Pro plan (quota `ai.requests`) | |
| `/api/ai/betting*` | owner only | |
| `/api/client-errors` | authenticated, same-origin | |
| `/data/*`, `/cdn/*` | authenticated; `/data` files filtered by plan | 401 without a session |
| other navigations | authenticated (application), 302 to sign-in otherwise | |

## Free / Pro (catalogue `server/entitlements/plans.ts`, `ENTITLEMENTS_VERSION = 3`)

| Capability | Free | Pro | Owner |
|---|---|---|---|
| Player base, profiles, shot maps, heatmaps, small samples, team analysis, pass networks | yes (latest season, five leagues) | yes (all seasons, all competitions) | yes |
| Comparison, similar players, prospect hunter, watchlist, scouting reports | yes | yes | yes |
| CSV and PDF exports | no | yes | yes |
| AI (scout report, comparison, hunter assistant, opposition) | no (0/day) | 20 per day, 200 per month, global daily cap 500 | yes |
| Recruitment, market values and contracts | withheld for every customer until `TESSERA_DATA_RIGHTS` confirms the right | withheld | yes |
| Forecasts, betting lab, laboratory | never in an offer | never | yes |

No price is stored in the catalogue; the Pro amount is read from Stripe (test mode) at run time. Nothing in this
phase changes the catalogue, the plans or their rules.

## Data read and written

| Store | Read | Written | Personal data |
|---|---|---|---|
| Supabase `auth.users`, `auth.sessions` | e-mail, confirmation, session | never by Tessera (Supabase Auth writes) | e-mail, display name (metadata) |
| `tessera.profiles` | status, display name | first verified request, profile edit, admin CLI | user id, display name |
| `tessera.owners` | owner flag | admin CLI | user id, operator name (free text) |
| `tessera.auth_flows` | PKCE verifier (sealed) | sign-up, recovery; deleted on use, purged after expiry | none in clear |
| `tessera.plan_assignments` | plan | admin CLI | user id, operator name, note |
| `tessera.usage_counters`, `usage_totals` | AI quotas | each AI call | user id (counters only) |
| `tessera.billing_customers`, `billing_subscriptions`, `stripe_webhook_events` | billing state | Stripe sync and webhooks (test mode) | user id, Stripe ids; no payload stored |
| `/data` files (PitchAPI) | football data | data refresh job | none |
| Browser `localStorage` | watchlist, reports, filters, theme | the browser | per-account namespace; never sent to the server |
| Stripe (test) | — | customer with e-mail and `tessera_user_id` | e-mail |
| AI providers | — | structured football facts only | none |

## Database and RLS

- RLS is enabled on all nine business tables, with **no policy**. Every privilege is revoked from `public`, `anon` and
  `authenticated` (`db/migrations/0001_schema_prive_tessera.sql`); tests assert it
  (`server/account/store.integration.test.ts`, `server/billing/store.integration.test.ts`). The browser roles of
  Supabase therefore cannot read or write the schema through PostgREST.
- The server connects with a single `DATABASE_URL`. `docs/database.md` allows a dedicated role or `postgres` at first;
  the production role is not visible from here. With the table owner or `postgres`, RLS does not apply to the
  server's queries: **user isolation is enforced in application code** (`WHERE user_id = …` with the id taken from
  the verified token, never from the request). Gate `TECH-DB-ROLE`.
- Inter-user isolation is covered by the existing integration tests on a disposable Postgres in CI
  (`TESSERA_REQUIRE_DB_TESTS=1`), not by production tests.

## Stripe and Supabase dependencies

| Feature | Supabase | Stripe |
|---|---|---|
| Sign-in, sign-up, recovery, sessions | Auth (JWKS, sessions, e-mails) | — |
| Profiles, owner, plans, quotas | Postgres `tessera` | — |
| Pro subscription (test mode) | Postgres (billing tables) | Checkout, portal, webhooks, subscription list |
| Public pages | — | — |
| Data, AI | Postgres for quotas only | — |

## SEO

Verified in production after the 5D merge (PR #110 closing comment): every public page answers 200 with a title,
canonical URL, Open Graph tags and `noindex, nofollow` (meta and `X-Robots-Tag`); JSON-LD on `/`; `robots.txt`
disallows the application, API and data paths and has no `Sitemap` line while indexing is closed; `sitemap.xml`
lists the four finished pages on the configured origin. 5E adds a guard test (`server/site/indexingGuard.test.ts`).
No submission to search engines was made.

## Authenticated tests

No dedicated production test account and no production credentials are available in this session. Per the brief,
authenticated production tests were **not run** and are not claimed (gate `TECH-AUTH-SMOKE-PROD`). What exists:

- the CI integration tests on a disposable database (isolation, plans, quotas, billing in test mode, owner);
- `npm run verify:entitlements -- <instance> --expect <free|pro|owner>` for a real instance, with credentials on stdin;
- the smoke test to run once a dedicated account exists:

| Step | Expected |
|---|---|
| Sign in with the Free test account, reload after the access token expires | session refreshed silently |
| `/data/index.json`, a player file, `/api/account/entitlements` | Free scope only, no market values |
| `/api/scout-report` | 403 (plan) |
| Recruitment page | shown as unavailable; dataset 403 |
| Another account's data | impossible by construction (no endpoint takes a user id) |
| Sign out, then `/data/index.json` | 401 |
| Network panel during the session | no request to an analytics or monitoring host carrying an e-mail or name |
| Pro test account | same, plus AI quota and exports; Stripe only in test mode |

## Baseline (before any change, commit `934f9bb`)

Commands run in sequence by a script, same steps as CI, Node 22.23.5, npm 10.9.9, Python 3.13.18:

| Step | Command | Result |
|---|---|---|
| Frozen install | `npm ci` | ok (12 s) |
| Production audit | `npm audit --omit=dev --audit-level=high` | 0 vulnerabilities |
| Full audit | `npm audit` | **3 vulnerabilities in dev tooling** (tinypool critical ×2, @vitest/mocker moderate) — pre-existing, fixed in 5E |
| Lint | — | the repository has no linter; `tsc` is the static gate |
| Types | `npx tsc --noEmit -p .` | ok |
| Unit and integration tests | `npm test` | 1,676 passed, 63 skipped (database tests skip without `TESSERA_TEST_DATABASE_URL`; they run in CI) |
| Python | `npm run test:data` | 343 OK (174 s) |
| Brand | `npm run brand:build -- --check` | up to date |
| Build | `npm run build` | ok; server bundle 418,539 B |
| Public pages in Chromium | `npm run check:site` | all checks passed (axe 0 violations) |
| Lighthouse CI | `npx @lhci/cli@0.16.1 autorun` | all assertions passed (4 URLs × 3 runs) |
| E2E | — | no end-to-end suite exists beyond `check:site` and `verify:private` |

No baseline step failed except the pre-existing dev-tooling audit, which is not a regression of this phase.

## Baseline after phase 5E

Same script and environment, run on the phase 5E tree:

| Step | Before (`934f9bb`) | After (5E) |
|---|---|---|
| `npm ci` | ok | ok |
| `npm audit --omit=dev` | 0 | 0 |
| `npm audit` | 3 (2 critical, 1 moderate, dev tooling) | **0** |
| `tsc` | ok | ok (one unused `@ts-expect-error` found by this run, fixed before the PR) |
| Vitest | 1,676 passed, 63 skipped | 1,729 passed, 63 skipped (122 files) |
| Python | 343 OK | 343 OK |
| Brand check | ok | ok |
| Build | ok; server bundle 418,539 B | ok; server bundle 433,859 B (+15 kB: logging, launch check entry) |
| Client assets | 2,722,445 B; public site script 1,319 B | 2,723,904 B; public site script 2,778 B (analytics providers, inert by default); application bundles unchanged byte for byte |
| `check:site` | all passed | all passed, with 28 new privacy checks (no cross-origin request, no analytics tag) and the 640 px width |
| Lighthouse CI | all assertions passed | all assertions passed |
| `check:launch` | — | exit 1, `READY WITH MANUAL GATES` (expected) |
| `check:secrets -- --history` | — | no probable secret |
| SBOM | 223 production components | 223 production components |
