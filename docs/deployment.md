# Private deployment

ScoutVision runs online as a **private, single-user** instance. The repository is public; the
PitchAPI data, the AI keys and the credentials are not. One Node server sits in front of
everything and refuses every private resource without a valid session.

## Host: Heroku, one Basic dyno

- The app needs a **Node server** in front of `dist/`, `/data/`, `/cdn/` and `/api/` (AI keys,
  private data, image proxy). Heroku runs it as a plain `web` process: no Docker, no serverless
  rewrite, no move to Next.js. ScoutVision stays React + Vite + Node.
- HTTPS on `<app>.herokuapp.com`, Config Vars for the secrets, deploys from GitHub, custom domain
  possible later.
- **Basic dyno**: 512 MB of RAM, never sleeps. A purely static host is excluded: it would publish
  whatever the build contains.

### Cost

| Item | Amount |
|---|---|
| Heroku Basic dyno | 7 USD per month |
| GitHub Student Developer Pack | up to 13 USD of Heroku credit per month, for 24 months |
| Expected net cost for one Basic dyno | 0 USD per month, while the student offer applies |

Heroku asks for a credit card. Usage above the monthly credit can be billed, and unused credit
does not roll over to the next month. Nothing else is needed: no add-on, no database, no disk.

### How Heroku builds and runs it

- **Build** (Heroku Node.js buildpack, on every deploy): Node from `engines.node` in
  `package.json` (`22.x`), `npm ci` with the dev dependencies, `npm run build` (client into
  `dist/`, server into `dist-server/production.js` and the migration runner into
  `dist-server/migrate.js`), then the dev dependencies are pruned. The
  checkout has no `public/data` (git-ignored): the slug never contains private data. Measured on
  a clean copy: slug about 25 MB compressed, `dist/` 2.2 MB, no source maps.
