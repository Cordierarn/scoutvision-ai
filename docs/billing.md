# Billing (Stripe, test mode)

Phase 4B of the SaaS transformation: a customer can subscribe to the Pro plan through Stripe, and
the subscription state decides the plan on the server. **This version only knows Stripe's test
mode**: no live key is accepted, no real payment can be taken, and billing is **off** until an
operator turns it on.

Nothing here opens the product: registration stays closed, the authentication mode and plan
enforcement are unchanged, and the betting, forecast and laboratory features remain owner-only
whatever an account pays.

## Architecture

```
verified Tessera session (Supabase account)
  → POST /api/billing/checkout   server picks customer, price and return URLs → hosted Stripe Checkout
  → Stripe subscription
  → POST /api/billing/webhook    signature verified on the raw body → event id recorded once
  → full re-read of the customer's subscriptions from Stripe (never the event payload)
  → tessera.billing_subscriptions (one transaction, older reads never overwrite newer ones)
  → server/billing/policy.ts     status → plan and end of access
  → existing entitlement engine (catalog, data scope, AI quotas) → session gate
```

- **Stripe is the source of truth for billing; the database keeps the last state read.** An event
  carries no state for Tessera: it only says "read this customer again". Duplicates, replays and
  out-of-order delivery therefore cannot change the outcome, and a missed event is caught up by the
  next read (return from Checkout, account page, periodic reconciliation, admin tool).
- **The server remains the enforcement boundary.** Stripe never talks to the browser on Tessera's
  behalf; rights are derived from the synchronized rows when a request is authorized.
- **No dual write.** `tessera.plan_assignments` stays the administration tool's table. The effective
  assignment is the best of a valid manual assignment and the billing-derived one
  (`combineAssignments`): a manual Pro is never removed by a cancellation, an expired manual row never
  hides a subscription.
- **The owner never needs a subscription.** The owner override is resolved before any billing read,
  cannot subscribe (`403 owner_exempt`), and no subscription can grant owner features. An account that
  subscribed before being made owner still sees that subscription on `/compte` and can cancel it in the
  portal.

| Module | Role |
|---|---|
| `server/billing/policy.ts` | Pure rule: status → access until when (`BILLING_POLICY_VERSION`) |
| `server/billing/stripeGateway.ts` | The only file importing the `stripe` SDK: customers, subscriptions list, Checkout, portal, price, signature check. Errors reduced to `unavailable` / `auth` / `rejected`; Stripe's messages are never copied |
| `server/billing/store.ts` | PostgreSQL copy (`postgresBillingStore`), admin views, in-memory store for tests |
| `server/billing/service.ts` | HTTP routes, webhook processing, synchronization, reconciliation |
| `server/billing/entitlements.ts` | `billingAwareUsageStore`: the entitlement engine's assignment read, extended with billing |
| `components/auth/account/BillingSection.tsx`, `billingView.ts` | `/compte`: plan, subscription status, Subscribe, Manage, cancellation and payment feedback. Displays the server's answer only. `BillingSection` reads the state and follows the payment return; `BillingView` renders a given state; `billingState` gives the status badge its sign (the label is the server's `statusLabel`, plus "résiliation programmée" when the server reports a scheduled cancellation of an open subscription). The badge never opens or closes a right |

The official SDK is `stripe` (MIT, no dependency). The API version is set in the code (`STRIPE_API_VERSION`,
`2026-11-18.endive`): an SDK update never changes it, and changing it takes a dedicated PR. Since
API `2025-03-31`, the current period lives on subscription items; the gateway reads it from the item
of the known price.

## Switch and variables

All server-side Config Vars, never `VITE_`-prefixed, never logged (errors name the variable only).

