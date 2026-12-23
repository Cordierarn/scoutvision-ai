# Phase 5D — marketing and communication: final report

Base commit `683f3e9`. Baseline: [baseline.md](baseline.md). Plan and decision log: [plan.md](plan.md).
The production address is written `<prod>`.

> **Phase 5D-R.** The visual language of the public pages and the structure of the home page were redesigned in
> phase 5D-R ([final report](../phase-5d-r/final-report.md)); routes, metadata, indexing, offers and legal drafts of
> this phase are unchanged.

> **Merge and deployment evidence.** A file cannot contain the SHA of the merge commit that adds it. The PR number,
> the CI results on the final commit, the merge SHA, the Heroku deployment status and the public smoke test are
> recorded in the closing comment of the Phase 5D pull request and in the phase hand-over message.

## 1. Implemented scope

| Brief section | Delivered |
|---|---|
| A. Public marketing surface | `/` (landing, ten sections in the mandated order: hero, value proposition and fictional product proof together at the top, three workflows, evidence and method, feature proof, Free/Pro comparison, trust, FAQ, final CTA), `/features`, `/pricing`, `/help` (getting started and FAQ), `/contact` (only with `TESSERA_CONTACT_EMAIL`), `/legal`, `/privacy`, `/terms` as **drafts** with a visible "Projet, non validé" banner. |
| B. Pricing | Comparison generated from one typed source (`components/site/planComparison.ts`) reading `PLANS`, `CUSTOMER_FEATURES` and `pendingFeatures()`. No price published; neutral wording "Tarif publié à l'ouverture commerciale". Tests bind every public claim to the catalogue. |
| C. SEO | Per-route title, description, canonical, robots, Open Graph and X tags written by the server; safe fallback head in `site.html`; 1 200 × 630 share image generated from the brand tokens and logo; JSON-LD Organization, WebSite, SoftwareApplication (no rating, review or price); `robots.txt` and `sitemap.xml` from the route table; indexing switch off by default. |
| D. Analytics | Plan ([analytics-plan.md](analytics-plan.md)), typed adapter with event and property allowlists and a no-op provider. No tracker, no cookie, no banner. |
| E. Transactional e-mail | Inventory and production checklist ([email-production-checklist.md](email-production-checklist.md)); two Supabase Auth templates (HTML + text) generated from the tokens, not applied. No newsletter. |
| F. Forms and anti-spam | No form (no destination; see deferred scope). The contact page is a mailto link shown only when the owner publishes an address. |
| G. Accessibility, performance, motion | Server-rendered HTML, skip link, landmarks, one `h1` per page, no skipped heading level, native `<details>` menu and FAQ, keyboard focus rings, AA contrast from the tokens, CSS transitions only (none under reduced motion), no image without intrinsic size, no autoplay or parallax, fonts preloaded. Motion not added. |
| H. Quality gates | `npm run check:site` (Playwright + axe, WCAG 2.2 AA tags) and Lighthouse CI (3 runs, median) in a new CI job `site (axe, Lighthouse)`. |
| I. Documentation | Getting started page and FAQ; this folder's documents. No documentation framework, no sales deck. |

### Route and file inventory

| Path | Without a session | With a session |
|---|---|---|
| `/` | landing page (200) | application, unchanged (`Vary: Cookie`) |
| `/features`, `/pricing`, `/help` | public page (200) | public page (200) |
| `/legal`, `/privacy`, `/terms` | draft page (200, never indexed) | same |
| `/contact` | 200 only with `TESSERA_CONTACT_EMAIL`, otherwise unchanged guard behaviour (redirect to sign-in) | same |
| `/robots.txt`, `/sitemap.xml` | 200 | 200 |
| `/social/tessera-1200x630.png` | 200 | 200 |
| Everything else (`/index.html`, `/data/*`, `/api/*`, `/cdn/*`, app paths, account pages) | **unchanged** | **unchanged** |

