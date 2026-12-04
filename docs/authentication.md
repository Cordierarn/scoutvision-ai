# Customer authentication (Supabase Auth)

Tessera is moving from the historical environment-configured accounts (one owner, one optional
"pro" account, see [deployment](deployment.md#authentication)) to **Supabase Auth** customer
accounts. The switch is controlled by a server-side mode, so a deploy never changes who can sign
in. **Production stays in `legacy` mode** until the activation runbook below is completed.

## Modes

`TESSERA_AUTH_MODE` is a server environment variable. No request parameter, header or cookie can
select or change it.

| Mode | Protects the application | Supabase flows (`/compte/…`, `/api/account/…`, `/auth/confirm`) | Use |
|---|---|---|---|
| `legacy` (default) | historical accounts | absent (404) | production today |
| `supabase_test` | historical accounts | active, but a Supabase session grants **no** application page, data, image or API, not even for the owner | validating Supabase Auth in production without exposing anything |
| `supabase` | Supabase accounts only | active; historical cookies are ignored and `/api/auth/login` answers 410 | after activation |

- **Rollback**: set `TESSERA_AUTH_MODE=legacy` (Config Var change, dyno restart). The historical
  accounts work again at once, Supabase cookies are ignored, and no data is deleted: profiles, the
  owner mapping and Supabase users stay in place for a later attempt.
- **Prerequisites**: the historical variables are required in `legacy` and `supabase_test`. Keep
  them in `supabase` mode too, so rollback works.
- **Database**: any Supabase mode requires the database (`DATABASE_URL`). Its absence or
  misconfiguration stops the server at boot (see [database](database.md#readiness-semantics)).
- **Registration**: public sign-up is **closed** unless `TESSERA_SIGNUP=open`, in every mode.

## Architecture

```
Browser ── /compte/* pages (public bundle, no app code or data) ──┐
        ── POST /api/account/* (same origin, JSON) ───────────────┤
                                                                   ▼
                         Node server (server/account/service.ts)
                           ├─ @supabase/auth-js ──► Supabase Auth (publishable key only, server-side)
                           ├─ jose ──► local JWT verification (project JWKS, or explicit HS256 secret)
                           └─ Postgres ──► auth.sessions / auth.users (read only)
                                           + tessera.profiles / tessera.owners / tessera.auth_flows
```

- **The browser never holds a token.**
  - The server calls Supabase Auth itself and keeps the session in two HttpOnly cookies:
    `__Host-tv_at` (access token) and `__Host-tv_rt` (refresh token).
  - Both cookies are `Secure`, `SameSite=Lax` and `Path=/`. Without HTTPS (local only) they're
    named `tv_at` and `tv_rt`.
  - Response bodies never contain a token. The browser never runs supabase-js, and no Supabase key
    or database credential reaches it.
- **Why not `@supabase/ssr`**: that package is built for frameworks where the browser also runs
  supabase-js and reads the session cookies. Here, only the server needs the session, so the
  official `@supabase/auth-js` client is used server-side, with no persisted session and no
  automatic refresh. The calls that send an email link use a short-lived client in PKCE mode with
  an in-memory store (see [Email links](#email-links)).
- **Every request** (`identify`):
  1. **Verify the access token locally** (`server/account/tokens.ts`):
     - signature against the project's JWKS (`/auth/v1/.well-known/jwks.json`: ES256, RS256 or
       EdDSA), or HS256 only when `SUPABASE_JWT_SECRET` is set;
     - `iss` must be the project's auth URL, `aud` and `role` must be `authenticated`, `exp` is
       enforced (5 s tolerance);
     - `sub` and `session_id` must be UUIDs, and anonymous sessions are refused;
     - `alg: none`, unknown algorithms and HS256 tokens without a configured secret are refused.
       That blocks the algorithm-confusion attack, where an attacker signs a token with the public
       key as an HMAC secret.
  2. **Refresh if the token has expired.** The server refreshes it once with the refresh token.
     Concurrent requests (several tabs) share that single rotation. New cookies are set, and a
     refused refresh clears them.
  3. **Read the account state** (`server/account/store.ts`), in one indexed query cached for 30 s:
     - does the session row still exist in `auth.sessions`? Logout, "sign out everywhere", a
       password change and session time limits delete or expire it;
     - is the email confirmed, and is the account banned or deleted?
     - what is the profile status, and is the user the owner?
  4. **Deny by default.** If the database or Supabase Auth is unavailable, access is denied (never
     granted) and the cookies are kept. That includes the project's signing keys: when the JWKS
     cannot be fetched, the verifier reports `unavailable` (not `invalid`), so an outage of
     Supabase Auth denies requests without signing anyone out. Only a token whose signature or
     claims are actually refused drops the session.
- **CSRF**:
  - every write (`/api/account/*`, `/api/auth/*`, `/api/*` POST) must carry a same-origin `Origin`
    or `Referer`, and `Sec-Fetch-Site: cross-site` is refused;
  - this comes on top of `SameSite=Lax` cookies;
  - `/auth/confirm` is a `GET` that only consumes a single-use emailed link (PKCE `f` and `code`, or
    a `token_hash`) and redirects to a fixed internal page. It accepts no redirect parameter, so it
    can't be used as an open redirect.

## Accounts, profiles and the owner

- **Identity** is the Supabase Auth user UUID. There is no other password store.
- **Profile**: `tessera.profiles` (migration `0002`).
  - Columns: `user_id` (uuid, primary key; foreign key to `auth.users` with cascade delete when
    that table exists), `display_name` (≤ 80 characters), `account_status`, `created_at`,
    `updated_at`.
  - The profile is created on the first verified request, with status **`pending`**.
- **Access**:

  | Status | Application | Owner-only resources |
  |---|---|---|
  | email not confirmed | account pages only | no |
  | `pending` (new registration) | account pages only, no football data | no |
  | `active` | full application | no |
  | `suspended` | account pages only | no |
  | owner (`tessera.owners`) | full application | Pronostics, Labo paris, Laboratory, betting data and APIs |

- **Owner**: `tessera.owners`, at most one row (unique index on a constant).
  - It can only be written by the administration tool, from a verified user UUID.
  - Never from sign-up, an email address, a display name, user metadata, client state, a request
    parameter or a future subscription.
- **Server-side authorization**:
  - Every role except owner gets `403` on `/data/forecast*`, `/data/lab*` and `/api/ai/betting*`
    (case-insensitive, normalised paths).
  - The 20 AI calls a day limit applies to every non-owner account.
  - The navigation hides the same views (`OWNER_ONLY_VIEWS`), as a convenience only.
  - Since Phase 3, the historical pro account is also refused the Laboratory (product decision:
    owner-only).
- **Administration tool**: `dist-server/admin.js`. It needs `DATABASE_URL`, so on Heroku run it
  with `heroku run`.
  ```bash
  heroku run node dist-server/admin.js show <email or uuid>
  ```
  ```bash
  heroku run node dist-server/admin.js activate <uuid>
  ```
  ```bash
  heroku run node dist-server/admin.js grant-owner <uuid> --by "<operator>"
  ```
  Other commands: `suspend <uuid>`, `pending <uuid>`, `revoke-owner <uuid>`.
  - `show` is read-only and accepts an email.
  - Every command that grants rights takes a UUID, and refuses unconfirmed addresses and a second
    owner.
  - A status change reaches existing sessions within 30 s (the state cache); signing in again
    applies it at once.

## Flows and their protections

| Flow | Endpoint | Protections |
|---|---|---|
| Registration | `POST /api/account/signup` | Closed unless `TESSERA_SIGNUP=open`. Email validated; password ≥ 10 characters, ≤ 72 bytes, letters plus digits or symbols, not containing the address. 5 per hour per IP. Same 202 answer whether the address is new or already registered (Supabase obfuscates existing users). |
| Email confirmation | default link → Supabase `/verify` → `GET /auth/confirm?code=…&f=…` (or a custom `token_hash` link) | Single use; the code is exchanged by the server with a verifier that never leaves it (see [Email links](#email-links)). Opened after 5 minutes: address confirmed, no session, `/compte/connexion?confirme=1`. Reused, unknown or forged → `/compte/connexion?lien=utilise` or `lien=invalide`. |
| Resend confirmation | `POST /api/account/resend` | Same 202 for any address. 5 per hour per IP and 3 per hour per address. |
| Login | `POST /api/account/login` | One message for a wrong email or password. Unconfirmed address reported (Supabase only says so after checking the password). 20 attempts per 15 min per IP; 5 failures per 15 min per address (a success resets it). |
| Logout | `POST /api/account/logout` (`scope: local \| global`) | Session revoked at Supabase, even when the access token has expired (refreshed first), then cookies cleared. Revoked locally at once, whatever the cache. |
| Forgot password | `POST /api/account/recover` | Same 202 for any address. Unknown addresses receive no mail. |
| Reset password | link → `/auth/confirm` → `/compte/nouveau-mot-de-passe` → `POST /api/account/password` | Needs the session opened by the link, which must be opened **within 5 minutes** with the default templates (else `/compte/mot-de-passe-oublie?lien=expire`). The password can then be changed for **15 minutes**: the server reads the session's authentication method in the verified token (`amr`: `recovery`, or `otp` for a `token_hash` link) and refuses any other session with `403 recovery_required`. A session opened with the password cannot change it, so a hijacked or unattended session cannot take the account over. Same password rules. Every **other** session is revoked afterwards (retried once; the answer says so if Supabase did not confirm). |
| Identity | `GET /api/account/me` | Read from the verified session only; never from the request. |
| Profile | `POST /api/account/profile` | Display name only (cleaned, ≤ 80). Any other field in the request is ignored. |

**Account enumeration.** Supabase Auth refuses a second email to the same address within its
per-address window (HTTP 429). Only existing addresses hit that throttle, so Tessera answers it
with the normal 202 on signup, resend and recovery, and logs it. Tessera's own per-IP and
per-address limits still answer 429, because they count requests regardless of whether the
account exists.

## Email links

Tessera works with Supabase's **default email templates** (`{{ .ConfirmationURL }}`), as well as
with custom `token_hash` templates. In both cases the session is opened by the server and the
browser never sees a token.

- **Why not the default implicit flow**: with the implicit flow, `/verify` redirects to
  `redirect_to#access_token=…&refresh_token=…`. The tokens sit in the URL fragment, which only
  browser JavaScript can read. Tessera refuses that design: refresh tokens must never be exposed to
  the page.
- **PKCE flow, verifier kept by the server** (`server/account/pkceFlows.ts`):
  1. On signup, resend and recovery, the server creates a random flow id (256 bits) and sends
     `emailRedirectTo = <origin>/auth/confirm?f=<flow id>`. The SDK runs with `flowType: 'pkce'`
     and a fresh in-memory store, so Supabase receives only the code challenge.
  2. The SDK's verifier entries are encrypted (AES-256-GCM, key derived from the flow id) and stored
     in `tessera.auth_flows` under a different hash of the flow id. The database alone can neither
     rebuild a link nor read a verifier. RLS is on and the browser roles have no rights.
  3. The email link goes to Supabase's `/verify`, which confirms the address and redirects to
     `/auth/confirm?code=<auth code>&f=<flow id>`: a single-use code in the query string, no token.
  4. The callback deletes the row while reading it (`delete … returning`: single use, even with
     concurrent clicks), decrypts the verifier and calls the SDK's `exchangeCodeForSession`. The
     session goes into the HttpOnly cookies, then a `303` to a fixed page. Every redirect ends with
     an empty fragment (`#`), so nothing the provider put in a fragment is carried over, and sends
     `Referrer-Policy: no-referrer`.
  5. An unknown, reused or malformed flow id never reaches Supabase. A code with the wrong flow id
     fails the verifier check. Extra parameters (`next`, `redirect_to`) are ignored. 30 callbacks
     per 10 minutes per IP.
- **The 5-minute window**: Supabase only exchanges a PKCE code within 5 minutes of the email being
  sent (`flow_state` lifetime, not configurable). The email link itself stays valid for the OTP
  lifetime (24 h by default).
  - Confirmation opened later: the address is confirmed anyway; Tessera shows "address confirmed,
    sign in" (`/compte/connexion?confirme=1`) without a session.
  - Recovery opened later: no session can be opened; Tessera sends the user back to the
    forgot-password page with an "expired link" message. The page tells users to open the link
    within minutes.
- **Custom templates** (optional, removes the 5-minute limit for confirmation):
  `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email` (or `type=recovery`). The
  server verifies the hash itself (`verifyOtp`). Both paths stay supported.

## Sign-in and account pages

The pages under `/compte/…` and the legacy `/login` page share one frame and one set of form primitives
(phase 5C.7; decisions and measurements in
[design-system.md](design-system.md#authentication-and-account-pages-phase-5c7)). They changed in
presentation only: the routes, the requests, the server messages, the redirects and the cookies above are
untouched.

- **Frame** (`components/auth/account/AuthShell.tsx`): Tessera horizontal logo, descriptor, one `h1`
  per page, a browser tab title per page (`<page> · Tessera`).
- **Forms** (`AccountPages.tsx`, `LoginPage.tsx`): React Hook Form holds the inputs; the rules live
  in `formRules.ts` and only guide typing, the server keeps its own checks. A typing error is shown
  under its field and linked to it (`aria-invalid`, `aria-describedby`), focus moves to the first
  invalid field, and a corrected field loses its error. A server answer (refused credentials,
  unconfirmed address, rate limit, network failure) is a form-level message; refused credentials
  also mark both fields, clear the password and focus it, as before.
- **Minimum password length** comes from `GET /api/account/config`; no value is written in the page.
- **Where a sign-in leads** is decided by `loginOutcome` (`formRules.ts`) from the server's answer
  only: `appAccess` and a verified internal `next` path open the application, anything else opens
  `/compte`.
- **Account page** (`AccountProfileView`): profile and status badge, plan and data scope, AI quotas,
  subscription, security. It displays what `/api/account/me`, `/api/auth/session` and
  `/api/billing/status` returned, nothing else, and stores nothing in the browser.
- **Unchanged limits of the pages**: sign-up stays closed unless `TESSERA_SIGNUP=open`; there is no
  social sign-in; signing out of all devices is immediate, without a confirmation step.

## Browser storage

- **What lives there**: the watchlist, scouting dossiers, saved filters, custom role presets, table
  columns and Labo paris settings. They are still stored in `localStorage` (server persistence is
  a later phase).
- **Isolation** (`services/userStorage.ts`): keys are namespaced by account, using a namespace the
  server returns in `/api/auth/session`.
  - The historical owner keeps the original keys, so existing data stays as it is.
  - Every other account uses `<key>::<namespace>`; the namespace is a hash, never the login or
    email.
  - No key is readable before the session is verified.
- **Owner adoption**: when the owner first signs in through Supabase, the existing original keys
  of that browser are copied into their namespace once. They are never moved or deleted.
- **Logout** deletes nothing, so no data is lost.
- **Limit**: another account's data stays in that browser, invisible in the application but
  readable with the browser's developer tools on that device, until server persistence exists.

## Supabase project configuration (dashboard)

Required before `supabase_test`:

1. **Authentication → Sign In / Providers → Email**:
   - enable the Email provider;
   - **Confirm email: on**;
   - minimum password length 10;
   - enable leaked-password protection if the plan allows it;
   - turn off "Allow new users to sign up" until registrations open. `TESSERA_SIGNUP` must also
     be `open` for Tessera to accept them.
2. **Authentication → URL Configuration**:
   - Site URL: `https://<tessera origin>`;
   - Redirect URLs: `https://<tessera origin>/**`.
3. **Authentication → Emails → Templates**: the default templates work (see
   [Email links](#email-links)); Site URL and Redirect URLs above must be exact. Tessera-branded versions of
   *Confirm signup* and *Reset password* (same `{{ .ConfirmationURL }}` link, HTML and plain text, no image or
   tracking) are generated in `brand/templates/email/`; how to apply them and the sender checklist:
   [phase-5d/email-production-checklist.md](phase-5d/email-production-checklist.md). Custom templates
   are optional; they let a confirmation link open a session after 5 minutes:
   - *Confirm signup*:
     `<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">Confirmer mon adresse</a>`
   - *Reset password*:
     `<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery">Choisir un nouveau mot de passe</a>`
4. **SMTP**: Supabase's built-in email service is meant for testing only. It has a low hourly
   limit and may only deliver to project team members. Before real users, set **custom SMTP**
   (*Authentication → Emails → SMTP Settings*) with an EU email provider:
   - a domain you control as the sender, with SPF, DKIM and DMARC records;
   - raise *Rate Limits → emails per hour* accordingly.

   SMTP credentials live only in the Supabase dashboard, never in the repository or in Tessera's
   Config Vars.
5. **JWT signing keys** (*Project Settings → JWT Keys*): use asymmetric signing keys, so Tessera
   verifies tokens with the public JWKS and holds no secret.
   - On a project still on the legacy HS256 secret: migrate to signing keys, or set
     `SUPABASE_JWT_SECRET` as a Config Var.
6. **Sessions** (optional, plan-dependent): a time-box or inactivity timeout shortens sessions.
   Tessera honours them through `auth.sessions.not_after`.

## Heroku Config Vars

| Variable | Secret | Purpose |
|---|---|---|
| `TESSERA_AUTH_MODE` | no | `legacy` (default), `supabase_test`, `supabase` |
| `SUPABASE_URL` | no | `https://<project>.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | no (public key, used server-side only) | publishable (`sb_publishable_…`) or legacy anon key. A secret key (`sb_secret_…`) or a legacy `service_role` key (JWT, role read from its payload) is refused at boot, and by the release phase before the running release is replaced |
| `SUPABASE_JWT_SECRET` | yes | only for projects still on HS256 |
| `TESSERA_PUBLIC_ORIGIN` | no | `https://<tessera origin>`: email links and accepted origin |
| `TESSERA_SIGNUP` | no | `open` to accept registrations; anything else keeps them closed |

`SUPABASE_AUTH_URL` (instead of `SUPABASE_URL`) points at a standalone Supabase Auth server, for
local testing.

## Activation runbook

Production has been in `supabase_test` since Phase 3.2: the account flows work on the real project,
the application still runs on the historical accounts, and no Supabase account reaches football
data. The switch to `supabase` is one Config Var and is reversible.

### Reaching `supabase_test` (a new environment, or staging)

1. Configure the Supabase project (above).
2. Set the Config Vars with `TESSERA_AUTH_MODE=supabase_test`, keeping `TESSERA_SIGNUP` closed. The
   application keeps serving through the historical accounts.
3. Create the owner's Supabase user in the dashboard (*Authentication → Users → Add user*, auto
   confirm), then `heroku run node dist-server/admin.js show <email>` and
   `grant-owner <uuid> --by …`.
4. Validate on the real project: recovery email (link opened within 5 minutes), sign in, reload,
   restart the browser, two tabs, sign out, sign out everywhere. `/api/account/me` shows
   `owner: true`, and the application still refuses the Supabase session (test mode).

### Preconditions for `supabase` (all must hold)

1. The Supabase project is configured as described above. In the dashboard, "Allow new users to
   sign up" is **off** and the Site URL is the exact Tessera origin.
2. Config Vars, read with `heroku config:get <NAME>` (never printed in a ticket or a log):
   - `TESSERA_AUTH_MODE` is `supabase_test`;
   - `TESSERA_PUBLIC_ORIGIN` is the exact public origin (email links never follow the request's
     `Host`);
   - `TESSERA_SIGNUP` is unset (registrations stay closed);
   - the historical variables (`SCOUTVISION_AUTH_USER`, `SCOUTVISION_AUTH_PASSWORD_HASH`,
     `SCOUTVISION_SESSION_SECRET`) are still set: they are the rollback.
3. The owner is verified in the database:
   ```bash
   heroku run node dist-server/admin.js show <owner uuid>
   ```
   The line must show the expected address, a confirmed email, status `active` and `PROPRIÉTAIRE`.
   `tessera.owners` holds at most one row (unique index), so this line is the only owner.
4. The owner has run, on production, after the latest deployment: sign in, password recovery (link
   opened within 5 minutes, new password saved within 15), sign in with the new password.
5. `npm run verify:private -- https://<origin>` passes and `/readyz` answers `ready` with
   `database: ok`.

### Cutover

1. Switch the mode:
   ```bash
   heroku config:set TESSERA_AUTH_MODE=supabase
   ```
   Heroku creates a release (the release phase re-validates the configuration and the migrations)
   and restarts the dyno: expect under a minute of restart. Historical sessions stop being read at
   once; nothing is deleted.
2. Check the mode and readiness (no session needed):
   - `GET /api/account/config` → `"mode":"supabase"`, `"signupOpen":false`;
   - `GET /readyz` → `ready`, `database: ok`.
3. Private resources without a session:
   ```bash
   npm run verify:private -- https://<origin>
   ```
4. Owner sign-in at `/compte/connexion`, in the browser that holds the existing watchlist and
   dossiers (they are copied once into the owner's namespace):
   - the application opens at `/`; the account page shows *Actif* and *Propriétaire*;
   - Player Database, Player Card, Gem Hunter, Comparison, Similar Players, Team Analysis,
     Recruitment, Watchlist and Scouting reports open with their data; one PDF and one CSV export
     work; one AI report answers;
   - Pronostics, Labo paris and the Laboratory open (owner-only resources answer `200`).
5. Standard-user restrictions. With no customer account yet, the proof is the automated matrix
   (`gate.test.ts`) and the local rehearsal. Once a first member exists, from their session:
   `/data/forecast.json`, `/data/lab/experiments.json` and `POST /api/ai/betting-plan` answer `403`,
   and the navigation shows neither Pronostics nor the Laboratory.
6. Sessions: reload, close and reopen the browser, open two tabs, sign out (data answers `401`),
   sign in again, "sign out everywhere" from a second device.
7. Historical login is off: `POST /api/auth/login` answers `410`, `/login` redirects to
   `/compte/connexion`.

### Roll back when

- the owner cannot sign in, or is not shown as owner;
- any private resource answers without a session, or an owner-only resource answers to a non-owner;
- `/readyz` is not `ready`, or sessions drop repeatedly (Supabase Auth or database unreachable);
- the application or its data does not load for the owner.

### Rollback

```bash
heroku config:set TESSERA_AUTH_MODE=supabase_test
```

- The historical accounts work again after the restart (`legacy` does the same and also turns the
  account flows off). Supabase sessions stop giving access to the application, but are not revoked.
- Nothing is deleted: Supabase users, profiles, the owner row, pending PKCE flows and browser data
  stay as they are, and switching back to `supabase` restores them (rehearsed locally with a live
  session across `supabase` → `supabase_test` → `legacy` → `supabase`).
- Run `npm run verify:private -- https://<origin>` after the rollback.

### After a verified cutover

Opening registrations is a separate product decision: `TESSERA_SIGNUP=open` and the Supabase sign-up
toggle. New accounts stay `pending` until activated with the administration tool.

## Testing

- **Pages** (`npm test`, rendered without a browser, fictional accounts):
  `components/auth/account/AccountPages.test.tsx` (every page and account state, identity, headings),
  `formRules.test.ts` (typing rules, where a sign-in leads, open-redirect refusals),
  `accountView.test.ts` (status, quotas, reset dates), `accountApi.test.ts` (same-origin requests whose
  bodies carry only what was typed), `components/ui/Field.test.tsx` (error association).
- **Unit and HTTP tests, mocked Supabase** (`npm test`; no real credentials):
  - `server/account/tokens.test.ts`: valid, expired, forged, tampered, `alg: none`, algorithm
    confusion, wrong `iss`/`aud`/`role`, anonymous, malformed tokens;
  - `server/account/gate.test.ts`: every mode and identity:
    - anonymous, pending, unverified, suspended, banned, member, owner;
    - refresh and concurrent refresh, revoked session, logout with an expired token, global
      logout;
    - CSRF, the email-link callback and open redirect, anti-enumeration, rate limits, cookie
      flags, rollback;
    - default-template links (PKCE): valid, reused, forged, foreign code, expired confirmation and
      recovery, provider error redirects, resend, `supabase_test` owner without data access,
      callback rate limit, verifier never in a response;
    - pre-cutover audit: privilege claims forged into a genuine token, user metadata and request
      fields never grant a right; the full resource matrix (application, data, AI, owner-only
      data and APIs, path and case variants) for anonymous, pending, unverified, suspended,
      member, owner, revoked and forged sessions; password change refused outside a recent
      email-link session; signing keys unreachable (access denied, session kept);
  - `server/account/pkceFlows.test.ts`: encryption round trip, wrong key, tampering, single use,
    expiry and purge (fixed clock).
- **Real Postgres** (`server/account/store.integration.test.ts`, run in CI on Postgres 17):
  - migration `0002` and its constraints (one owner, cascade, RLS, browser roles without rights);
  - migration `0003` (`tessera.auth_flows`: RLS, browser roles without rights), encrypted storage,
    single use under concurrent reads, expiry and purge;
  - profile creation, session revocation and `not_after`, bans and deletions;
  - the administration tool.
- **End to end against the real Supabase Auth server** (`scripts/auth_e2e.mjs` with custom
  templates, `scripts/auth_e2e_pkce.mjs` with the default ones): run locally, never against
  production.
  1. Build Supabase Auth from source:
     - `go mod download github.com/supabase/auth@master`;
     - copy the module and drop its `godotenv` replace directive;
     - `go build`.
  2. Start the local services:
     - Postgres with an `auth` schema;
     - an SMTP sink that writes `.eml` files;
     - Supabase Auth on port 9999, configured with:
       - ES256 `GOTRUE_JWT_KEYS`;
       - `GOTRUE_MAILER_AUTOCONFIRM=false`;
       - for `auth_e2e.mjs`, the two templates above, served over HTTP; for `auth_e2e_pkce.mjs`, no
         `GOTRUE_MAILER_TEMPLATES_*` at all (default templates);
       - `search_path=auth` on its database URL;
       - `GOTRUE_JWT_EXP=20`.
  3. Run `npm run build`, then `node dist-server/migrate.js` on the same database.
  4. Start Tessera with `TESSERA_AUTH_MODE=supabase`, `SUPABASE_AUTH_URL=http://127.0.0.1:9999` and
     `TESSERA_SIGNUP=open`.
  5. Run `node scripts/auth_e2e.mjs <mail dir>` with `DATABASE_URL` set. For the default
     templates: `node scripts/auth_e2e_pkce.mjs <mail dir>` (also needs
     `SUPABASE_PUBLISHABLE_KEY`), then restart Tessera with `TESSERA_AUTH_MODE=supabase_test` and
     run it again with a second argument `supabase_test`.

  `auth_e2e_pkce.mjs` covers: links pointing at `/verify` with a `pkce_` token and no session token,
  no token in any redirect, session opened by the server, replay at `/verify` and at the callback,
  forged flow id, direct code exchange without the verifier, refresh, recovery and password change,
  recovery and confirmation opened after 5 minutes (aged `flow_state`), expired OTP, resend, and in
  `supabase_test` an owner session that still gets `401` on every data path.

  `auth_e2e.mjs` covers:
  - signup, confirmation, resend and reused links;
  - the pending state, then admin activation;
  - refresh after real expiry, concurrent refresh, refresh-token reuse;
  - forged cookies;
  - logout and revocation in `auth.sessions`, global logout;
  - recovery and password change;
  - owner designation (a single owner);
  - isolation between two accounts.

## Known limits

- The account state cache (30 s) delays a status change, a ban or a sign-out made elsewhere for
  sessions already open. Sign-outs made through Tessera apply at once.
- Rate limits and the refresh deduplication are in memory, per dyno: one dyno today.
- If Supabase Auth is unreachable at the moment of a sign-out, the cookies are cleared and the
  session is refused by this dyno until its access token expires, but it is only revoked at Supabase
  once the service answers: a copy of the refresh token would stay usable until then. The failure is
  logged.
- Signing in does not revoke earlier sessions of the same account (several devices are allowed);
  "sign out everywhere" and a password change do.
- With the default templates, a recovery link must be opened within 5 minutes, and a confirmation
  link opened later confirms the address without signing in (see [Email links](#email-links)).
- The single-use auth code and the flow id appear in the callback URL, so in the Heroku router logs,
  like a `token_hash` would. Neither opens a session once used, and the code is useless without the
  server-side verifier.
- Whoever clicks an email link gets that account's session (the usual "login CSRF" of emailed links,
  identical with `token_hash`). The link only reaches the inbox owner, and in `supabase_test` the
  session grants no data access.
- Browser data is isolated per account but not encrypted at rest (see Browser storage).
- No MFA, social login or account deletion page yet. Account deletion and data export belong to
  the GDPR phase; deleting a user in the Supabase dashboard cascades to their profile.
