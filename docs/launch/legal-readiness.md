# Legal readiness (phase 5E)

**Nothing in this document is legal advice and no text is validated.** It lists what a France + EU launch of a paid
service to consumers and businesses requires, what the public pages contain today, and how the repository prevents
a draft from passing for a validated text. Every item is a manual gate for the owner with professional counsel.

## Public legal pages today

| Page | Route | State | Indexing | Content |
|---|---|---|---|---|
| Mentions légales | `/legal` | draft (eyebrow "Projet") | always `noindex` (draft route) | structure: publisher, hosting, intellectual property, contact — all "À compléter" |
| Politique de confidentialité | `/privacy` | draft | always `noindex` | data actually processed (from the code), purposes, processors, retention, rights, cookies and trackers, processors and agreements — open items "À compléter" |
| Conditions d'utilisation | `/terms` | draft | always `noindex` | access, plans, use of data and exports, limits, terms of sale for Pro (price incl. VAT, 14-day withdrawal and waiver, online termination, refunds), consumer mediation — open items "À compléter" |
| Contact | `/contact` | served only when `TESSERA_CONTACT_EMAIL` is set | follows indexing | the published address |

Phase 5E added the missing rubrics (contact, cookies and trackers, processors and agreements, terms of sale,
consumer mediation) as placeholders. No legal wording was invented.

Guards (tests that fail if a draft is presented as final or a rubric disappears):

- `server/site/legalReadiness.test.ts`: the three pages stay drafts marked "Projet"; each required rubric exists and
  still contains "À compléter"; one `h1`, one `h2` per rubric; every internal link of every public page resolves to a
  served page, an account entry, an anchor present in the page, or the published mailto.
- `server/site/indexingGuard.test.ts`: draft pages stay `noindex` even when indexing is opened.
- `npm run check:launch`: fails while the publishable identity is incomplete (below).

When counsel delivers validated texts, the drafts are replaced in a dedicated PR that removes the "Projet" marker,
updates these tests and records the approval on each LEGAL gate.

## Publishable identity (`check:launch`)

`npm run check:launch` reads these server variables (never written in the repository) and reports each missing or
placeholder value by name, without printing any value:

| Variable | Requirement |
|---|---|
| `TESSERA_LEGAL_ENTITY` | name or company name, legal form (LCEN art. 6 III) |
| `TESSERA_LEGAL_REGISTRATION` | SIREN/RCS, intra-EU VAT number where applicable |
| `TESSERA_LEGAL_ADDRESS` | address of the publisher |
| `TESSERA_LEGAL_PUBLICATION_DIRECTOR` | publication director |
| `TESSERA_CONTACT_EMAIL` | published, monitored contact address (also opens `/contact`) |
| `TESSERA_LEGAL_HOSTING` | host's name, address and telephone |
| `TESSERA_LEGAL_MEDIATOR` | consumer mediator (French Consumer Code L612-1; required for any consumer offer) |
| `TESSERA_LEGAL_REVIEW` | reference of the professional validation of the texts |

Today none is set: the check fails, as it must.

## Requirements checklist

| Gate | Requirement | Notes for counsel |
|---|---|---|
| LEGAL-IDENTITY | publisher identity and registration | sole trader or company: drives VAT, invoices and liability |
| LEGAL-CONTACT | reachable contact, answered | also the address for data-subject requests |
| LEGAL-NOTICE | mentions légales complete | publisher, director, host, IP |
| LEGAL-TERMS | CGU | accounts, acceptable use, no bulk extraction or resale of data, exports, AI texts, "no score is a verdict", liability, availability, governing law |
| LEGAL-SALES | CGV for Pro | price incl. VAT for consumers; duration and renewal; 14-day withdrawal right and the express request and acknowledgement needed to start the service immediately; online termination ("résiliation en trois clics"); refunds; invoices; B2B terms if sold to clubs |
| LEGAL-PRIVACY | privacy notice from the [record of processing](privacy-register.md) | legal bases, retention, transfers, rights, CNIL complaint |
| LEGAL-COOKIES | cookie assessment | only strictly necessary cookies today; any audience measurement assessed before activation |
| LEGAL-DPA | processor agreements and transfer safeguards | Supabase, Heroku, Stripe, Anthropic, Google, Sentry, SMTP provider, analytics provider, flagcdn |
| LEGAL-MEDIATOR | consumer mediator appointed | name and contact on the terms of sale |
| LEGAL-REVIEW | professional validation of the whole set | lifts the drafts; prerequisite of SEO-INDEXING-OPEN |
| DR-* | data rights | see [data-provenance.md](data-provenance.md) |
| — | Accessibility statement | EU Accessibility Act (applies to e-commerce services for consumers since 28 June 2025; micro-enterprises are exempt for services): counsel to confirm the status and whether a statement is due |
| — | Platform/DSA obligations | Tessera hosts no user-generated public content: counsel to confirm no DSA obligation beyond a contact point |

## Trademark

| Gate | State | Action |
|---|---|---|
| TM-CLEARANCE | manual | availability search for "Tessera" and the logo at INPI, EUIPO (and WIPO designations), Nice classes 9 (software), 35, 41 (sports information), 42 (SaaS), by an IP professional; "Tessera" is a common word and similar marks are likely in class 9 and 42 |
| TM-FILING | blocked by clearance | French or EU filing in the owner's name |
| TM-DOMAIN | manual | production domain registered to the publisher, renewal and DNS access secured |

The legal notice already states that trademark availability is not verified.
