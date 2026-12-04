# Phase 5D — analytics plan

Written before the adapter. Status: **prototype behind a gate**. The adapter exists, the events are defined and
tested, and **no provider is connected**: nothing leaves the browser.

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

`components/site/analytics.ts` exposes `createAnalytics(provider)`. `site.ts` creates it with `noopProvider` and
reads `data-track` attributes written by the server-rendered pages. Mapping from `data-track` to events:
`TRACKED_LINKS`.

## Provider decision (owner gate)

| Option | Fit | Decision |
|---|---|---|
| Umami, self-hosted (MIT) | Cookieless, no personal data by default, small script | **Preferred**, but self-hosting needs an owner decision, a host, a database and maintenance. Not deployed in 5D. |
| Plausible Cloud | Cookieless, EU-hosted | Possible, paid. Plausible's server code is AGPL-3.0: it is never copied into Tessera. |
| Google Analytics, advertising pixels | Cookies, cross-site profiles | Rejected. |

Connecting a provider requires, in one PR:

1. an owner decision recorded in `docs/roadmap.md`;
2. a provider object implementing `AnalyticsProvider.send` (no third-party script tag if the provider allows a
   first-party endpoint);
3. the CSP updated (`connect-src`, and `script-src` only if a script is loaded) and its test;
4. the privacy notice updated (`/privacy` draft);
5. if the provider sets a cookie or reads device storage: a consent step **before** any send, with accept, refuse and
   withdraw equally easy, and no send while consent is unknown.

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