| Variable | Secret | Purpose |
|---|---|---|
| `TESSERA_BILLING` | no | `off` (default) or `test`. `live` is refused: no live mode exists in this version |
| `STRIPE_SECRET_KEY` | **yes** | test key `sk_test_…` or restricted test key `rk_test_…`; a `sk_live_` / `rk_live_` key is refused |
| `STRIPE_WEBHOOK_SECRET` | **yes** | `whsec_…` signing secret of the test-mode webhook endpoint |
| `TESSERA_BILLING_PRICE_PRO` | no | `price_…` id of the Pro price (test mode). The browser never chooses a price |
| `TESSERA_BILLING_TEST_ACCOUNTS` | no | comma-separated account uuids allowed to subscribe. **Empty = nobody can subscribe** (status is still shown) |
| `STRIPE_PORTAL_CONFIGURATION` | no | optional `bpc_…` portal configuration; default: the test-mode default configuration |

`test` also requires `TESSERA_AUTH_MODE=supabase`, `TESSERA_ENTITLEMENTS=enforce`, the database and
`TESSERA_PUBLIC_ORIGIN` (return URLs are built from it, never from a request). A missing or invalid
setting **never stops the application**: billing stays disabled and the startup log says why
(`Facturation désactivée : …`). The startup log always states the billing mode (`Facturation : …`).

With billing off: no Stripe call, `/api/billing/*` answers `404` except `GET /api/billing/status`,
which answers `{ "enabled": false }` (the account page reads it), and plans keep coming from the
administration tool only.

## Routes

| Route | Access | Behaviour |
|---|---|---|
| `GET /api/billing/status` | session | plan offer and price (read from Stripe, cached one hour), subscription status, cancellation date, `canCheckout`, `canManage`. A stale state is re-read from Stripe at most once a minute per account. No Stripe id in the answer |
| `POST /api/billing/checkout` | session, same origin, allowed account | fresh read from Stripe first; `409 already_subscribed` if any non-terminal subscription exists, `409 already_entitled` if the plan is already Pro by assignment; reuses an open Checkout Session; otherwise creates one (idempotency key per account, price and minute). Returns a `https://checkout.stripe.com` URL only |
| `POST /api/billing/portal` | session, same origin | portal session for the customer **stored for the session's account**; returns a `https://billing.stripe.com` URL only. Reachable by pending or suspended accounts so they can cancel |
| `POST /api/billing/sync` | session, same origin | re-reads the account's subscriptions from Stripe (used on return from Checkout) |
| `POST /api/billing/webhook` | **no session, no origin check** | Stripe-Signature verified on the raw body (≤ 512 KiB, tolerance 5 minutes against the server clock). `400` invalid or missing signature, live-mode event; `200` received, duplicate or ignored; `503` + `Retry-After` when Stripe or the database fails, so Stripe retries |

Request bodies are ignored (and refused above 1 KiB) on the session routes: no price, plan,
customer id or account id is ever read from the browser. Rate limits per account: 6 checkouts, 12
portal sessions, 12 syncs per 10 minutes. The return URLs are `/compte?paiement=succes|annule`; the
flag only makes the page ask the server again, it is never taken as proof of payment.

## Subscription status policy (`BILLING_POLICY_VERSION = 1`)

