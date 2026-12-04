# Observability and incident response (phase 5E)

What the server exposes to know it is alive, how it logs, how errors are reported, and what to do when something
breaks. Monitoring stays **off** in production until the owner activates it (gate OPS-ERROR-MONITORING-PROD).

## Health endpoints

| Endpoint | Methods | Answer | Use |
|---|---|---|---|
| `/healthz` | `GET`, `HEAD` (other methods: `405` with `Allow: GET, HEAD`) | `200 ok`, no detail, no dependency call | liveness: router, uptime monitor |
| `/readyz` | `GET`, `HEAD` | `200` or `503` with `{ status, checks: { data, database } }` — states only, never a host, version or error text | readiness: after a deploy, before declaring an incident closed |

Both are public and carry no personal data. Tests: `server/privateServer.test.ts`, `server/readiness.ts`.

## Logs

- One JSON object per line (`server/log.ts` → `formatLog`): `ts`, `level`, `event`, then fields. Events:
  `http.unhandled_error`, `client.error`, `process.uncaught_exception`, start-up lines.
- **Request id.** Every response carries `X-Request-Id`. Behind a trusted proxy (Heroku router) the incoming id is
  reused when it is a safe token (8-128 characters of `A-Za-z0-9._:-`), so the router line and the application line
  share it; otherwise a random UUID is generated. Quote it in support exchanges instead of an e-mail address.
- **Redaction** (`redact`), applied to every message and error text before it is written: database URLs, JWTs,
  `Bearer`/`Basic` credentials, Stripe keys and webhook secrets, Supabase secret and publishable keys, Anthropic and
  Google keys, session cookies, query parameters named `f`, `code`, `token`, `token_hash`, `access_token`,
  `refresh_token`, `key`, `apikey`, `api_key`, `secret`, `password`, `email`, and any e-mail address. Control
  characters and line separators are removed (no log injection). Length is capped.
- Paths are logged without their query string.
- Residual: the Heroku router logs the full request line, including `/auth/confirm?f=…` flow ids. Flow ids are
  single-use and expire (24 h for sign-up, 1 h for recovery); accepted, to record in OPS-BACKUPS with the retention.

Tests: `server/log.test.ts`, `server/clientErrors.test.ts`.

## Error monitoring

`server/monitoring.ts` wraps `@sentry/core` and is **disabled unless `SENTRY_DSN` is set**. Guarantees, enforced in
code and tested in `server/monitoring.test.ts` and `server/config.test.ts`:

- EU region only: a DSN on `sentry.io` outside `*.de.sentry.io` is refused at start-up with a warning (monitoring
  stays off) — if production already used a non-EU DSN, monitoring is now off until the DSN is replaced.
- No default PII: `dataCollection: { userInfo: false }`, the Sentry 11 replacement of `sendDefaultPii: false`
  (`@sentry/core` 11.14 no longer has `sendDefaultPii`); no session replay, no tracing, `maxBreadcrumbs: 0`, no
  client reports, no attached stack for messages.
- `scrubEvent` removes `request`, `user`, `server_name`, breadcrumbs and `extra`, and passes the message and every
  exception value through `redact`.
- No business payload (player data, AI prompts, billing objects) is attached.

## Uptime and status page

Documentation only; nothing is deployed by this phase (gate OPS-UPTIME-STATUS).

- Monitor `GET /healthz` every minute and `GET /readyz` every five minutes from **outside Heroku** (Uptime Kuma on a
  separate small host, or a hosted EU service). Alert after two consecutive failures.
- Status page: the monitor's public page on its own domain or subdomain, showing "Application" (`/readyz`) and
  "Sign-in" (`/compte/connexion` answers 200). No internal detail.
- Add the provider to the privacy register only if it receives personal data (it should not).

## Incident runbook

1. **Detect**: uptime alert, Sentry alert (once active), user report, failing `/readyz`.
2. **Open a record** (outside the repository): start time, reporter, symptom, request ids.
3. **Classify** with the severity matrix below; S1 and S2 page the owner immediately.
4. **Contain**:
   - bad release → `heroku releases` then `heroku rollback <version>` (the release phase only applies non-destructive
     migrations, so a rollback of the code is safe);
   - leaked secret → revoke at the provider first, then replace the Config Var, then search the history
     (`npm run check:secrets -- --history`);
   - abuse → `admin.js suspend <uuid>`; for billing issues, `billing-reconcile stale`;
   - data or auth outage at a provider → status pages of Heroku, Supabase, Stripe; communicate.
5. **Personal data involved?** Switch to the breach procedure in
   [data-subject-runbooks.md](data-subject-runbooks.md#personal-data-incident-art-33-34) (72 h clock).
6. **Recover**: `/readyz` 200, sign-in works, one data page loads.
7. **Close**: timeline, cause, fix, follow-up PR with a non-regression test.

### Severity matrix

| Level | Definition | Examples | Response | Communication |
|---|---|---|---|---|
| S1 | Service down or data exposed | `/readyz` 503 for every request; another account's data visible; secret leaked | immediate, until contained | status page within 30 min; affected users; CNIL assessment if personal data |
| S2 | Core function broken for many | sign-in or sign-up failing; data files not served; billing webhooks failing (once billing is live) | within 1 h in business hours | status page |
| S3 | Degraded or partial | one page broken, AI unavailable (fallback provider), slow pages | next business day | changelog if visible |
| S4 | Cosmetic | layout defect, typo | planned | none |

### Communication template

> **[Tessera] Incident — {short description}** ({date}, {time} Paris)
>
> Since {time}, {what users see}. {What is affected / not affected: e.g. your data and your watchlist are not
> affected}. We are {current action}. Next update by {time}.
>
> *(Resolution)* The incident is resolved since {time}. Cause: {plain-language cause}. {If personal data: what data,
> what we did, what you can do}. Contact: {published contact address}.

Never include an e-mail address, a request payload or an internal host in a public message.

## Backups and retention

To confirm by the owner (gate OPS-BACKUPS); nothing here is verified from this session:

| Item | Where to check | Record |
|---|---|---|
| Supabase daily backups and PITR | Supabase dashboard → Database → Backups (depends on the plan) | level, retention, date of a restore test into a scratch project |
| Heroku log retention | Heroku plan / log drain | duration |
| Sentry event retention | Sentry plan (once active) | duration |
| Stripe data | Stripe retention policy | — |
| Data files (`/data`) | rebuilt from the private data repository; no backup needed | — |
