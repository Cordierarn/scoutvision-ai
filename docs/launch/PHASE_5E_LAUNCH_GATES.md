# Phase 5E — launch gates registry

Registry of every condition for a commercial launch of Tessera in France and the EU. The machine-readable source is
[launch-gates.json](launch-gates.json); this page mirrors it (a test keeps both in sync). Updated 2026-12-05.

**Tessera is not launched.** Indexing stays closed, billing stays in test mode, and no legal text is validated. A
launch needs every gate lifted **and** the owner's explicit GO recorded as `launchApproval`.

## States

| State | Meaning |
|---|---|
| `PASS` | Done, with evidence in the repository. A `PASS` in LEGAL, DATA_RIGHTS, TRADEMARK, TAX, PRICING or STRIPE_LIVE also needs a written approval (`by`, `date`, `reference` of a document kept outside the repository); the validator rejects it otherwise. |
| `BLOCKED` | Cannot move until a prerequisite or a missing right exists. A `BLOCKED` gate in TECHNICAL is a defect and makes the verdict `BLOCKED`. |
| `MANUAL_GATE` | A human action or decision outside the code: owner, counsel, accountant, dashboard, DNS. |
| `NOT_APPLICABLE` | Does not apply to the launch scope (stated why). |

Feature-scoped gates (Transfermarkt-derived market values and contracts, recruitment) keep a feature closed; they do not
block the launch of the rest, and the feature stays withheld for every customer.

## Verdict

`npm run check:launch` (`server/launch/cli.ts`, also `node dist-server/launch.js` on the server) validates the
registry, checks the publishable legal identity from the server's variables (values never printed) and returns one
verdict:

| Verdict | Condition | Exit code |
|---|---|---|
| `BLOCKED` | registry inconsistent, or a TECHNICAL gate `BLOCKED` | 1 |
| `READY WITH MANUAL GATES` | technical base holds; human gates, identity or GO still open | 1 |
| `TECHNICALLY READY` | every gate `PASS` or `NOT_APPLICABLE`, identity complete, GO recorded | 0 |

Current verdict: **READY WITH MANUAL GATES** — counts: PASS 16, MANUAL_GATE 45,
BLOCKED 16, NOT_APPLICABLE 1 (total 78). `launchApproval` is empty.

## Changing a gate

1. Do the work or obtain the decision; keep the signed document outside the repository.
2. Edit `launch-gates.json`: state, evidence, and for approval categories `approval: { by, date, reference }` (a
   role, firm or published licence — never a personal e-mail).
3. Update the gate's row below (same id and state), run `npx vitest run server/launch` and `npm run check:launch`.
4. One PR per decision; the reviewer checks the evidence.

## Gates

### TECHNICAL