| Area | Files |
|---|---|
| Pages | `components/site/{routes,context,planComparison,analytics}.ts`, `components/site/{SiteLayout,sections,pages}.tsx`, `styles/site.css`, `site.html`, `site.ts` |
| Server | `server/site/{seo,service}.ts`, `server/site/render.tsx`; wiring in `server/privateServer.ts` (option `site`, public assets of `site.html`, share image path), `server/production.ts`, `vite.config.ts` (entry, share image, dev rendering), `tailwind.config.js` |
| Brand | `brand/scripts/{templates,generate}.ts`, `png-jobs.json`; generated `templates/social/social-preview-1200x630.svg`, `assets/png/social-preview-1200x630.png`, `templates/email/auth-*.{html,txt}` |
| Quality | `scripts/site_quality.mjs`, `scripts/serve_public_build.mjs`, `lighthouserc.json`, `.github/workflows/ci.yml` (job `site`), `scripts/verify_private.mjs` (accepts the public landing) |
| Tests | `components/site/planComparison.test.tsx`, `components/site/analytics.test.ts`, `server/site/seo.test.ts`, `server/site/site.test.ts`, `brand/email.test.ts` |
| Docs | `docs/phase-5d/*`, `docs/deployment.md`, `docs/authentication.md`, `docs/roadmap.md`, `README.md`, `CLAUDE.md`, `brand/README.md`, `.claude/skills/frontend-quality/SKILL.md` |

## 2. Deferred scope

| Item | Why | What unblocks it |
|---|---|---|
| Published price | No authoritative source (section 4) | Owner decision, live Stripe price, legal terms |
| Contact / demo form, Turnstile | No destination: no mail provider in the server; storing requests needs a table in the protected schema | Owner choice of destination (provider or migration); then server validation, size limits, rate limit, honeypot, no logging (section F rules) |
| Analytics provider | Self-hosting Umami needs an owner decision and hosting | Steps in [analytics-plan.md](analytics-plan.md) |
| `signup_completed` event | Sign-up lives in the sign-in bundle, outside 5D | Wire with the provider |
| Applying e-mail templates, custom SMTP | Supabase project protected | Owner, in the Supabase dashboard ([checklist](email-production-checklist.md)) |
| Final legal texts | Need legal review | Owner and counsel; then lift the draft flag |
| Search indexing | Legal drafts, trademark and data rights not cleared | `TESSERA_SITE_INDEXING=on` once cleared |
| Product narrative page | Optional in the brief; not needed for the pages above | — |
| Route-specific metadata for application pages | Application is private, `noindex`, no router; no migration attempted | Not needed |

## 3. Decisions and sources

| Decision | Source |
|---|---|
| Server rendering of public pages instead of a head library or SSR migration | Existing Vite SSR server build and React; [plan.md](plan.md) |
| Origin from configured public origin, else validated request host | `allowedOrigins` in `server/production.ts`; no domain in the repository (CLAUDE.md) |
| Plans from the catalogue, withheld features from `pendingFeatures` | `server/entitlements/plans.ts`, CLAUDE.md data-rights rule |
| Indexing off by default | Launch gates in section 8 |
| Dependencies | [dependency-decisions.md](dependency-decisions.md) |
| Share image and e-mails generated by the brand pipeline | `brand/` is the only colour source (CLAUDE.md, frontend-quality skill) |

## 4. Pricing verification

The repository contains no price. Billing reads prices from Stripe at run time and refuses live mode; billing is off
by default. `docs/billing.md` names €49.00 / month only as the amount to create in the Stripe **test** dashboard.
No contract, product document or live configuration confirms it. **Not authoritative: no price is published.** No
Stripe product, price, webhook, checkout or portal was touched.

## 5. Before / after evidence

### Screenshots

Before (the landing address showed the sign-in page): `screenshots/before-home-*`.
After, at 1 440 × 900 and 390 × 844, dark and light: `screenshots/after-{home,features,pricing,help,terms}-{desktop,mobile}-{dark,light}.png`.

### Lighthouse (lab data, local production build, median of 3 runs)

