# Supabase Auth and e-mail readiness (phase 5E)

Audit of the account system as the code configures it, plus what only the Supabase dashboard and DNS can settle.
Nothing in Supabase, DNS or SMTP was changed by this phase: those are manual gates for the owner.

## What the code enforces

| Area | Behaviour | Reference |
|---|---|---|
| Keys | Publishable key only; a Supabase secret or `service_role` key in the configuration stops the server | `server/config.ts` |
| Database access | `tessera` schema: RLS on, no policy, all grants revoked from `anon` and `authenticated`; the server reads with its own role | [audit](audit.md#database-and-rls) |
| Sign-up | Closed unless `TESSERA_SIGNUP=open`; 5 per hour per IP; neutral `202` (no account enumeration); address confirmation required before access | `server/account/service.ts` |
| Confirmation and recovery links | PKCE: a 256-bit flow id `f` sealed server-side (AES-GCM), single use, 24 h for sign-up, 1 h for recovery; link target `<origin>/auth/confirm?f=…`; landing redirects only to fixed internal paths, with `Referrer-Policy: no-referrer` | `server/account/pkceFlows.ts` |
| Recovery | Neutral `202`; 5 per hour per IP and 3 per hour per address; new password only within 15 minutes of the recovery sign-in; other sessions revoked | `server/account/service.ts` |
| Sessions | `__Host-tv_at` (access token) and `__Host-tv_rt` (refresh, 30 days); refresh deduplicated; sign-out local or global | [security](security-asvs.md#headers-cors-and-cookies-production-before-5e-deployment) |
| Passwords | ≥ 10 characters, ≤ 72 bytes, character mix | server rule; Supabase minimum must not be lower |
| CAPTCHA, MFA | none | [residual gaps](security-asvs.md#residual-gaps) |
| Logs | no e-mail address or token in Tessera's logs (redaction, 5E) | `server/log.ts` |
| Backups | not documented | gate OPS-BACKUPS |

## Templates

Two messages are used: address confirmation and password reset. Both exist in HTML and plain text, generated from
the brand tokens (`npm run brand:build`), with one link (`{{ .ConfirmationURL }}`), no image, no remote resource and
no tracking ([phase 5D checklist](../phase-5d/email-production-checklist.md)).

| Template | Subject | Fingerprint (SHA-256 of the HTML, 16 hex) |
|---|---|---|
| `brand/templates/email/auth-confirm-signup.html` (+ `.txt`) | Confirmez votre adresse e-mail · Tessera | `e6b3a4a3356514c7` |
| `brand/templates/email/auth-reset-password.html` (+ `.txt`) | Choisissez un nouveau mot de passe · Tessera | `6d64bb9851775b46` |

The subject is the template's `<title>`. Snapshots: `brand/email.test.ts` (content rules) and
`server/launch/supabaseAuthCheck.test.ts` (fingerprints and single link): a template change shows up in review.

## Read-only comparison script

```bash
node scripts/supabase_auth_check.mjs
```

Without credentials it is a dry run: it prints what the repository expects and makes no call. With
`SUPABASE_ACCESS_TOKEN` (personal access token of the owner, kept in their shell), `SUPABASE_PROJECT_REF` and
`TESSERA_PUBLIC_ORIGIN`, it reads `GET /v1/projects/{ref}/config/auth` from the Supabase Management API and reports
blocking discrepancies (exit code 1):

- Site URL different from the public origin;
- redirect allowlist empty, or containing another host or a wildcard host;
- address confirmation disabled, e-mail sign-in disabled, sign-up open while `TESSERA_SIGNUP` is not `open`;
- password minimum below 10;
- subject or template different from the repository (by fingerprint; remote content is never printed);
- no custom SMTP.

It also lists, as information, CAPTCHA state and the e-mail rate limit. It never writes to Supabase. Field names
follow the Management API v1 and must be rechecked on the first real run.

## Redirect URLs

The only accepted e-mail landing is `<public origin>/auth/confirm`. Requirements (gate EMAIL-REDIRECT-ALLOWLIST):

- Supabase *Authentication → URL Configuration*: Site URL = public origin; Redirect URLs = exactly
  `<public origin>/auth/confirm` (no `localhost`, no preview host, no wildcard host);
- Heroku Config Var `TESSERA_PUBLIC_ORIGIN` = public origin (gate TECH-PUBLIC-ORIGIN; the server warns at start-up
  when it is missing in a Supabase mode, because links would then follow the request host);
- after `/auth/confirm`, the server redirects only to fixed account paths under `/compte` (sign-in, account, new password): no parameter
  from the e-mail is followed to another site.

## SMTP and DNS checklist (owner, manual)

| Gate | Action | How to verify |
|---|---|---|
| EMAIL-SMTP-PROVIDER | Choose an EU SMTP provider; enter host, port, user and password in Supabase *Authentication → Emails → SMTP Settings* (credentials stay in Supabase) | comparison script: `smtp_host` present |
| EMAIL-SENDER-DOMAIN | `From: Tessera <no-reply@domain>` on a domain the publisher owns; Reply-To monitored or absent | test message headers |
| EMAIL-SPF | TXT record authorising only the provider | `dig TXT domain` |
| EMAIL-DKIM | provider key published, aligned with the From domain | message header `dkim=pass` |
| EMAIL-DMARC | `_dmarc` TXT, `p=none` with reports, then `quarantine`/`reject` | `dig TXT _dmarc.domain`; aggregate reports |
| EMAIL-TEMPLATES-APPLIED | paste both templates and subjects; send each to Gmail, Outlook, Apple Mail, light and dark | comparison script: fingerprints match |
| EMAIL-ABUSE-CONTROLS | raise *Rate Limits → emails per hour* to the expected volume; decide CAPTCHA (hCaptcha or Turnstile) before opening sign-up; bounce and complaint handling at the provider | comparison script (info lines) |

No DNS record, SMTP account or dashboard setting is created or changed by Tessera's code or by this phase.