| Gate | State | Title | Owner | Evidence | Next step |
|---|---|---|---|---|---|
| `TECH-CI-GREEN` | **PASS** | CI green on main: types, Vitest, build, migrations, Python, public pages (axe, Lighthouse), supply chain | Engineering | [ci.yml](../../.github/workflows/ci.yml), [final-report.md](final-report.md) |  |
| `TECH-DEPENDENCIES` | **PASS** | npm audit: 0 vulnerabilities (production and development), blocking on high in CI; SBOM on every PR; dependency review once the dependency graph is enabled | Engineering | [package.json](../../package.json), [ci.yml](../../.github/workflows/ci.yml), [security-asvs.md#supply-chain](security-asvs.md#supply-chain) |  |
| `TECH-SECURITY-HEADERS` | **PASS** | CSP enforced, HSTS, frame-ancestors/X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy, COOP/CORP, same-origin mutations, __Host- cookies | Engineering | [privateServer.ts](../../server/privateServer.ts), [security-asvs.md](security-asvs.md) |  |
| `TECH-ASVS-RESIDUAL` | **MANUAL_GATE** | OWASP ASVS 5.0 residual gaps accepted or scheduled (MFA, shared rate limiting, CSP reporting, security event log, admin audit trail) | Owner | [security-asvs.md#residual-gaps](security-asvs.md#residual-gaps) | Owner records, per gap, accept-for-launch or fix-before-launch in docs/roadmap.md |
| `TECH-HEALTH` | **PASS** | /healthz (liveness, GET/HEAD, no detail) and /readyz (data and database state only) | Engineering | [privateServer.ts](../../server/privateServer.ts), [readiness.ts](../../server/readiness.ts), [observability.md#health-endpoints](observability.md#health-endpoints) |  |
| `TECH-LOGGING` | **PASS** | Structured JSON logs with request ID; e-mails, tokens, keys, cookies and sensitive parameters redacted; no log injection | Engineering | [log.ts](../../server/log.ts), [log.test.ts](../../server/log.test.ts), [observability.md#logs](observability.md#logs) |  |
| `TECH-MONITORING-ADAPTER` | **PASS** | Error monitoring adapter: Sentry EU region only, disabled without SENTRY_DSN, no PII, no request, no replay, messages scrubbed | Engineering | [monitoring.ts](../../server/monitoring.ts), [monitoring.test.ts](../../server/monitoring.test.ts), [observability.md#error-monitoring](observability.md#error-monitoring) |  |
| `TECH-ANALYTICS-OFF` | **PASS** | Analytics disabled by default: no meta tag, unchanged CSP, zero requests (unit tests and browser check) | Engineering | [analytics.ts](../../components/site/analytics.ts), [analyticsConfig.test.ts](../../server/site/analyticsConfig.test.ts), [site_quality.mjs](../../scripts/site_quality.mjs) |  |
| `TECH-NOINDEX-GUARD` | **PASS** | noindex cannot be lifted by accident: only TESSERA_SITE_INDEXING=on (exact) opens indexing; draft legal pages always noindex | Engineering | [indexingGuard.test.ts](../../server/site/indexingGuard.test.ts) |  |
| `TECH-BILLING-TEST-ONLY` | **PASS** | Billing refuses live mode (config, live keys, live events, live objects); test-mode behaviour covered by the existing suite | Engineering | [service.test.ts](../../server/billing/service.test.ts), [config.ts](../../server/config.ts), [stripe-live-runbook.md#audit](stripe-live-runbook.md#audit) |  |
| `TECH-A11Y-AUTOMATED` | **PASS** | axe WCAG 2.2 AA (0 violations), keyboard, themes, reflow 320-1600 px incl. 200 %/400 % zoom widths, Lighthouse CI thresholds | Engineering | [site_quality.mjs](../../scripts/site_quality.mjs), [lighthouserc.json](../../lighthouserc.json), [accessibility.md](accessibility.md) |  |
| `TECH-A11Y-MANUAL` | **MANUAL_GATE** | Manual WCAG 2.2 AA pass with a real screen reader (NVDA or VoiceOver) on public, auth, dashboard, analysis, watchlist and account pages | Owner | [accessibility.md#manual-checklist](accessibility.md#manual-checklist) | Run the checklist with NVDA (Windows) or VoiceOver (macOS) and record results; no screen reader is available in the build environment |
| `TECH-AUTH-SMOKE-PROD` | **MANUAL_GATE** | Authenticated production smoke test with a dedicated test account (login, refresh, logout, protected routes, Free/Pro, isolation, recruitment restricted) | Owner | [audit.md#authenticated-tests](audit.md#authenticated-tests) | Provide a dedicated, non-owner test account (Free and Pro) whose credentials are stored outside the repository, then run the documented smoke test |
| `TECH-DB-ROLE` | **MANUAL_GATE** | Production database role: least privilege for the app; RLS has no policies and isolation is enforced in application queries | Owner | [audit.md#database-and-rls](audit.md#database-and-rls) | Check which role DATABASE_URL uses in production; if it is postgres or the table owner, plan a dedicated role with grants limited to the tessera schema |
| `TECH-PUBLIC-ORIGIN` | **MANUAL_GATE** | TESSERA_PUBLIC_ORIGIN set in production so e-mail links never depend on the Host header | Owner | [config.ts](../../server/config.ts), [auth-email.md#redirect-urls](auth-email.md#redirect-urls) | Confirm the Config Var is set (the server now logs a warning at start-up when it is missing in a Supabase mode) |
| `TECH-DATA-RIGHTS-REGISTRY` | **PASS** | Data rights registry consistent with the server: every withheld field gated, no CLEAR without evidence, every delivered column classified | Engineering | [data-rights.json](data-rights.json), [dataRights.ts](../../server/launch/dataRights.ts), [dataRights.test.ts](../../server/launch/dataRights.test.ts) |  |

### LEGAL

| Gate | State | Title | Owner | Evidence | Next step |
|---|---|---|---|---|---|
| `LEGAL-IDENTITY` | **MANUAL_GATE** | Publisher identity: name or company, legal form, registration (SIREN/RCS), VAT number, address, publication director | Owner + legal counsel | [legal-readiness.md](legal-readiness.md) | Provide the document or decision; record the approval (by, date, reference) in this registry |
| `LEGAL-CONTACT` | **MANUAL_GATE** | Published contact address (TESSERA_CONTACT_EMAIL) and a monitored mailbox | Owner + legal counsel | [legal-readiness.md](legal-readiness.md) | Provide the document or decision; record the approval (by, date, reference) in this registry |
| `LEGAL-NOTICE` | **MANUAL_GATE** | Legal notice (mentions légales) completed: publisher, host, intellectual property | Owner + legal counsel | [legal-readiness.md](legal-readiness.md) | Provide the document or decision; record the approval (by, date, reference) in this registry |
| `LEGAL-TERMS` | **MANUAL_GATE** | Terms of use (CGU): access, accounts, acceptable use of data and exports, liability, governing law | Owner + legal counsel | [legal-readiness.md](legal-readiness.md) | Provide the document or decision; record the approval (by, date, reference) in this registry |
| `LEGAL-SALES` | **MANUAL_GATE** | Terms of sale (CGV) for Pro: price incl./excl. VAT, duration, renewal, 14-day withdrawal right and waiver, online termination, refunds | Owner + legal counsel | [legal-readiness.md](legal-readiness.md) | Provide the document or decision; record the approval (by, date, reference) in this registry |
| `LEGAL-PRIVACY` | **MANUAL_GATE** | Privacy notice and record of processing validated (purposes, legal bases, recipients, retention, transfers, rights) | Owner + legal counsel | [legal-readiness.md](legal-readiness.md) | Provide the document or decision; record the approval (by, date, reference) in this registry |
| `LEGAL-COOKIES` | **MANUAL_GATE** | Cookie and tracker assessment: strictly necessary cookies only today; consent decision before any analytics provider | Owner + legal counsel | [legal-readiness.md](legal-readiness.md) | Provide the document or decision; record the approval (by, date, reference) in this registry |
| `LEGAL-DPA` | **MANUAL_GATE** | Processor agreements (DPA) and transfer safeguards: Supabase, Heroku, Stripe, Anthropic, Google, Sentry, SMTP and analytics providers | Owner + legal counsel | [legal-readiness.md](legal-readiness.md) | Provide the document or decision; record the approval (by, date, reference) in this registry |
| `LEGAL-MEDIATOR` | **MANUAL_GATE** | Consumer mediator appointed and named (required for any offer to consumers) | Owner + legal counsel | [legal-readiness.md](legal-readiness.md) | Provide the document or decision; record the approval (by, date, reference) in this registry |
| `LEGAL-REVIEW` | **BLOCKED** | Professional validation of all legal texts before the draft banner and noindex are lifted | Legal counsel | [legal-readiness.md](legal-readiness.md) | Counsel reviews the completed texts (requires LEGAL-IDENTITY, LEGAL-CONTACT, LEGAL-NOTICE, LEGAL-TERMS, LEGAL-SALES, LEGAL-PRIVACY, LEGAL-COOKIES, LEGAL-DPA, LEGAL-MEDIATOR) |

### DATA_RIGHTS

| Gate | State | Title | Owner | Evidence | Next step |
|---|---|---|---|---|---|
| `DR-PITCHAPI-STATS` | **MANUAL_GATE** | PitchAPI data shown to customers (identity, statistics, events, nationality) and its use in exports and AI prompts: written authorisation for paid redistribution | Owner | [data-provenance.md](data-provenance.md), [data-rights.json](data-rights.json) | PitchAPI published terms of use on 2026-11-29 (commercial use and redistribution allowed, no warranty on third-party competition data; phase 5G, docs/phase-5g/source-registry.json): the owner records a written decision on them (by, date, reference), with a legal view on competition data rights, before this gate can pass |
| `DR-TRANSFERMARKT` | **BLOCKED** | Transfermarkt-derived data: commercial redistribution right | Owner + legal counsel | [data-provenance.md](data-provenance.md), [plans.ts](../../server/entitlements/plans.ts) | Written licence from the rights holder; until then TESSERA_DATA_RIGHTS stays empty and the features stay withheld — restricted feature: blocks that feature, not the launch |
| `DR-MARKET-VALUES-CONTRACTS` | **BLOCKED** | Market values and contract data | Owner + legal counsel | [data-provenance.md](data-provenance.md), [plans.ts](../../server/entitlements/plans.ts) | Same licence as DR-TRANSFERMARKT (requires DR-TRANSFERMARKT) — restricted feature: blocks that feature, not the launch |
| `DR-RECRUITMENT` | **BLOCKED** | Recruitment module (depends on Transfermarkt-derived data) | Owner | [data-provenance.md](data-provenance.md), [plans.ts](../../server/entitlements/plans.ts) | Opens only after DR-TRANSFERMARKT; never by a plan change alone (requires DR-TRANSFERMARKT) — restricted feature: blocks that feature, not the launch |
| `DR-PLAYER-PHOTOS` | **BLOCKED** | Player photos served through /cdn (image rights of players and photographers) | Owner + legal counsel | [data-provenance.md](data-provenance.md), [data-rights.json](data-rights.json), [privateServer.ts](../../server/privateServer.ts) | Kept by Product Owner decision (phase 5F), attributed to PitchAPI and their holders; lift with written confirmation of the image rights PitchAPI grants for commercial display, or a legal opinion. Targeted fallback if refused: withhold the Image field and /cdn/images/players for customer accounts |
| `DR-CLUB-LOGOS` | **BLOCKED** | Club and competition logos (trademarks of third parties) | Owner + legal counsel | [data-provenance.md](data-provenance.md), [data-rights.json](data-rights.json), [privateServer.ts](../../server/privateServer.ts) | Kept by Product Owner decision (phase 5F), attributed; lift with a legal opinion on referential use of club logos or a licence. Competition badges are drawn by Tessera. Targeted fallback if refused: withhold logos for customer accounts |
| `DR-BIOGRAPHIES` | **BLOCKED** | Height, preferred foot and date of birth (Transfermarkt-derived): withheld from every customer account since entitlements version 4 (phase 5F); no biography text exists | Owner + legal counsel | [data-provenance.md](data-provenance.md), [data-rights.json](data-rights.json), [datasets.ts](../../server/entitlements/datasets.ts) | Opens only with the Transfermarkt licence (DR-TRANSFERMARKT) through TESSERA_DATA_RIGHTS; age is tracked by DR-AGE (requires DR-TRANSFERMARKT) — restricted feature: blocks that feature, not the launch |
| `DR-AGE` | **MANUAL_GATE** | Player age in whole years (computed from dates of birth that are 98.9 % Transfermarkt-derived), kept for every plan by Product Owner decision (phase 5F) | Owner + legal counsel | [data-provenance.md](data-provenance.md), [data-rights.json](data-rights.json) | Legal opinion on whether whole-year ages reuse the Transfermarkt database, or recomputation from a cleared source; age curves follow this gate |
| `DR-WHOSCORED-METRICS` | **BLOCKED** | Advanced metrics reconstructed from WhoScored (Opta) events for seasons 2021/22 to 2023/24 (upstream reserved to internal, private use) | Owner + legal counsel | [data-provenance.md](data-provenance.md), [data-rights.json](data-rights.json) | Kept by Product Owner decision (2026-12-05), which is not a validation of the rights: stays BLOCKED until a written licence covers commercial use, or the owner decides to withhold (proposed targeted protection) or replace them |
| `DR-FLAGS` | **MANUAL_GATE** | Country flags hotlinked from flagcdn.com (terms not verified; third-party request from the application) | Owner | [data-rights.json](data-rights.json), [flags.ts](../../utils/flags.ts) | Read and file the flagcdn terms, or self-host public-domain flags (also removes a third-party request, privacy register open point 2) |
| `DR-FONTS` | **PASS** | Brand and interface fonts (Archivo, Newsreader, IBM Plex Sans and Mono) | Engineering | [OFL-ibmplexsans.txt](../../brand/licenses/OFL-ibmplexsans.txt), [OFL-newsreader.txt](../../brand/licenses/OFL-newsreader.txt), [OFL-archivo.txt](../../brand/licenses/OFL-archivo.txt), [OFL-ibmplexmono.txt](../../brand/licenses/OFL-ibmplexmono.txt) | approval: SIL Open Font License 1.1 (licence texts shipped with the fonts), 2026-12-04 |
| `DR-BETTING-SOURCES` | **NOT_APPLICABLE** | Odds sources of the betting lab (owner-only, never in any plan) | Owner | [plans.ts](../../server/entitlements/plans.ts), [betting-lab.md](../../docs/betting-lab.md) |  |

### TRADEMARK

| Gate | State | Title | Owner | Evidence | Next step |
|---|---|---|---|---|---|
| `TM-CLEARANCE` | **MANUAL_GATE** | Availability search for the name and logo (INPI, EUIPO; Nice classes 9, 35, 41, 42) | Owner + IP counsel | [legal-readiness.md#trademark](legal-readiness.md#trademark) | Clearance search by an IP professional; file the opinion |
| `TM-FILING` | **BLOCKED** | Trademark filing (France or EU) if clearance is positive | Owner | [legal-readiness.md#trademark](legal-readiness.md#trademark) | File after TM-CLEARANCE (requires TM-CLEARANCE) |
| `TM-DOMAIN` | **MANUAL_GATE** | Production domain owned by the publisher, renewal and DNS access secured | Owner | [legal-readiness.md#trademark](legal-readiness.md#trademark) | Confirm registrant, renewal date and DNS access |

### TAX

| Gate | State | Title | Owner | Evidence | Next step |
|---|---|---|---|---|---|
| `TAX-VAT-REGIME` | **MANUAL_GATE** | VAT regime of the publisher (franchise or liable) and price display incl. VAT for consumers | Owner + accountant | [stripe-live-runbook.md#tax-and-invoicing](stripe-live-runbook.md#tax-and-invoicing) | Accountant's written decision; then configure |
| `TAX-OSS` | **MANUAL_GATE** | EU consumer sales: VAT of the customer's country, OSS registration above the EU threshold | Owner + accountant | [stripe-live-runbook.md#tax-and-invoicing](stripe-live-runbook.md#tax-and-invoicing) | Accountant's written decision; then configure |
| `TAX-B2B-REVERSE-CHARGE` | **MANUAL_GATE** | EU business customers: VAT number collection, VIES check, reverse charge mention | Owner + accountant | [stripe-live-runbook.md#tax-and-invoicing](stripe-live-runbook.md#tax-and-invoicing) | Accountant's written decision; then configure |
| `TAX-INVOICING` | **MANUAL_GATE** | Invoice mentions, numbering, retention, and the French e-invoicing reform timeline | Owner + accountant | [stripe-live-runbook.md#tax-and-invoicing](stripe-live-runbook.md#tax-and-invoicing) | Accountant's written decision; then configure |
| `TAX-STRIPE-TAX` | **MANUAL_GATE** | Stripe Tax or equivalent configured to match the decided regime | Owner + accountant | [stripe-live-runbook.md#tax-and-invoicing](stripe-live-runbook.md#tax-and-invoicing) | Accountant's written decision; then configure |

### PRICING

| Gate | State | Title | Owner | Evidence | Next step |
|---|---|---|---|---|---|
| `PRICE-PRO-AMOUNT` | **MANUAL_GATE** | Pro price decided and verified (the 49 €/month figure is not verified by any authoritative source) | Owner | [stripe-live-runbook.md#price](stripe-live-runbook.md#price) | Owner decides the amount, period and VAT treatment in writing |
| `PRICE-HT-TTC` | **BLOCKED** | Price displayed incl. VAT to consumers, excl. VAT to businesses where applicable | Owner + accountant | [stripe-live-runbook.md#price](stripe-live-runbook.md#price) | Follows TAX-VAT-REGIME and PRICE-PRO-AMOUNT (requires PRICE-PRO-AMOUNT, TAX-VAT-REGIME) |
| `PRICE-PUBLICATION` | **BLOCKED** | Publishing a price on /pricing (no price is published today) | Owner | [site.test.ts](../../server/site/site.test.ts) | Only after the price, VAT treatment and terms of sale are approved (requires PRICE-PRO-AMOUNT, PRICE-HT-TTC, LEGAL-SALES) |

### EMAIL_DNS

| Gate | State | Title | Owner | Evidence | Next step |
|---|---|---|---|---|---|
| `EMAIL-TEMPLATES-VERSIONED` | **PASS** | Auth e-mail templates (HTML + text), subjects and snapshots versioned; read-only comparison script | Engineering | [auth-confirm-signup.html](../../brand/templates/email/auth-confirm-signup.html), [email.test.ts](../../brand/email.test.ts), [supabase_auth_check.mjs](../../scripts/supabase_auth_check.mjs), [auth-email.md](auth-email.md) |  |
| `EMAIL-SMTP-PROVIDER` | **MANUAL_GATE** | Custom SMTP provider (EU) configured in Supabase; built-in Supabase mail is for testing only | Owner | [auth-email.md](auth-email.md) | Dashboard or DNS action by the owner; verify with scripts/supabase_auth_check.mjs where it applies |
| `EMAIL-SENDER-DOMAIN` | **MANUAL_GATE** | Sender domain, From and Reply-To decided | Owner | [auth-email.md](auth-email.md) | Dashboard or DNS action by the owner; verify with scripts/supabase_auth_check.mjs where it applies |
| `EMAIL-SPF` | **MANUAL_GATE** | SPF record authorising only the SMTP provider | Owner | [auth-email.md](auth-email.md) | Dashboard or DNS action by the owner; verify with scripts/supabase_auth_check.mjs where it applies |
| `EMAIL-DKIM` | **MANUAL_GATE** | DKIM keys published and aligned with the From domain | Owner | [auth-email.md](auth-email.md) | Dashboard or DNS action by the owner; verify with scripts/supabase_auth_check.mjs where it applies |
| `EMAIL-DMARC` | **MANUAL_GATE** | DMARC record (p=none with reports, then quarantine/reject) | Owner | [auth-email.md](auth-email.md) | Dashboard or DNS action by the owner; verify with scripts/supabase_auth_check.mjs where it applies |
| `EMAIL-TEMPLATES-APPLIED` | **MANUAL_GATE** | Templates and subjects applied in the Supabase dashboard and test-sent to Gmail, Outlook and Apple Mail | Owner | [auth-email.md](auth-email.md) | Dashboard or DNS action by the owner; verify with scripts/supabase_auth_check.mjs where it applies |
| `EMAIL-REDIRECT-ALLOWLIST` | **MANUAL_GATE** | Supabase Site URL and redirect allowlist restricted to <origin>/auth/confirm | Owner | [auth-email.md](auth-email.md) | Dashboard or DNS action by the owner; verify with scripts/supabase_auth_check.mjs where it applies |
| `EMAIL-ABUSE-CONTROLS` | **MANUAL_GATE** | Supabase auth rate limits raised to expected volume; CAPTCHA decision; bounce and complaint handling | Owner | [auth-email.md](auth-email.md) | Dashboard or DNS action by the owner; verify with scripts/supabase_auth_check.mjs where it applies |

### STRIPE_LIVE

| Gate | State | Title | Owner | Evidence | Next step |
|---|---|---|---|---|---|
| `STRIPE-TEST-E2E` | **MANUAL_GATE** | End-to-end run on Stripe test servers (checkout, webhook, portal, cancel, renewal failure); only a fake Stripe server has been used so far | Owner | [stripe-live-runbook.md#test-mode-end-to-end](stripe-live-runbook.md#test-mode-end-to-end) | Provide test-mode keys to a staging instance and run the documented scenario |
| `STRIPE-ACCOUNT-ACTIVATION` | **MANUAL_GATE** | Stripe account activated for live payments (business details, bank account, statement descriptor) | Owner | [stripe-live-runbook.md](stripe-live-runbook.md) | Owner completes Stripe activation; no live object is created before GO |
| `STRIPE-REFUNDS-DISPUTES` | **MANUAL_GATE** | Refund and dispute policy (charge.refunded and charge.dispute.* are not handled today) | Owner | [stripe-live-runbook.md#gaps](stripe-live-runbook.md#gaps) | Decide the policy; any code change is a separate, reviewed PR |
| `STRIPE-PORTAL-CONFIG` | **MANUAL_GATE** | Customer portal configuration (cancel at period end, no plan switching) recorded for live | Owner | [stripe-live-runbook.md](stripe-live-runbook.md) | Configure in the live dashboard at switch time |
| `STRIPE-API-VERSION` | **MANUAL_GATE** | Stripe API version pinned explicitly before live (follows the SDK today) | Engineering | [stripe-live-runbook.md#gaps](stripe-live-runbook.md#gaps) | Separate PR pinning apiVersion, with the test suite |
| `STRIPE-LIVE-CODE-PATH` | **BLOCKED** | Live-mode code path (absent by design: live keys and events are refused) | Engineering | [stripe-live-runbook.md](stripe-live-runbook.md) | Separate PR after pricing, tax and terms of sale are approved (requires PRICE-PRO-AMOUNT, LEGAL-SALES, TAX-VAT-REGIME, STRIPE-TEST-E2E) |
| `STRIPE-LIVE-OBJECTS` | **BLOCKED** | Live product, price and webhook endpoint created | Owner | [stripe-live-runbook.md](stripe-live-runbook.md) | Created only on the day of the switch, after GO (requires STRIPE-LIVE-CODE-PATH, STRIPE-ACCOUNT-ACTIVATION) |

### SEO_INDEXING

| Gate | State | Title | Owner | Evidence | Next step |
|---|---|---|---|---|---|
| `SEO-METADATA` | **PASS** | Canonical, Open Graph, sitemap, robots.txt and JSON-LD verified in production | Engineering | [seo.ts](../../server/site/seo.ts), [seo.test.ts](../../server/site/seo.test.ts), [audit.md#seo](audit.md#seo) |  |
| `SEO-INDEXING-OPEN` | **BLOCKED** | Indexing opened (TESSERA_SITE_INDEXING=on) | Owner | [indexingGuard.test.ts](../../server/site/indexingGuard.test.ts) | Only after legal review, data rights and trademark clearance (requires LEGAL-REVIEW, TM-CLEARANCE, DR-PITCHAPI-STATS) |
| `SEO-SEARCH-CONSOLE` | **BLOCKED** | Search Console and Bing Webmaster submission | Owner | [audit.md#seo](audit.md#seo) | After SEO-INDEXING-OPEN (requires SEO-INDEXING-OPEN) |

### OPERATIONS

| Gate | State | Title | Owner | Evidence | Next step |
|---|---|---|---|---|---|
| `OPS-INCIDENT-RUNBOOK` | **PASS** | Incident runbook, severity matrix and communication template | Engineering | [observability.md#incident-runbook](observability.md#incident-runbook) |  |
| `OPS-DSR-RUNBOOKS` | **PASS** | Runbooks for access, export, rectification, erasure and personal-data incidents | Engineering | [data-subject-runbooks.md](data-subject-runbooks.md) |  |
| `OPS-DSR-DRILL` | **MANUAL_GATE** | Data-subject request drill on a test account (export and erasure) within the one-month deadline | Owner | [data-subject-runbooks.md](data-subject-runbooks.md) | Run the export and erasure runbooks once on a test account and record the time taken |
| `OPS-BACKUPS` | **MANUAL_GATE** | Supabase backups / PITR level confirmed and one restore tested; Heroku and Sentry log retention known | Owner | [observability.md#backups-and-retention](observability.md#backups-and-retention) | Check the Supabase plan, run a restore into a scratch project, record the result |
| `OPS-ERROR-MONITORING-PROD` | **MANUAL_GATE** | Error monitoring activated in production (SENTRY_DSN, EU region) | Owner | [observability.md#error-monitoring](observability.md#error-monitoring) | Owner creates an EU Sentry project and sets SENTRY_DSN; listed as a processor in the privacy notice |
| `OPS-UPTIME-STATUS` | **MANUAL_GATE** | External uptime monitor and status page, hosted outside Heroku | Owner | [observability.md#uptime-and-status-page](observability.md#uptime-and-status-page) | Owner chooses a host (Uptime Kuma on separate infrastructure or a hosted service) |
| `OPS-ANALYTICS-PROD` | **MANUAL_GATE** | Analytics provider activated in production (Plausible Cloud EU target) | Owner | [analytics-plan.md](../../docs/phase-5d/analytics-plan.md) | Owner decision, privacy notice update, consent assessment; then set TESSERA_ANALYTICS (requires LEGAL-COOKIES, LEGAL-PRIVACY) |
| `OPS-SUPPORT` | **MANUAL_GATE** | Support channel, response targets and escalation path | Owner | [observability.md#incident-runbook](observability.md#incident-runbook) | Decide the channel and targets; publish them on /help once approved |
| `OPS-MARKETING` | **MANUAL_GATE** | No campaign or marketing e-mail before GO; consent and unsubscribe for any future newsletter | Owner | [email-production-checklist.md](../../docs/phase-5d/email-production-checklist.md) | After GO only |
| `OPS-LAUNCH-GO` | **BLOCKED** | Explicit GO from the owner to launch | Owner | [PHASE_5E_LAUNCH_GATES.md](PHASE_5E_LAUNCH_GATES.md) | Recorded in launchApproval after every other gate is lifted (requires all other launch gates) |

## Manual gates for the owner (summary)

Publisher identity and contact · lawyer review · CGU, CGV, privacy notice, cookies, DPAs · consumer mediator ·
VAT / OSS / invoicing · Pro price incl. and excl. VAT · trademark clearance and domain · data rights (PitchAPI
written authorisation, photos, logos, age, flags, WhoScored-reconstructed metrics (kept, rights not validated); market values, contracts,
recruitment, height, foot and date of birth stay withheld — [data-rights.json](data-rights.json)) · SMTP provider, sender domain, SPF, DKIM,
DMARC, templates, redirect allowlist, abuse controls · Stripe test end-to-end, activation, refunds and disputes,
portal, API version, then live · production error monitoring, uptime and status page, backups and restore test ·
analytics provider in production · support channel · marketing · indexing and search engine submission · GO.

Related: [audit](audit.md) · [security](security-asvs.md) · [observability](observability.md) ·
[privacy register](privacy-register.md) · [data-subject runbooks](data-subject-runbooks.md) ·
[data provenance](data-provenance.md) · [auth and e-mail](auth-email.md) · [legal readiness](legal-readiness.md) ·
[accessibility](accessibility.md) · [Stripe](stripe-live-runbook.md) · [final report](final-report.md)