| Page | Preset | Perf. | A11y | Best pr. | SEO | LCP | TBT | CLS | Transfer |
|---|---|---|---|---|---|---|---|---|---|
| `/` before (sign-in page) | mobile | 99 | 100 | 100 | 50 | 1 056 ms | 104 ms | 0 | 190 583 B |
| `/` before (sign-in page) | desktop | 100 | 100 | 100 | 50 | 318 ms | 0 ms | 0 | 190 583 B |
| `/` after, indexing off | mobile | 100 | 100 | 100 | 66 | 903 ms | 0 ms | 0 | 135 305 B |
| `/` after, indexing off | desktop | 100 | 100 | 100 | 66 | 245 ms | 0 ms | 0.001 | 135 305 B |
| `/features` after, indexing off | mobile | 100 | 98 → 100¹ | 100 | 66 | 904 ms | 0 ms | 0 | 129 614 B |
| `/pricing` after, indexing off | mobile | 100 | 100 | 100 | 66 | 1 655 ms | 0 ms | 0.001 | 131 767 B |
| `/help` after, indexing off | mobile | 100 | 100 | 100 | 66 | 903 ms | 0 ms | 0 | 129 329 B |
| `/`, `/features`, `/pricing`, `/help` after, indexing on (Lighthouse CI config) | mobile | 100 | 100 | 100 | 100 | 902–910 ms | 0–2 ms | ≤ 0.001 | 129–135 kB |