| Stripe status | Pro access |
|---|---|
| `active`, `trialing` | until the end of the current period, plus a **24 h sync-lag grace** if the renewal event is late. When a cancellation is scheduled (`cancel_at_period_end` or `cancel_at`): until that date, **no grace** |
| `past_due` | **3 days** after the start of the unpaid period (Stripe's retry window), never beyond the period end, then Free |
| `unpaid`, `canceled`, `incomplete`, `incomplete_expired`, `paused` | none |
| any other or unknown status | none |

Also no access when the subscription has ended (`ended_at`), has no known period, or its price is not
`TESSERA_BILLING_PRICE_PRO` (an unknown price is stored with `plan = null`). Every billing-derived
assignment has an end date, so a lost webhook can never leave an account Pro forever: access closes
by itself and the stale row is re-read by reconciliation. `checkout.session.completed` alone grants
nothing: only a subscription read from Stripe in an access-granting status does.

Changing a rule bumps `BILLING_POLICY_VERSION` and updates this page; since billing can grant a plan,
the catalog moved to `ENTITLEMENTS_VERSION = 3` (the plans' contents did not change).

## Webhooks

Configured events (each one triggers a re-read; others are acknowledged and ignored):
`checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`checkout.session.async_payment_failed`, `customer.subscription.created`, `.updated`, `.deleted`,
`.paused`, `.resumed`, `.pending_update_applied`, `.pending_update_expired`, `.trial_will_end`,
`invoice.paid`, `invoice.payment_succeeded`, `invoice.payment_failed`,
`invoice.payment_action_required`, `invoice.marked_uncollectible`, `invoice.voided`, `customer.deleted`.

Processing:

1. Signature and timestamp checked locally (`stripe.webhooks.constructEvent`, 300 s tolerance):
   replayed or forged requests are refused before anything is written.
2. Live-mode events are refused (`400`).
3. The event id is recorded in `tessera.stripe_webhook_events` (metadata only: id, type, mode,
   customer, status, attempts, error code; never the payload). Already processed or ignored → `200
   duplicate`; received or failed earlier → retried.
4. An event whose customer is not linked in `tessera.billing_customers` is ignored. A customer is
   **never** linked from Stripe metadata or an e-mail address: only the server links a customer it
   created for a verified session.
5. The customer's subscriptions are listed from Stripe (`status=all`), then written in one transaction
   under a per-customer advisory lock: rows read earlier never overwrite rows read later
   (`synced_at`), a subscription missing from the full read is closed, subscriptions of another mode
   or customer are dropped, and the event is marked processed in the same transaction.
6. The account's rights cache is invalidated: the new plan applies on the next request.

The Stripe read happens inside the webhook request (one list call, 10 s timeout, two SDK retries with
idempotency keys). Stripe retries a non-2xx answer; in test mode, retries are fewer than in live mode,
so the periodic reconciliation also matters there.

## Reconciliation

- On return from Checkout (`/compte?paiement=succes`): the page calls `sync` up to five times.
- On the account page, when a stored state is stale (once a minute per account).
- Every hour in the web process (first run two minutes after start): customers with a stale
  subscription.

A subscription is **stale** (`isStale`) when it is not terminal and either its period has ended, or it
is waiting for the customer (`past_due`, `incomplete`, `unpaid`, `paused`) and was last read more than
an hour ago. The second case catches a recovery whose event was lost (card updated in the portal,
3-D Secure completed, invoice paid, subscription resumed): without it the customer would stay Free
until the period end. Re-reading never grants anything by itself; only the state read can.
- On demand: `node dist-server/admin.js billing-reconcile <stale|all>`.

## Security

- **Authentication and ownership**: the billing subject is built by the gate from the verified
  Supabase session (user id, owner flag, e-mail, access). Checkout and portal always use the Stripe
  customer stored for that user id; a portal for another customer cannot be requested.
- **Isolation in the database**: one Stripe customer per account and mode, one account per Stripe
  customer (unique), and `billing_subscriptions (user_id, stripe_customer_id)` references
  `billing_customers` so a subscription cannot be attached to another account.
- **CSRF**: session routes inherit the gate's same-origin check for writes (`Origin` / `Referer` /
  `Sec-Fetch-Site`); cookies stay `HttpOnly`, `SameSite=Lax`. The webhook is authenticated by its
  signature only.
- **Redirects**: the server and the page both accept only `https://checkout.stripe.com` and
  `https://billing.stripe.com` URLs.
- **Secrets**: the secret key and webhook secret live in Config Vars; the build refuses `VITE_`
  variables matching `STRIPE`, `BILLING` or `WEBHOOK`; the client bundle contains no Stripe code.
  Logs carry error kinds and codes, never Stripe messages, keys, e-mails or ids of customers.
- **No payment data**: no card, payment method, invoice or e-mail column. Card entry happens on
  Stripe's hosted pages only.
- **Test mode only**: live keys refused at startup, live objects and events refused at runtime, the
  admin `billing-check` command fails if the key reaches live mode.
- **Failures**: Stripe or database unavailable → `503`, nothing granted by default; a customer's rights
  stay bounded by the policy dates of the last state read.

## Database

Migration `0005_facturation.sql` (additive, RLS on, no policy, server-only access). See
[database](database.md#schema).

| Table | Content |
|---|---|
| `tessera.billing_customers` | `(user_id, livemode)` PK → `tessera.profiles` **on delete restrict**; `stripe_customer_id` unique |
| `tessera.billing_subscriptions` | `stripe_subscription_id` PK; user, customer, mode, status, plan, price, period start/end, `cancel_at_period_end`, `cancel_at`, `canceled_at`, `ended_at`, `trial_end`, `source = 'stripe'`, `stripe_created_at`, `synced_at`, timestamps |
| `tessera.stripe_webhook_events` | event id PK, type, mode, Stripe timestamp, status `received` / `processed` / `ignored` / `failed`, attempts, customer, error code |

Deleting an account that is still linked to a Stripe customer is refused by the database: cancel the
subscription in Stripe first, then `billing-unlink`, then delete.

## Administration

```bash
node dist-server/admin.js billing <uuid>                 # Stripe customer and synchronized subscriptions (read-only)
node dist-server/admin.js billing-sync <uuid>            # re-read the account from Stripe
node dist-server/admin.js billing-reconcile <stale|all>  # re-read expired states, or every customer
node dist-server/admin.js billing-check stripe           # key in test mode, Pro price active, monthly, test mode (changes nothing)
node dist-server/admin.js billing-unlink <uuid>          # only when every subscription is terminal
```

The commands that call Stripe need `TESSERA_BILLING=test` and a complete configuration.

## Test-mode activation checklist

Not done by this phase: activation is a separate, explicit decision.

1. Stripe Dashboard in **test mode** (sandbox): product "Tessera Pro", recurring price **€49.00 per
   month, EUR**, tax behaviour as decided by the business owner. Note the `price_…` id.
2. Customer portal (test mode): allow updating payment methods, viewing invoices, cancelling (at period
   end); no plan switching (one plan). Save; optionally note the `bpc_…` id.
3. Webhook endpoint (test mode): `https://<public origin>/api/billing/webhook`, events listed in
   [Webhooks](#webhooks). Note the `whsec_…` signing secret.
4. A restricted test key (`rk_test_…`) with write access to Customers, Checkout Sessions, Customer
   portal and read access to Subscriptions, Prices and Balance; or the standard `sk_test_…` key.
5. Config Vars: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `TESSERA_BILLING_PRICE_PRO`,
   `TESSERA_BILLING_TEST_ACCOUNTS` (one test customer account, never the owner), then
   `TESSERA_BILLING=test`.
6. `heroku run node dist-server/admin.js billing-check stripe`: every line `OK`.
7. With the test account on `/compte`: subscribe with card `4242 4242 4242 4242` → Pro after the
   webhook; Manage → cancel at period end → status shows the end date; with test clocks, advance past
   the period end → Free. Failed payment: card `4000 0000 0000 0341` attached then a renewal on a test
   clock → `past_due` → Free after 3 days. Declined at Checkout: `4000 0000 0000 0002`. 3-D Secure:
   `4000 0025 0000 3155`. Check `billing <uuid>` after each step.
8. Rollback at any time: `TESSERA_BILLING=off`. Synchronized rows stay; access derived from them stops
   immediately (billing rows are not read when billing is off).

## Commercial readiness (not live)

Live billing is **not ready** and is not enabled by any setting of this version (`live` is refused).
The items below need business, accounting or legal decisions; nothing was configured. Facts were
collected on 2026-12-03 from search results limited to official domains (the pages themselves could
not be opened from the development environment): re-read each source before deciding.
**UNVERIFIED** marks points without an official confirmation.

| Topic | What the sources say | Decision needed |
|---|---|---|
| VAT rate | French standard rate 20 % (CGI art. 278, [BOFiP](https://bofip.impots.gouv.fr/bofip/1376-PGP.html/identifiant=BOI-TVA-LIQ-20-20140919)); the CGI is being recodified from 2027-01-01 (ordonnance 2025-1247, article mapping UNVERIFIED) | Article references used on invoices from 2027 |
| B2B in the EU | Reverse charge, invoice mention « Autoliquidation » (CGI ann. II art. 242 nonies A); VIES confirms a number on the day of the check only ([EC](https://taxation-customs.ec.europa.eu/vies-vat-information-exchange-system_en)). Stripe applies reverse charge on a well-formed tax ID whatever the government check returns ([Stripe](https://docs.stripe.com/tax/invoicing/tax-ids)) | VAT-number validation and evidence policy |
| B2C in the EU | €10,000 yearly EU-wide threshold for cross-border B2C electronic services; above it, VAT of the customer's state, declarable through the OSS ([impots.gouv](https://www.impots.gouv.fr/professionnel/suis-je-concerne-0), [EC OSS](https://vat-one-stop-shop.ec.europa.eu/one-stop-shop_en)) | Sell to consumers or B2B only; OSS registration |
| Price display | Prices shown to consumers in euros, all taxes included ([economie.gouv](https://www.economie.gouv.fr/entreprises/gerer-son-entreprise-au-quotidien/gerer-un-commerce/professionnels-quelles-sont-vos-obligations-en-matiere-daffichage-des-prix)). Stripe prices are tax-exclusive unless `tax_behavior=inclusive` ([Stripe](https://docs.stripe.com/tax/calculating)) | Is €49 HT (B2B) or TTC (B2C)? The test price has no tax behaviour decided |
| Stripe Tax | Checkout needs `automatic_tax[enabled]`, optional `tax_id_collection`, `customer_update[address]=auto`; tax is only collected where a registration is declared ([Stripe](https://docs.stripe.com/tax/checkout/automatic-tax-default), [registering](https://docs.stripe.com/tax/registering.md)). Pricing: 0.5 % per transaction where registered, or a monthly plan ([Stripe](https://stripe.com/tax/pricing); EUR amounts UNVERIFIED) | Approve the cost, or handle VAT manually. **Code change required** (Checkout parameters) once decided: not done |
| Invoices | Mandatory mentions include seller and customer identity, VAT numbers, continuous numbering, « Autoliquidation » where relevant ([Légifrance](https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000050811276)); new mentions with the e-invoicing reform: customer SIREN, operation category, option for VAT on debits ([impots.gouv FAQ](https://www.impots.gouv.fr/sites/default/files/media/1_metier/2_professionnel/EV/2_gestion/290_facturation_electronique/faq---fe_je-decouvre-la-facturation-electronique.pdf)). Stripe numbers invoices sequentially per account ([Stripe](https://docs.stripe.com/invoicing/customize)); whether its invoices carry every French mention is UNVERIFIED | Accountant review of a Stripe test invoice |
| E-invoicing reform | Reception of e-invoices mandatory for all businesses since 2026-09-01; issuance and e-reporting from 2026-09-01 (large, mid-size) or 2027-09-01 (SMEs, micro) ([impots.gouv guide](https://www.impots.gouv.fr/sites/default/files/media/1_metier/2_professionnel/EV/2_gestion/290_facturation_electronique/guide_pratique_facturation_electronique.pdf)). Whether Stripe can issue through an approved platform is UNVERIFIED | Company size category, approved platform (plateforme agréée) |
| Withdrawal (B2C) | 14 days (Code de la consommation L221-18); exception for a service fully performed or digital content only with prior express consent and acknowledged waiver (L221-28, L221-13); online withdrawal function required since 2026-06-19 (Directive (EU) 2023/2673, [EUR-Lex](https://eur-lex.europa.eu/legal-content/FR/TXT/HTML/?uri=OJ:L_202302673)) | Withdrawal handling in the CGV and the Checkout flow |
| Termination (B2C) | Free online termination function, labelled « résilier votre contrat » (L215-1-1, [Légifrance](https://www.legifrance.gouv.fr/codes/article_lc/LEGIARTI000046190107)). Whether the Stripe portal alone satisfies it is UNVERIFIED | Legal review of the cancel path |
| Mediator (B2C) | A consumer mediator is mandatory, shown on the site and in the CGV (L612-1, L616-1, [economie.gouv](https://www.economie.gouv.fr/mediation-conso/vous-etes-un-professionnel/vos-principales-obligations-0)) | Choose and contract a mediator |
| Refunds and disputes | Refunds from the Dashboard or API, partial allowed ([Stripe](https://docs.stripe.com/refunds)); dispute fee charged even when accepted ([Stripe](https://docs.stripe.com/disputes/how-disputes-work)); amount for France UNVERIFIED. A refund does not change Tessera access by itself: access follows the subscription state | Refund and dispute policy; whether a refund should also cancel |
| Stripe live activation | Business, representative and bank verification; public site with business name, offer, contact, refund, dispute and cancellation policies; statement descriptor 5 to 22 characters ([Stripe](https://docs.stripe.com/get-started/account/checklist), [site requirements](https://support.stripe.com/questions/business-website-for-account-activation-faq)) | Legal notices, CGV/CGU, descriptor, then a separate authorisation for live mode |

Not covered by this version and required before any live launch: tax collection in Checkout, billing
address and tax ID collection, legal pages, live-mode code path (deliberately absent), the dispute
webhook handling decision (`charge.dispute.*` is not a handled event: access follows the subscription
state only).

## Limits

- One paid plan (Pro). Scout and Club are not implemented; quantity, seats, coupons, taxes and
  invoices are Stripe-side configuration only.
- In-process serialization plus a database advisory lock; several web dynos remain correct
  (last-read-wins by `synced_at`), at the cost of duplicate Stripe reads.
- If Stripe is unreachable for more than the grace periods, paying customers fall back to Free until
  the next successful read: the conservative choice.
- Not validated against Stripe's servers by this phase (no test credentials in the development
  environment): the SDK and the protocol were exercised against a local fake Stripe server, with real
  signatures. The checklist above is the first real end-to-end run.

## Tests

| File | Covers |
|---|---|
| `server/billing/policy.test.ts` | the eight statuses, graces, scheduled cancellation, unknown status or price, combination with manual assignments, pending states re-read after an hour |
| `server/billing/service.test.ts` | lifecycle with the real SDK against a fake Stripe: first subscription, payment, incomplete, renewal, failed payment, recovery, cancellation, immediate cancel, expiry without webhook, pause, trial, duplicate / out-of-order / replayed / missing / forged / live events, Stripe and database outages, idempotent retries, portal ownership, redirects; reconciliation of a recovery whose event was lost, reactivation, resubscription after expiry, delayed webhook, concurrent subscription changes, forged event content, foreign subscriptions filtered, owner with an earlier subscription |
| `server/billing/gate.test.ts` | the real HTTP gate: billing off, webhook without session or origin, CSRF, body limits, request tampering, pending accounts, Pro never opening owner-only paths, no secret in any answer or log; AI quotas across a downgrade and a resubscription (counters kept), monthly limit, concurrent reservations, global daily cap, past-due grace expiry, suspended subscriber, billing switched off with synced rows |
| `server/billing/store.integration.test.ts` | PostgreSQL: privileges, constraints and isolation, concurrent event claims, transactional rollback, last-read-wins across pools, reconciliation queries (expired periods and pending statuses), deletion guard, admin commands |
| `components/auth/account/billingView.test.ts` | the account page's reading and wording of every state, price format, redirect checks, the status badge of each state |
| `components/auth/account/AccountPages.test.tsx` | the rendered subscription section: billing off, service unavailable, Free, active, scheduled cancellation, cancelled, late payment (open and closed), unpaid, incomplete, paused, payment return, test-mode notice, owner with a subscription |
| `server/config.test.ts` | the switch: default off, live refused, incomplete settings, never blocking startup |
