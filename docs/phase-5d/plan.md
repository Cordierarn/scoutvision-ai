# Phase 5D — plan and decision log

Written after the read-only audit ([baseline.md](baseline.md)), before any code change. Base commit `683f3e9`.

## What the audit changes in the brief

| Brief item | Audit finding | Consequence |
|---|---|---|
| Public routes `/`, `/features`, `/pricing`, … | No public page exists. Every path except the sign-in pages redirects to sign-in (302). The application has no URL router: any path serves the same single-page app to a signed-in user. | Add the pages to the access guard (`server/privateServer.ts`) as an explicit allowlist. `/` shows the landing page to a visitor without a session and the application to a signed-in user, as today. |
| Head manager, route metadata | Client-rendered React, no head library, no SSR of pages. The server already has a Vite SSR build (`dist-server/`) and serves every HTML response itself. | Render the public pages **on the server** (React `renderToStaticMarkup`, existing dependencies) with the head written per route. No client router, no hydration, no head library. This is not a migration: the application and the sign-in bundle are untouched. |
| Canonical URLs, sitemap, Open Graph need an absolute origin | The production address must not appear in the repository (CLAUDE.md). The server already reads an optional `TESSERA_PUBLIC_ORIGIN` / `SCOUTVISION_PUBLIC_ORIGIN`. | Origin resolved at request time: configured public origin first, else the request host (production behind the Heroku router only). Nothing about the domain is committed or built in. |
| Pricing, 49 €/month | No price in the code. The price is read from Stripe at run time, Stripe runs in **test mode only** (`live` is refused), billing is off by default. `docs/billing.md` names €49.00 only as the price to create in the Stripe **test** dashboard. | **Not authoritative.** No price is published. The comparison is generated from the entitlement catalogue (`server/entitlements/plans.ts`) and the data rights the server enforces. |
| Feature proof for Recruitment | `recruitment.use` and `market.values` depend on Transfermarkt; they are withheld from every customer plan until `TESSERA_DATA_RIGHTS` confirms the right. | Recruitment is described as not open to plans while the right is unconfirmed, computed from the server's own rule, never hard-coded. |
| Contact / demo form | No e-mail provider in the server (Supabase sends only its own auth e-mails). Storing requests needs a new table: Supabase schema and migrations are protected. | **No form in 5D** (no destination it could deliver to). `/contact` shows a mailto link only when the owner sets `TESSERA_CONTACT_EMAIL`; otherwise the route answers 404 and no page links to it. Anti-spam controls (section F) stay documented for the phase that adds a destination. |
| Analytics (Umami preferred) | No analytics, no tracker, no cookie except the session. Self-hosting Umami needs an owner decision, a host and a CSP change. | Typed event adapter with a no-op provider: events are defined and checked (no personal data), nothing leaves the browser. No cookie banner, because nothing needs consent. |
| Transactional e-mail | Supabase Auth sends two messages Tessera uses: address confirmation and password reset (default templates, `{{ .ConfirmationURL }}`). Stripe test mode sends nothing to customers. The server sends no e-mail. | Two Tessera templates (HTML and text) for the Supabase dashboard, as files. Not applied: the Supabase project is protected. |
| Lighthouse, axe, Playwright | None in the repository. Chromium is on the CI runners. | Playwright + axe script for the public pages, and Lighthouse CI, in a new CI job that builds and serves the production bundle with throwaway credentials. |
| Motion | Not installed. The brand uses short CSS transitions and already honours `prefers-reduced-motion`. | Not added. |
| Indexing | The site is not ready for search engines: legal pages are drafts, trademark clearance is not done, and commercial data rights are not established. | Indexing is a server switch, **off by default** (`TESSERA_SITE_INDEXING=on` to open it): pages carry `noindex` and an `X-Robots-Tag` header until the owner opens it. The sitemap, canonical tags and structured data are produced and validated either way. |

## Implementation steps

1. Typed route table (`components/site/routes.ts`): path, title, description, indexable, sitemap membership.
2. Public pages (`components/site/`): landing, features, pricing, getting started with FAQ, contact (conditional), three legal drafts. Synthetic product proof only, labelled as such.
3. Plan comparison (`components/site/planComparison.ts`) built from `PLANS`, `CUSTOMER_FEATURES` and `pendingFeatures()`; tests tie every claim to the catalogue.
4. Server rendering (`server/site/`): head and JSON-LD per route, `robots.txt`, `sitemap.xml`, origin resolution, indexing switch, cache headers; guard routing in `server/privateServer.ts` with tests.
5. Client bundle `site.html` → `site.ts`: theme toggle, analytics adapter, no application code; bundle boundary test.
6. Social preview 1200×630 from the brand tokens and logo geometry.
7. E-mail templates and checklists; analytics plan; dependency decisions.
8. Quality gates: Playwright + axe script, Lighthouse CI config and CI job.
9. Before/after evidence, final report.

## Not in scope (unchanged)

Supabase project, schema, migrations, RLS and auth flows; Stripe products, prices, webhooks, checkout and portal;
entitlement rules (`ENTITLEMENTS_VERSION` stays 3); billing rules (`BILLING_POLICY_VERSION` unchanged); football
models, pipeline, datasets and data contracts; AI prompts; Heroku configuration; existing exports and reports; the
application pages and the sign-in pages.