SEO 66 with indexing off is the intended `noindex` (`is-crawlable`). ¹ `heading-order` on `/features` was fixed
(visually hidden `h2`) and a test now checks heading levels on every page. Remaining audits below 0.9:
`unused-css-rules` (the public pages share the application's Tailwind stylesheet, 18 KiB gzip) and the
render-blocking stylesheet insight. **No field data (CrUX) exists; none is claimed.**

Lighthouse CI thresholds (`lighthouserc.json`, median of 3 runs per page, 4 pages): performance ≥ 0.90,
accessibility ≥ 0.95, best practices ≥ 0.95, SEO ≥ 0.90 (indexing on in CI), CLS ≤ 0.1 (errors); LCP ≤ 2 500 ms and
TBT ≤ 200 ms (warnings). Local run: all assertions passed.

### Bundles (production build, initial load per entry)

| Entry | Before JS (gzip) | After JS (gzip) | Before CSS (gzip) | After CSS (gzip) |
|---|---|---|---|---|
| `index.html` (application) | 456.3 KiB | 456.6 KiB | 16.9 KiB | 17.1 KiB |
| `login.html` | 91.2 KiB | 91.5 KiB | 16.9 KiB | 17.1 KiB |
| `site.html` (new) | — | 2.3 KiB (5.1 KiB raw) | — | 18.0 KiB (shared stylesheet + 0.9 KiB `site.css`) |

The application and sign-in pages grow by 0.2–0.3 KiB gzip (Tailwind classes of the public pages in the shared
stylesheet, theme helpers in the shared chunk). Server bundle: 348 050 B → 418 397 B (page components and
`react-dom/server`, already a dependency). A landing page is about 62 kB of HTML (13 kB gzip), mostly inline SVG icons
and the two logo inks.

### Accessibility (axe-core 4.14.1, WCAG 2.0/2.1/2.2 A and AA tags)

28 runs (7 pages × desktop and mobile × dark and light): **0 violations**. `npm run check:site` also passed its
215 checks: no horizontal scroll at 320, 390, 768, 1 024, 1 440 and 1 600 px; skip link first and visible on focus;
Enter moves focus to `main`; visible focus indicator on every element reached by keyboard; mobile menu opens with the
keyboard; theme toggle applies, stores and announces the theme; no transition or animation under reduced motion;
no console or CSP error; lab CLS ≤ 0.0013; metadata, canonical, Open Graph, X card and JSON-LD per page;
`robots.txt`, `sitemap.xml`, every sitemap URL answering 200; `/data`, `/api` and `/index.html` still private.
Not done: screen-reader test (no assistive technology in this environment).

## 6. Tests and CI

| Command | Before | After |
|---|---|---|
| `npx tsc --noEmit -p .` | pass | pass |
| `npm test` | 1 627 passed | 1 676 passed (63 skipped: database suites without a database, real-data suites without data) |
| `npm run test:data` | pass | 343 tests, OK |
| `npm run brand:build -- --check` | up to date | 59 files, up to date |
| `npm audit --omit=dev` | 0 | 0 |
| `npm audit` | 3 (dev tooling) | same 3, none added |
| `npm run check:site` (local build) | — | 215 / 215, axe 0 violations |
| Lighthouse CI (local, CI config) | — | all assertions passed |

New tests: plan comparison ↔ catalogue (every customer feature exactly once, no owner feature, cells, withheld
features, FAQ and features-page claims, no price), SEO (per-route head, escaping, noindex states, JSON-LD content and
escaping, robots, sitemap, route table), guard routing (landing without session, application with session, pending
account to `/compte`, nothing private opened, methods, ETag and gzip, contact switch, behaviour without the site
service), page content (no price, customer or certification claim, fictional proof, one `h1`, heading order, draft
banners, sign-up link only when open), bundle boundary (`site.ts` imports only the theme, the analytics adapter and
the route table), analytics allowlist, e-mail templates.

## 7. Dependency and license delta

Dev only: `schema-dts` 2.1.0 (Apache-2.0), `playwright` 1.63.0 (Apache-2.0), `@axe-core/playwright` 4.14.1
(MPL-2.0, with `axe-core` MPL-2.0). CI only via `npx`: `@lhci/cli` 0.16.1 (Apache-2.0). No production dependency
added. Rejected: `@unhead/react`, `vite-plugin-sitemap`, `motion`. Details: [dependency-decisions.md](dependency-decisions.md).

## 8. Remaining gates before a commercial launch

| Gate | Status |
|---|---|
| Data rights | PitchAPI terms cover personal use; commercial redistribution not confirmed. Transfermarkt and WhoScored-derived data not licensed (Recruitment and market values withheld). |
| Legal | Legal notice, privacy policy and terms are structure-only drafts; no legal review. |
| Trademark | "Tessera" not cleared. |
| Pricing and billing | No authoritative price; Stripe in test mode only; billing off by default. |
| Entitlements | Enforcement in production not verified with a real customer account. |
| E-mail | Supabase built-in SMTP (testing only); custom SMTP, SPF, DKIM, DMARC to do; templates not applied. |
| Contact | No contact channel or form. |
| Analytics | No provider; consent question to settle with the provider choice. |
| Authenticated production smoke test | Not possible from this session: no production credentials (production runs Supabase accounts). |
| Indexing | Off by default; to open only after the gates above. |

## 9. Protected areas — confirmation

Not modified: Supabase project, schema, migrations, RLS, auth flows and templates in the dashboard; Stripe
products, prices, webhooks, checkout, portal (`server/billing/` untouched); entitlement rules (`server/entitlements/`
untouched, `ENTITLEMENTS_VERSION` 3, `BILLING_POLICY_VERSION` unchanged); football models, pipeline, datasets and data
contracts (`scripts/` pipeline untouched; only two new Node quality scripts); AI prompts; Heroku Config Vars,
buildpacks and domains; data-rights assumptions (`TESSERA_DATA_RIGHTS` not set); Phase 5C exports and reports. No
secret, customer data, player data or production identifier is in the repository or the screenshots (the product
proof is a fictional profile, labelled as such).

## 10. Recommendation

**NO-GO for a commercial launch.** The public pages are ready to be reviewed and can be served (indexing off), but
selling Tessera needs the data-rights, legal, trademark, pricing, billing, e-mail and entitlement-verification gates of
section 8 to be closed first. **GO for keeping the public pages online with indexing off** after merge, as a
non-indexed presentation of the product, pending the owner's validation.
