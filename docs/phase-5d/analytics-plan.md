# Phase 5D — analytics plan

Written before the adapter, updated in phase 5E. Status: **off by default**. The adapter supports Plausible and
Umami, the events are defined and tested, and **no provider is enabled in production**: nothing leaves the browser.

## Purpose

Measure whether the public pages lead visitors to sign-in or sign-up, and which plan they look at. Nothing about how
customers use the application is measured.

## Events

| Event | When | Properties | Emitted in 5D |
|---|---|---|---|
| `marketing_page_view` | a public page is shown | `path` | yes (to the no-op provider) |
| `primary_cta_clicked` | "Voir les offres" clicked | `path` | yes |
| `signup_started` | link to the sign-up page clicked (only shown while sign-up is open) | `path` | yes |
| `signup_completed` | an account is created | `path` | **no**: the sign-up page belongs to the sign-in bundle (`login.html`), outside 5D's scope; to be wired with the provider decision |
| `pricing_viewed` | `/pricing` is shown | `path` | yes |
| `plan_selected` | the CTA of a plan card is clicked | `path`, `plan` | yes |
| `demo_request_submitted` | a demo request is sent | `path` | **no**: there is no demo form (no destination; see the final report) |

## Data rules

- Properties are an **allowlist with fixed values**: `path` is one of the eight public paths, `plan` is `free` or
  `pro`. Any other key or value is dropped before the provider sees it (`sanitizeProps`, tested).
- Never sent: player names or identifiers, report contents, search terms, filters, e-mail addresses, account
  identifiers, IP addresses stored by Tessera, query strings, referrers with parameters.
- Unknown event names are ignored. A provider error never reaches the page.
- Pages of the application (`/` when signed in, account pages) are not measured.

## Architecture

`components/site/analytics.ts` exposes `createAnalytics(provider)`. `site.ts` reads `data-track` attributes written by
the server-rendered pages; mapping from `data-track` to events: `TRACKED_LINKS`.

Since phase 5E the provider is chosen by the server, never by the page:

- `server/site/analyticsConfig.ts` reads `TESSERA_ANALYTICS` (`off` by default; `plausible` or `umami`),
  `TESSERA_ANALYTICS_SITE` (site id or domain) and `TESSERA_ANALYTICS_ENDPOINT` (origin of the collector; default
  `https://plausible.io` for Plausible, required for Umami). Any invalid value keeps measurement off.
- Only when enabled, the server adds a `tessera-analytics` meta tag to public pages and adds the collector origin to
  `connect-src`. Disabled, the pages and the CSP are byte-for-byte those of 5D.
- `analyticsFromDocument` builds the provider from that tag: Plausible `POST /api/event` or Umami `POST /api/send`,
  with `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, the path only (no query string, no referrer, no
  identifier), and nothing sent when the browser signals Global Privacy Control or Do Not Track. No third-party
  script is loaded.
- Tests: `components/site/analytics.test.ts`, `server/site/analyticsConfig.test.ts`; `npm run check:site` fails if any
  public page makes a request outside its origin or carries the meta tag in the default configuration.

## Provider decision (owner gate)

| Option | Fit | Decision (5E) |
|---|---|---|
| Plausible Cloud, EU | Cookieless, EU-hosted and EU-owned, no device storage, nothing to operate | **Target**. Paid. Plausible's server code is AGPL-3.0: it is never copied into Tessera; only its HTTP event API is called. |
| Umami, self-hosted (MIT) | Cookieless, no personal data by default | **Fallback** if a self-hosted collector is preferred (host, database, maintenance). |
| Google Analytics, advertising pixels | Cookies, cross-site profiles | Rejected. |
| Consent management platform | — | None today (no consent-requiring tracker). If one is ever needed, c15t (Apache-2.0) is the documented option; nothing is installed. |

Activation in production stays an owner gate (OPS-ANALYTICS-PROD, after LEGAL-COOKIES and LEGAL-PRIVACY):

1. owner decision recorded in `docs/roadmap.md`;
2. privacy notice and record of processing updated (`docs/launch/privacy-register.md`, activity 13);
3. consent assessment written (CNIL audience-measurement exemption criteria);
4. then, and only then, set `TESSERA_ANALYTICS` and its two companions in the Config Vars.

A provider that sets a cookie or reads device storage needs a consent step **before** any send, with accept, refuse
and withdraw equally easy, and no send while consent is unknown.

## Consent

No banner today: Tessera sets no tracking cookie and reads no device storage for measurement. The only stored items
are the session cookies (strictly necessary) and the theme preference (`tessera.theme`, a user setting). Whether a
cookieless provider that stores nothing on the device can run without consent is a legal question (ePrivacy rules,
CNIL guidance on audience measurement): the owner's legal review answers it before a provider is connected.

## What would be measured, and what would not

| Question | Measurable | Not measurable by design |
|---|---|---|
| Do visitors reach pricing? | `pricing_viewed` / `marketing_page_view` | who the visitor is |
| Which plan interests them? | `plan_selected` by `plan` | what they do afterwards in the app |
| Does the page lead to sign-up? | `signup_started` (and `signup_completed` once wired) | e-mail, name, club |

No adoption, revenue or conversion figure is published from these events without a recorded methodology.