- **Release phase**: `Procfile` → `release: node dist-server/migrate.js` runs before each new
  release goes live and applies the SaaS database migrations. Without `DATABASE_URL` it does
  nothing and succeeds; if a migration fails the release is refused and the previous one keeps
  serving. See [database](database.md#migrations).
- **Start**: `Procfile` → `web: node dist-server/production.js` (the same command as `npm start`,
  without an npm process in between: less memory, `SIGTERM` reaches the server directly). The
  server listens on `0.0.0.0:$PORT` immediately (Heroku allows 60 s to bind) and refuses to start
  without valid authentication variables.
- **Data at runtime**: right after start, the server downloads the private release with
  `PITCHAPI_DATA_TOKEN` (about 6 s). Heroku's filesystem is ephemeral and every dyno restarts at
  least once a day, on each deploy and on each Config Var change: the download simply runs again.
  Until it finishes, `/data/*` answers `503` (after login) and the app shows its loading error,
  never stale or partial data.
- **Router**: Heroku's router is the only way in. It appends the client address to the right of
  `X-Forwarded-For` and sets `X-Forwarded-Proto`; the server trusts these headers only on a dyno
  (`DYNO` is set). It closes a request after **30 s** without a first byte (error H12): the AI
  endpoints therefore stop at 25 s and answer themselves; if the correction pass of a report has
  no time left, the first text is kept and its faulty sentences are removed.
- **HTTPS**: `*.herokuapp.com` also accepts plain HTTP. The server redirects any HTTP `GET`/`HEAD`
  to HTTPS (`301`) and refuses other HTTP methods, so the `Secure` cookie is always set over HTTPS.
- **Health**: `GET /healthz` (liveness) answers `ok`; `GET /readyz` (readiness) answers `200` or
  `503` with states only: football data installed, SaaS database state (informational until
  `TESSERA_DATABASE_REQUIRED=1`). No secret, path, host, release name or stack. Heroku's common
  runtime has no configurable HTTP health check; the routes serve `npm run verify:private` and any
  external monitor. See [database](database.md#readiness-semantics).
- **Errors**: unexpected server errors, uncaught exceptions and fatal browser errors
  (`POST /api/client-errors`, behind the session) go to Sentry (EU) when `SENTRY_DSN` is set, and to
  the logs in any case. See [database](database.md#error-monitoring-sentry-eu).

### Measured on a local copy built and started like a dyno

| Moment | RSS | heapUsed | external |
|---|---|---|---|
| Server started | 87 MB | 9 MB | 17 MB |
| Data installed | 95 MB | 9 MB | 14 MB |
| After login, player database, profile, PDF, comparison, team analysis, recruitment, season change | 86 to 97 MB | ≤ 13 MB | ≤ 6 MB |
| Peak (10 simultaneous failed logins, scrypt) | **215 MB** | 10 MB | 6 MB |

The data files are streamed from disk, never loaded into memory. Disk: archive 66 MB, deleted
right after extraction; data 296 MB once installed; during a refresh the old and new copies
coexist briefly (about 660 MB with the archive).

## Architecture

```
Browser ──HTTPS──► Heroku router ──► node dist-server/production.js (web dyno)
                                     │
                                     ├─ /healthz, /login, login bundle, /logo.svg   public
                                     ├─ /features, /pricing, /help, legal drafts,   public pages rendered by the server
                                     │  /robots.txt, /sitemap.xml, site bundle      (server/site, site.html)
                                     ├─ /api/auth/login|session|logout              public endpoints
                                     └─ session guard (server/privateServer.ts)
                                          ├─ / (application when signed in,        dist/
                                          │     landing page without a session), /assets/*
                                          ├─ /data/*.json                          public/data (downloaded at boot, outside dist/)
                                          ├─ /cdn/images/(players|teams)/<id>.webp cdn.pitchapi.dev (fetched server side)
                                          └─ /api/scout-report, /api/ai/*, /api/betting/*  Claude (ANTHROPIC_API_KEY), Gemini as fallback
```

- `npm run build` produces `dist/` (application + login page, **no data**: `copyPublicDir` is
  off) and `dist-server/production.js` (the server, bundled by Vite, no extra dependency).
- At boot the server downloads `scoutvision-data.tar.gz` from the private `scoutvision-data`
  release with `PITCHAPI_DATA_TOKEN` (first download retried after 30 s, 1, 2, 4… up to 15 minutes
  while no data is installed), extracts it into a fresh, unique work folder
  (`.scoutvision-sync/`, next to the data folder, never served) and swaps it in; two runs never
  overlap. It checks
  the release again every 6 hours (`SCOUTVISION_DATA_REFRESH_HOURS`) and only downloads a new
  archive. The token is a runtime variable: it never reaches the build, the browser or the logs.
- Without a session: `/` and the public pages (phase 5D) are served by the server; any other page
  navigation gets `302 /login?next=…`; any other private request gets `401` and never the content.
  The login page (`login.html`) and the public pages (`site.html`) are separate bundles; their files
  are read from the build manifest and are the only public assets (their scripts and stylesheets, the
  theme script and the font files they declare), with `/logo.svg` and `/social/tessera-1200x630.png`.
- Public pages (`server/site/`, `components/site/`): rendered by the server with React
  `renderToStaticMarkup` into the `dist/site.html` template, head written per route (title,
  description, canonical, Open Graph, X card, JSON-LD on `/`), no hydration and no application
  code. `/` answers `Vary: Cookie`: the same address is the application for a signed-in user.
  Canonical and sitemap addresses use `TESSERA_PUBLIC_ORIGIN` / `SCOUTVISION_PUBLIC_ORIGIN` when
  set, else the validated request host. `vite dev` renders them too; `vite preview` does not.
- `vite dev` and `vite preview` mount the same guard and always listen on `127.0.0.1` only: a
  development server exposes sources and a module channel by nature, so another device reaches
  ScoutVision through the production server (`npm run build && npm start`), never through Vite.
  Without the three auth variables they run in an explicit **open local mode** (warning in the
  terminal, no logout button). Any `Host` header other than a loopback name gets `403` (DNS
  rebinding: a web page rebound to 127.0.0.1 cannot read the local data or call the API). With the
  auth variables, Vite's hot-reload WebSocket is closed to any connection without a valid,
  non-revoked session (the login page itself has no hot reload in development), and module
  requests over that channel are disabled. The production server refuses to start without them. In development, a Vite
  plugin also refuses to load any file of `public/data`, `dist`, `.cache` or `.env*` as a
  module, whatever the URL (`/@id/`, `@/` alias, absolute path, `?import`, `?raw`), and a request
  without a session only reaches Vite for an allow list: the Vite client and the source files
  of the login page. Any other file of the checkout (data, screenshots, exported reports,
  untracked files) answers `401`.

## Authentication

This section describes the **historical accounts** (mode `legacy`, production today). Customer
accounts with Supabase Auth, their modes (`legacy`, `supabase_test`, `supabase`), activation and
rollback are in [authentication](authentication.md).

| Part | Choice |
|---|---|
| Accounts | the owner, `SCOUTVISION_AUTH_USER` (a login of your choice, never published), with full access; optionally one **pro** account (`SCOUTVISION_PRO_USER`, see below); no sign-up, no reset, no third-party login |
| Password | stored only as a scrypt hash (`node:crypto`, N = 2^16, r = 8, p = 2, 16-byte salt, one of the OWASP parameter sets: 64 MiB per check) in `SCOUTVISION_AUTH_PASSWORD_HASH` |
| Check | constant-time comparison; the hash is always computed, even for a wrong username: same message (« Identifiants incorrects. ») and similar time |
| Session | HMAC-SHA256 signed token (user, role, expiry, id, fingerprint of that account's password hash) in cookie `__Host-sv_session`: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, 7 days for the owner, 1 day for the pro account. A token issued before the pro account existed (no role) is read as the owner's only if its user and password fingerprint are the owner's |
| Logout | `POST /api/auth/logout`: cookie cleared, token id revoked immediately on the server |
| Rate limit | 5 failed logins per IP per 15 minutes, then `429` with `Retry-After`; the attempt is counted **before** the hash is computed, so a burst of parallel requests cannot exceed it; at most 2 password checks at once (memory bounded), extra requests get `429`; above 50 failures across all IPs per 15 minutes, checks run one at a time with a 1 s delay |
| Known device | after a successful login the browser also keeps `__Host-sv_device` (`HttpOnly`, `Secure`, `SameSite=Strict`, 180 days, signed, kept after logout). It grants no access by itself; it only gives that browser its own password-check slot, outside the slowdown, so strangers flooding the login cannot keep the owner out (OWASP "device cookies"). It is tied to the current password: changing the password or the session secret voids it. After 3 failed checks with the same device cookie it loses its slot for the window, and when the slot is busy the request uses the normal queue. The per-IP limit still applies |
| Browser | no token in `localStorage` or `sessionStorage`, no secret in the bundle; the password only lives in the form state until the POST |

Endpoints: `POST /api/auth/login` (`{ username, password }` → `{ authenticated, user, role }` + cookie),
`GET /api/auth/session` (`{ authenticated: true, user, role, provider, appAccess, storageNamespace }` or
`{ authenticated: false }`; `role` is `owner`, `pro` or, for Supabase accounts, `member`), `POST /api/auth/logout`.
Every role except owner is refused Pronostics, Labo paris and the Laboratory (`403`).

### Pro account

An optional second account with the whole app **except the Pronostics page** (its six tabs, the
betting lab included). Hiding the menu entry is not the protection: the role is written in the
signed session token at login (from the account whose credentials matched, never from the
browser) and checked again on every request. For the pro role the server answers `403`
(`{ "error": "Accès réservé." }`, never the content) to:

- `/data/forecast.json` and everything under `/data/forecast/` (replays, market benchmark, betting
  suggestions), and any path containing `/data/forecast`, case-insensitive (this also covers the
  project files that `vite dev` would serve under `/public/…` or `/@fs/…`);
- every `/api/ai/betting-…` route (betting lab assistant).

The rule (`forbiddenForRole` in `server/privateServer.ts`) runs on the decoded, normalised path
before any file read or API call, so encoded characters, double slashes, `./` and `../`
segments, a query string or a trailing slash change nothing. `403` rather than `404`: the code is
public, so hiding that these resources exist protects nothing, and `403` keeps « signed in but not
allowed » distinct from a missing file. Without a session the answers stay `401` / `302`.

The pro account may use the AI functions (reports, comparison, opposition, prospect hunter) at
most **20 times per day** (Paris time), all functions together; the 21st call answers `429` with a
French message. The counter lives in memory and restarts with the dyno. Its session lasts 1 day.

In the browser, `GET /api/auth/session` returns the role; for the pro account the navigation does
not show Pronostics and any request to open that view leads to Team analysis (`viewAllowed` and
`resolveView` in `services/authService.ts`), so the app never asks for a refused resource. This is
convenience only: an unknown or missing role is shown as the owner's, and the server stays the
only protection.

### CSRF and origin

The session cookie is `SameSite=Lax`: browsers do not send it on cross-site POST, fetch or
iframe requests. On top of that, every mutation (`login`, `logout`, `/api/*` POST) must carry an
`Origin` (or `Referer`) equal to the site origin (`https://` + request host behind the Heroku
router, or `SCOUTVISION_PUBLIC_ORIGIN`) and must not be `Sec-Fetch-Site: cross-site`; the API endpoints
also require `Content-Type: application/json`, which a cross-site form cannot send without a
CORS preflight that the server never grants. No CSRF token is needed for this same-origin,
single-user app. All GET endpoints are read-only.

### Security headers

`Content-Security-Policy` (`default-src 'self'`, scripts, styles and fonts from the site only (fonts are
self-hosted, no third-party font host), flag images from `flagcdn.com`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`,
`Referrer-Policy: same-origin`, `Permissions-Policy` (camera, microphone, geolocation, payment,
USB off), `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy` and
`Cross-Origin-Resource-Policy: same-origin`, `X-Robots-Tag: noindex, nofollow` (removed only on the
finished public pages when `TESSERA_SITE_INDEXING=on`), and
`Strict-Transport-Security` only when the request arrived over HTTPS (the Heroku router sets
`X-Forwarded-Proto`). HTML is `no-store` (public pages: `no-cache` with an ETag); private files are `private`. No source maps are
published.

## Variables

Never prefix any of these with `VITE_`: the build refuses it. All are read by the server at
**runtime**; none is needed at build time.

| Variable | Secret | Purpose |
|---|---|---|
| `SCOUTVISION_AUTH_USER` | no | the owner account (your own login; keep it out of the repository), full access |
| `SCOUTVISION_AUTH_PASSWORD_HASH` | yes | scrypt hash from `npm run auth:secret` |
| `SCOUTVISION_SESSION_SECRET` | yes | 32 random bytes (base64url) signing the sessions of both accounts |
| `SCOUTVISION_PRO_USER` | no | optional pro account (everything except Pronostics); must differ from the owner's, case-insensitive |
| `SCOUTVISION_PRO_PASSWORD_HASH` | yes | its scrypt hash from `npm run auth:secret -- --pro`; set both pro variables or neither, otherwise the server refuses to start |
| `PITCHAPI_DATA_TOKEN` | yes | fine-grained GitHub token, read-only access to the releases of `Cordierarn/PitchApi-big-5` |
| `ANTHROPIC_API_KEY` | yes (one AI key) | Claude writes every AI text (reports, grounded summaries, betting assistant); absent with no Gemini key: the AI functions answer "not configured" |
| `CLAUDE_MODEL` | no | Claude model, default `claude-opus-5-5` |
| `CLAUDE_EFFORT` | no | Claude effort, default `low` |
| `GEMINI_API_KEY` | no | Gemini: alone, or fallback behind Claude |
| `GEMINI_MODEL` | no | optional, first Gemini model of the writing chain |
| `DATABASE_URL` | yes | optional in Phase 2: Supabase Postgres (EU) session-pooler URL; see [database](database.md#variables) for `DATABASE_CA_CERT`, `DATABASE_POOL_MAX`, `TESSERA_DATABASE_REQUIRED`, `TESSERA_SKIP_MIGRATIONS` |
| `TESSERA_ENV` | no | `production` by default on Heroku; `staging` on a staging app |
| `SENTRY_DSN` | semi | optional error monitoring (Sentry); never sent to the browser. Only an EU-region DSN (`*.de.sentry.io`) is accepted: any other `sentry.io` DSN leaves monitoring off with a start-up warning (phase 5E). See [observability](launch/observability.md#error-monitoring) |
| `TESSERA_AUTH_MODE` | no | `legacy` (default), `supabase_test`, `supabase`; with `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `TESSERA_PUBLIC_ORIGIN`, `TESSERA_SIGNUP`: see [authentication](authentication.md#heroku-config-vars) |
| `TESSERA_ENTITLEMENTS` | no | `off` (default: behaviour unchanged) or `enforce` (plans, data scope and AI quotas for Supabase customer accounts; needs `TESSERA_AUTH_MODE=supabase` and the database): see [entitlements](entitlements.md#rollout) |
| `TESSERA_AI_GLOBAL_DAILY_CAP` | no | daily ceiling of customer AI calls when entitlements are enforced (default 500, `0` switches customer AI off) |
| `TESSERA_BILLING` | no | `off` (default) or `test` (Stripe **test mode** only; `live` is refused). With `STRIPE_SECRET_KEY` (secret, `sk_test_`/`rk_test_` only), `STRIPE_WEBHOOK_SECRET` (secret), `TESSERA_BILLING_PRICE_PRO`, `TESSERA_BILLING_TEST_ACCOUNTS`, optional `STRIPE_PORTAL_CONFIGURATION`; needs `TESSERA_AUTH_MODE=supabase`, `TESSERA_ENTITLEMENTS=enforce` and the database. An incomplete setting only disables billing: see [billing](billing.md#switch-and-variables) |
| `TESSERA_SITE_INDEXING` | no | `on` opens search indexing of the finished public pages (`index, follow`, `Sitemap:` line in `robots.txt`). Off by default: every page says `noindex`. Legal drafts are never indexed. Open it only after the legal pages, trademark and data rights are cleared |
| `TESSERA_CONTACT_EMAIL` | no | public contact address; when set and valid, `/contact` shows it (mailto link, no form). Absent: no contact page |
| `TESSERA_ANALYTICS` | no | `off` (default), `plausible` or `umami`: audience measurement of the public pages only, with `TESSERA_ANALYTICS_SITE` (site id or domain) and `TESSERA_ANALYTICS_ENDPOINT` (collector origin; default `https://plausible.io` for Plausible, required for Umami). Off: no tag, unchanged CSP, no request. Activation is an owner gate: see the [analytics plan](phase-5d/analytics-plan.md#provider-decision-owner-gate) |
| `TESSERA_LEGAL_ENTITY`, `TESSERA_LEGAL_REGISTRATION`, `TESSERA_LEGAL_ADDRESS`, `TESSERA_LEGAL_PUBLICATION_DIRECTOR`, `TESSERA_LEGAL_HOSTING`, `TESSERA_LEGAL_MEDIATOR`, `TESSERA_LEGAL_REVIEW` | no | publishable identity checked by `npm run check:launch` (with `TESSERA_CONTACT_EMAIL`); read by nothing else today. Values never printed: see [legal readiness](launch/legal-readiness.md#publishable-identity-checklaunch) |
| `TESSERA_DATA_RIGHTS` | no | confirmed data rights, comma-separated (known value: `transfermarkt`); empty by default, which withholds market values, contracts and Recruitment from customer accounts when entitlements are enforced: see [entitlements](entitlements.md#data-rights). Activation is checked with `npm run verify:entitlements` ([procedure](entitlements.md#activation-procedure)) |

`NODE_ENV=production` and `PORT` are set by Heroku; the Node version comes from `engines.node`.

Optional: `SCOUTVISION_PUBLIC_ORIGIN` (extra accepted origin, e.g. a custom domain),
`SCOUTVISION_DATA_REFRESH_HOURS` (default 6), `SCOUTVISION_DATA_DIR`, `SCOUTVISION_TRUST_PROXY`
(automatic on a dyno), `SCOUTVISION_HTTPS_REDIRECT` (automatic behind the proxy),
`SCOUTVISION_AI_DEADLINE_MS` (25 000 on a dyno), `SCOUTVISION_COOKIE_SECURE` (default on),
`SCOUTVISION_HSTS`. `SCOUTVISION_DATA_REFRESH_HOURS` is clamped between 1 and 168.

`PITCHAPI_DATA_TOKEN` here is a **separate**, read-only token: the GitHub Actions secret of the
same name has write access to publish the data and should not be reused on the server.

## First deployment (Heroku dashboard)

1. **Student credit**: claim the Heroku offer of the GitHub Student Developer Pack, then add the
   card Heroku asks for (Account settings → Billing).
2. **Generate the credentials locally** (nothing is written to disk):
   ```bash
   npm run auth:secret
   ```
   It prints a strong password (store it in your password manager), its hash and a session
   secret. To hash a password you chose instead, pipe it in:
   `npm run auth:secret -- --stdin` (never as an argument: it would stay in the shell history).
   Clear the terminal afterwards.
3. **Create a read-only GitHub token** (GitHub → Settings → Developer settings → Fine-grained
   tokens): repository `Cordierarn/PitchApi-big-5` only, permission *Contents: Read-only*.
4. **Create the app**: New → Create new app, region Europe. *Resources*: dyno type **Basic**.
5. **Config Vars** (*Settings* → *Reveal Config Vars*): `SCOUTVISION_AUTH_USER` (your login),
   `SCOUTVISION_AUTH_PASSWORD_HASH`, `SCOUTVISION_SESSION_SECRET`, `PITCHAPI_DATA_TOKEN`,
   `ANTHROPIC_API_KEY` (and optionally `CLAUDE_MODEL`, `GEMINI_API_KEY`). Nothing goes into the repository.
6. **GitHub**: *Deploy* → Deployment method **GitHub** → connect `Cordierarn/scoutvision-ai` →
   *Enable Automatic Deploys* from `main` (every push to `main` deploys), or *Deploy Branch* for a
   manual deploy. No Heroku secret is needed in the repository or in GitHub Actions.
7. After the build, *More* → *View logs* shows `ScoutVision en écoute…` then
   `Données installées…`. Check from your own machine that nothing private answers without a
   session:
   ```bash
   npm run verify:private -- https://<app>.herokuapp.com
   ```
8. Open the URL and sign in with the owner login and password.

The same steps work with the Heroku CLI (`heroku create`, `heroku ps:type web=basic`,
`heroku config:set NAME=value`, `git push heroku main`); typing a secret on the command line keeps
it in the shell history, so prefer the dashboard for the secret values.

## Operations

- **Logs**: one JSON line per event (`ts`, `level`, `event`, fields), every response carries `X-Request-Id`
  (the Heroku router's id is reused), e-mails, tokens, keys, cookies and sensitive query parameters are redacted.
  `/healthz` answers `GET` and `HEAD` only. Incident runbook: [observability](launch/observability.md#incident-runbook).
- **Launch readiness**: `heroku run node dist-server/launch.js` prints the launch gates verdict for the instance
  (exit code 1 until every gate is lifted and the owner's GO is recorded); see
  [launch gates](launch/PHASE_5E_LAUNCH_GATES.md).

- **Create the pro account**: run `npm run auth:secret -- --pro` (or `-- --pro --stdin` for a password
  you chose), add `SCOUTVISION_PRO_USER` and `SCOUTVISION_PRO_PASSWORD_HASH` to the Config Vars, keep
  the existing session secret, save. The start-up log then says `compte pro configuré`. Check it from
  your machine (credentials on standard input, never as arguments):
  ```bash
  printf '%s\n%s\n' "<pro user>" "<pro password>" | npm run verify:private -- https://<app>.herokuapp.com --pro
  ```
- **Revoke the pro account**: delete the two `SCOUTVISION_PRO_*` Config Vars and save; every pro
  session and device cookie stops working at the restart, the owner stays signed in. To only cut
  its current sessions, give it a new password hash (`npm run auth:secret -- --pro`).
- **Change the password**: run `npm run auth:secret` (or `-- --stdin`), replace
  `SCOUTVISION_AUTH_PASSWORD_HASH` in the Config Vars, save (Heroku restarts the dyno).
  Every existing session and every known-device cookie becomes invalid, because both carry a
  fingerprint of the hash.
- **Revoke every session** without changing the password: replace `SCOUTVISION_SESSION_SECRET`
  with a new value (`npm run auth:secret` prints one) in the Config Vars and save.
- **Log out**: « Se déconnecter » at the bottom of the sidebar. The cookie is cleared and the
  session id revoked on the server.
- **Redeploy**: push to `main` (automatic deploys), or *Deploy* → *Manual deploy* → *Deploy
  Branch*. *More* → *Restart all dynos* restarts without a build (the data is downloaded again).
- **Data update**: the weekly workflow publishes a new `scoutvision-data` release; the server
  picks it up within 6 hours, at the next daily dyno restart, or right away with *Restart all
  dynos*.
- **Local development with authentication**: put the three `SCOUTVISION_*` variables in the
  git-ignored `.env.local`; `npm run dev` then shows the login page on `http://localhost:3000`.
  Without them, the local server stays open.

## Limits

- Revoked session ids are kept in memory: a token stolen **and** used after a logout followed by a
  server restart stays valid until its expiry (7 days). Rotating `SCOUTVISION_SESSION_SECRET`
  invalidates everything at once.
- The login rate limit and the revocation list are per dyno and in memory: one dyno here, and
  both reset at each daily restart. The client IP is the right-most `X-Forwarded-For` entry, the
  one appended by the Heroku router; left-most entries come from the client and are ignored.
- After each dyno restart (at least daily, on deploys and Config Var changes), private data is
  unavailable for the few seconds of the download; a failing GitHub release keeps it unavailable
  until a retry succeeds (30 s, 1, 2, 4… up to 15 minutes between attempts).
- An AI request is cut at 25 s by the server (30 s by the Heroku router): a very slow model
  answer is reported as unavailable instead of timing out silently.
- Data kept in the browser by the app (scouting dossiers, watchlist, saved filters) stays in that
  browser's `localStorage` after logout; it is the user's own data on the user's own device.
- Flags are loaded from `flagcdn.com` (public images keyed by country code).
