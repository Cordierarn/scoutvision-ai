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
                           └─ Postgres ──► auth.sessions / auth.users (read only) + tessera.profiles / tessera.owners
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
  automatic refresh.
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
     granted) and the cookies are kept.
- **CSRF**:
  - every write (`/api/account/*`, `/api/auth/*`, `/api/*` POST) must carry a same-origin `Origin`
    or `Referer`, and `Sec-Fetch-Site: cross-site` is refused;
  - this comes on top of `SameSite=Lax` cookies;
  - `/auth/confirm` is a `GET` that only consumes a single-use emailed `token_hash` and redirects to
    a fixed internal page. It accepts no redirect parameter, so it can't be used as an open
    redirect.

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
| Email confirmation | link → `GET /auth/confirm?token_hash=…&type=email` | Single-use token verified by the server. Expired or invalid → `/compte/connexion?lien=invalide`. |
| Resend confirmation | `POST /api/account/resend` | Same 202 for any address. 5 per hour per IP and 3 per hour per address. |
| Login | `POST /api/account/login` | One message for a wrong email or password. Unconfirmed address reported (Supabase only says so after checking the password). 20 attempts per 15 min per IP; 5 failures per 15 min per address (a success resets it). |
| Logout | `POST /api/account/logout` (`scope: local \| global`) | Session revoked at Supabase, even when the access token has expired (refreshed first), then cookies cleared. Revoked locally at once, whatever the cache. |
| Forgot password | `POST /api/account/recover` | Same 202 for any address. Unknown addresses receive no mail. |
| Reset password | link → `/auth/confirm?type=recovery` → `/compte/nouveau-mot-de-passe` → `POST /api/account/password` | Needs the session opened by the link. Same password rules. Every **other** session is revoked afterwards. |
| Identity | `GET /api/account/me` | Read from the verified session only; never from the request. |
| Profile | `POST /api/account/profile` | Display name only (cleaned, ≤ 80). Any other field in the request is ignored. |

**Account enumeration.** Supabase Auth refuses a second email to the same address within its
per-address window (HTTP 429). Only existing addresses hit that throttle, so Tessera answers it
with the normal 202 on signup, resend and recovery, and logs it. Tessera's own per-IP and
per-address limits still answer 429, because they count requests regardless of whether the
account exists.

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
3. **Authentication → Emails → Templates**: email links must point at Tessera's server-side
   callback, not at the default `{{ .ConfirmationURL }}`.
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
| `SUPABASE_PUBLISHABLE_KEY` | no (public key, used server-side only) | publishable (`sb_publishable_…`) or legacy anon key. A secret or `service_role` key is refused at boot |
| `SUPABASE_JWT_SECRET` | yes | only for projects still on HS256 |
| `TESSERA_PUBLIC_ORIGIN` | no | `https://<tessera origin>`: email links and accepted origin |
| `TESSERA_SIGNUP` | no | `open` to accept registrations; anything else keeps them closed |

`SUPABASE_AUTH_URL` (instead of `SUPABASE_URL`) points at a standalone Supabase Auth server, for
local testing.

## Activation runbook

1. **Configure** the Supabase project (above).
2. **Switch to test mode**: set the Config Vars with `TESSERA_AUTH_MODE=supabase_test`. Production
   keeps serving through the historical accounts.
3. **Validate on the real project** (production URL), keeping `TESSERA_SIGNUP` closed:
   1. Create the owner's Supabase user in the dashboard (*Authentication → Users → Add user*, auto
      confirm), or open sign-up briefly.
   2. Confirmation and recovery emails arrive, and their links land on `/compte`.
   3. Sign in, then reload, restart the browser, use two tabs, sign out, sign out everywhere.
   4. `heroku run node dist-server/admin.js show <email>`, then `grant-owner <uuid> --by …`.
   5. `/api/account/me` shows `owner: true`, and the application still refuses the Supabase
      session (test mode).
4. **Cut over**: `TESSERA_AUTH_MODE=supabase`. The owner signs in at `/compte/connexion`, and their
   browser data is adopted. Run `npm run verify:private -- https://<origin>` and check the owner
   reaches Pronostics and the Laboratory.
5. **Roll back if needed**: `TESSERA_AUTH_MODE=legacy`.
6. **Open registrations** separately, as a product decision: `TESSERA_SIGNUP=open` and the
   Supabase sign-up toggle. New accounts stay `pending` until activated.

## Testing

- **Unit and HTTP tests, mocked Supabase** (`npm test`; no real credentials):
  - `server/account/tokens.test.ts`: valid, expired, forged, tampered, `alg: none`, algorithm
    confusion, wrong `iss`/`aud`/`role`, anonymous, malformed tokens;
  - `server/account/gate.test.ts`: every mode and identity:
    - anonymous, pending, unverified, suspended, banned, member, owner;
    - refresh and concurrent refresh, revoked session, logout with an expired token, global
      logout;
    - CSRF, the email-link callback and open redirect, anti-enumeration, rate limits, cookie
      flags, rollback.
- **Real Postgres** (`server/account/store.integration.test.ts`, run in CI on Postgres 17):
  - migration `0002` and its constraints (one owner, cascade, RLS, browser roles without rights);
  - profile creation, session revocation and `not_after`, bans and deletions;
  - the administration tool.
- **End to end against the real Supabase Auth server** (`scripts/auth_e2e.mjs`): run locally, never
  against production.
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
       - the two templates above, served over HTTP;
       - `search_path=auth` on its database URL;
       - `GOTRUE_JWT_EXP=20`.
  3. Run `npm run build`, then `node dist-server/migrate.js` on the same database.
  4. Start Tessera with `TESSERA_AUTH_MODE=supabase`, `SUPABASE_AUTH_URL=http://127.0.0.1:9999` and
     `TESSERA_SIGNUP=open`.
  5. Run `node scripts/auth_e2e.mjs <mail dir>` with `DATABASE_URL` set.

  The script covers:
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
- Browser data is isolated per account but not encrypted at rest (see Browser storage).
- No MFA, social login or account deletion page yet. Account deletion and data export belong to
  the GDPR phase; deleting a user in the Supabase dashboard cascades to their profile.
