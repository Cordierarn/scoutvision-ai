# Phase 5D — baseline (before any change)

Captured on 2026-12-04, read-only, before the first edit of the phase. The production address is written `<prod>`
everywhere: it never appears in the repository.

## Commit and branch

| Item | Value |
|---|---|
| Base commit | `683f3e9021625ee93a9640ce7a33c591977d6b15` (`main`, merge of phase 5C.7) |
| Working branch | `claude/blissful-mendel-1kdvcv`, reset to the base commit (the branch the session is allowed to push) |
| CI on the base commit | green: `frontend (tsc, vitest, build)` and `python (unittest)` |
| Production | Heroku, auto-deployed from `main`; `/readyz` → `{"status":"ready","checks":{"data":"ready","database":"ok"}}` |

## Route inventory

Before 5D, the access guard (`server/privateServer.ts`) serves only the sign-in and account pages without a session.
Every other navigation is redirected to sign-in; the application has no URL router.

| Path | Production (supabase mode), no session | Local build (legacy mode), no session |
|---|---|---|
| `/` | 302 → `/compte/connexion` | 302 → `/login` |
| `/features`, `/pricing`, `/help`, `/contact`, `/legal`, `/privacy`, `/terms` | 302 → `/compte/connexion?next=…` | 302 → `/login?next=…` |
| `/robots.txt`, `/sitemap.xml` | 302 to sign-in (HTML accept) or 401 | same |
| `/login` | 302 → `/compte/connexion` | 200 |
| `/compte`, `/compte/connexion`, `/compte/inscription` | 200 | 302 (account pages need a Supabase mode) |
| `/healthz`, `/readyz` | 200 | 200 |
| `/index.html` | 302 to sign-in | 302 to sign-in |
| `/data/index.json`, `/api/*`, `/cdn/*` | 401 | 401 |

Every response carries `X-Robots-Tag: noindex, nofollow` and the CSP `default-src 'self'; script-src 'self'; …`.
No public marketing page, no `robots.txt`, no sitemap, no canonical URL, no Open Graph or structured data exists.

## Screenshots

`/` without a session (it shows the sign-in page), 1440 × 900 and 390 × 844, dark and light:
[desktop dark](screenshots/before-home-desktop-dark.png), [desktop light](screenshots/before-home-desktop-light.png),
[mobile dark](screenshots/before-home-mobile-dark.png), [mobile light](screenshots/before-home-mobile-light.png).

## Lighthouse (lab data)

Lighthouse 13.6.0, Chrome headless, local production build, `/` (which ends on `/login`), median of 3 runs.

| Preset | Performance | Accessibility | Best practices | SEO | LCP | TBT | CLS | Transfer |
|---|---|---|---|---|---|---|---|---|
| Mobile | 99 | 100 | 100 | 50 | 1 056 ms | 104 ms | 0 | 190 583 B |
| Desktop (2 valid runs of 3) | 100 | 100 | 100 | 50 | 318 ms | 0 ms | 0 | 190 583 B |

SEO 50 is expected for a sign-in page: no meta description, `noindex` (`is-crawlable`). Other audits below 0.9:
`redirects`, `unused-css-rules`, `unused-javascript`, `bf-cache`. No field data (CrUX) exists for this site; none is
claimed.

## Bundle sizes (production build)

Initial load of each HTML entry (entry chunk, static imports and their CSS):

| Entry | JS | JS gzip | CSS | CSS gzip |
|---|---|---|---|---|
| `index.html` (application) | 1 528.5 KiB | 456.3 KiB | 97.7 KiB | 16.9 KiB |
| `login.html` (sign-in and account pages) | 281.2 KiB | 91.2 KiB | 97.7 KiB | 16.9 KiB |

`dist/assets` total: 3 120.2 KiB. Server bundle (`dist-server/`): 348 050 B.

## Tests

| Command | Result |
|---|---|
| `npx tsc --noEmit -p .` | no error |
| `npm test` (Vitest) | 1 627 passed (integration suites that need a database are skipped without one) |
| `npm run test:data` | passed |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` (with dev) | 3 in dev tooling (`vitest` → `@vitest/mocker`, `tinypool`), present before 5D, not shipped |

## Pricing source of truth

- The repository contains **no price**. `server/billing/` reads the price from Stripe at run time and accepts only
  **test mode** (`livemode: false`; a live key is refused). Billing is off by default (`TESSERA_BILLING`).
- `docs/billing.md` names €49.00 / month only as the amount to create in the Stripe **test** dashboard.
- No product document, contract or live Stripe configuration confirms a commercial price.

Conclusion: **the 49 €/month figure is not authoritative.** No price is published; public pages say the price will be
published when sales open.

## Protected files and configuration (not modified by 5D)

| Area | Files or settings |
|---|---|
| Supabase | `db/migrations/`, `server/db/`, `server/account/` (auth flows), project settings and templates in the Supabase dashboard |
| Stripe | `server/billing/` (`policy.ts`, `stripeGateway.ts`, webhooks, checkout, portal), Stripe dashboard |
| Entitlements | `server/entitlements/` rules, `ENTITLEMENTS_VERSION` (3), `BILLING_POLICY_VERSION` |
| Models and data | `scripts/` pipeline, `public/data/` (not in Git), data contracts |
| Secrets and hosting | Heroku Config Vars, buildpacks, domains; `TESSERA_AUTH_MODE`, `TESSERA_BILLING`, `TESSERA_ENTITLEMENTS`, `TESSERA_DATA_RIGHTS` |
| Rights | data-rights assumptions (`TESSERA_DATA_RIGHTS` not set: Transfermarkt-dependent features withheld) |
| Phase 5C outputs | PDF and CSV exports, scouting reports |

## Known gaps and blockers

| Gap | Effect on 5D |
|---|---|
| No authoritative price | No price published. |
| Data rights: PitchAPI terms for commercial redistribution not confirmed; Transfermarkt and WhoScored not licensed | Recruitment and market values withheld; launch blocked on rights. |
| Legal pages do not exist; no legal review; trademark not cleared | Legal pages delivered as drafts only; indexing off by default. |
| No contact channel or mail provider; DB schema protected | No contact or demo form. |
| Supabase sends auth e-mails through its built-in test SMTP | Custom SMTP needed before real users (checklist delivered). |
| Entitlements enforcement in production not verified with a customer account | Reported as a launch gate. |
| No production credentials available to this session | No authenticated production smoke test possible. |
| No Lighthouse, axe or Playwright in the repository | Added as quality gates. |
