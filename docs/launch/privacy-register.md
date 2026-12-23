# Candidate record of processing activities (phase 5E)

**Draft for professional review.** This is the engineering input to the record required by GDPR article 30. It
describes what the code does on 2026-12-04; legal bases, retention periods and transfer safeguards are proposals
that only the controller, with counsel, can adopt (gate LEGAL-PRIVACY). No processing was added, changed or
removed by this phase.

Controller: to be completed (gate LEGAL-IDENTITY). Data protection officer: none appointed; to decide.

## Processing activities

| # | Activity | Data subjects | Personal data | Source | Proposed legal basis | Recipients and processors | Location | Proposed retention | Code reference |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Customer accounts (sign-up, confirmation, sign-in, recovery, sessions) | Account holders | E-mail address, optional display name, password hash (held by Supabase), account status, session identifiers, timestamps | The person | Contract (art. 6(1)(b)) | Supabase (Auth and Postgres), Heroku (hosting) | Supabase region of the project; Heroku region of the app (both to confirm in LEGAL-DPA) | Life of the account; then erasure ([runbook](data-subject-runbooks.md#erasure-art-17)) | `server/account/`, `db/migrations/0001` |
| 2 | Authentication e-mails | Account holders | E-mail address, confirmation link | Generated | Contract | Supabase built-in mailer today; custom EU SMTP provider before launch (EMAIL-SMTP-PROVIDER) | Provider dependent | Provider logs: provider policy (to record) | `brand/templates/email/` |
| 3 | Plans and AI quotas | Account holders | User id, plan, assignment note and operator name, daily and monthly AI counters | Generated | Contract | Supabase Postgres | as #1 | Counters are kept with no purge today: a purge period must be decided (proposal: 13 months) | `server/entitlements/`, `db/migrations/0004` |
| 4 | Subscription and billing (test mode only today) | Pro subscribers | User id, e-mail sent to Stripe, Stripe customer and subscription ids, subscription state; webhook event ids (no payload) | Stripe | Contract; legal obligation for invoices (10 years, French Commercial Code) | Stripe | Stripe (US company, EU entity for EU merchants; transfer safeguards to record) | Billing rows until unlink; webhook event ids kept with no purge today (proposal: 90 days) | `server/billing/` |
| 5 | Security and abuse prevention | Visitors and account holders | IP address and hashed e-mail held **in memory** by the rate limiters (never written to the database); request id | Request | Legitimate interest (art. 6(1)(f)) | Heroku router logs (IP, path, request id) | Heroku | Memory: one rate-limit window; Heroku logs: Heroku retention (to record) | `server/scoutReport.ts`, `server/account/service.ts`, `server/log.ts` |
| 6 | Application logs | Visitors and account holders | Request id, method, path without query string, error class and message with e-mails, tokens, keys and sensitive parameters redacted | Server | Legitimate interest | Heroku (log drain if any, to record) | Heroku | Heroku retention (to record) | `server/log.ts` |
| 7 | Error monitoring (disabled today) | Account holders | Error message and stack, scrubbed; no user, request, IP, cookie or breadcrumb | Server and browser | Legitimate interest | Sentry, EU region only (enforced by `server/config.ts`) | EU | Sentry plan retention (to record) | `server/monitoring.ts` |
| 8 | Client error reports | Account holders | Error kind, path, message (200 characters, redacted) | Browser | Legitimate interest | Heroku logs | Heroku | as #6 | `server/clientErrors.ts` |
| 9 | AI-written reports | Account holders (indirectly) | None: the AI providers receive structured football facts only, never an account identifier | Pipeline data | — (no personal data of the customer) | Anthropic (Claude), Google (Gemini, fallback) | US providers | Provider policy | `server/scoutReport.ts`, `docs/ai-reports.md` |
| 10 | Football data about players | Professional players (public figures in their professional capacity) | Name, club, nationality, age, performance statistics, photo; date of birth, height, preferred foot, market value and contract for the owner only (phase 5F) | PitchAPI; Transfermarkt-derived (age for every plan; date of birth, height, foot, values and contracts owner only); Wikidata | Legitimate interest (sports analysis); balancing test to document by counsel | Account holders within their plan | as #1 | As long as the dataset is licensed | [data-provenance.md](data-provenance.md) |
| 11 | Browser storage | Account holders | Watchlist, scouting reports, filters, theme, kept in `localStorage` per account | The person | Strictly necessary / contract; never sent to the server | None | The person's device | Until the person clears it | `services/userStorage.ts` |
| 12 | Flags | Account holders | IP address and user agent reach flagcdn.com when a flag is displayed | Browser | Legitimate interest, or self-host the flags (decision for counsel) | flagcdn.com | Unknown | Provider policy | `utils/flags.ts` |
| 13 | Audience measurement (disabled today) | Visitors of public pages | None by design: no cookie, no identifier, path only; Plausible Cloud EU target | Browser | Consent exemption to assess (CNIL audience-measurement exemption) before activation | Plausible (EU) or self-hosted Umami | EU | Provider policy | `components/site/analytics.ts`, [analytics plan](../phase-5d/analytics-plan.md) |
| 14 | Contact by e-mail (when `TESSERA_CONTACT_EMAIL` is set) | Anyone writing | E-mail and message content | The person | Legitimate interest | Mail provider of the contact address | Provider dependent | Proposal: 3 years after last contact | `server/site/service.ts` |

## Cookies and trackers

| Name | Purpose | Lifetime | Consent |
|---|---|---|---|
| `__Host-tv_at` | Supabase access token (HttpOnly, Secure, SameSite=Lax) | token expiry | strictly necessary |
| `__Host-tv_rt` | Supabase refresh token | 30 days | strictly necessary |
| `__Host-sv_session` | legacy session (owner) | 1 to 7 days | strictly necessary |
| `__Host-sv_device` | legacy device binding (SameSite=Strict) | 180 days | strictly necessary |
| `localStorage` theme, watchlist, reports | preferences and user content on the device | until cleared | strictly necessary / requested by the user |

No audience, advertising or social tracker is set. Any analytics provider is activated only after the
LEGAL-COOKIES decision (gate OPS-ANALYTICS-PROD).

## Transfers outside the EU

Stripe, Anthropic, Google, flagcdn and possibly Heroku and Supabase (depending on the regions chosen) involve
US-based companies. For each, record the region, the DPA, and the transfer mechanism (EU-US Data Privacy Framework
certification or standard contractual clauses) — gate LEGAL-DPA.

## Open points for counsel

1. Retention of `usage_counters`, `usage_totals` and `stripe_webhook_events` (no purge today).
2. Self-hosting the flags to remove a third-party request from the authenticated application.
3. Balancing test for player data (activity #10), and the information duty towards players (art. 14 exemption).
4. Whether a DPO or an EU representative is needed (no for a French controller at this scale, to confirm).
5. No admin audit trail: plan, owner and status changes record an operator name on some commands only.
