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
  cannot subscribe (`403 owner_exempt`), and no subscription can grant owner features.

| Module | Role |
|---|---|
| `server/billing/policy.ts` | Pure rule: status → access until when (`BILLING_POLICY_VERSION`) |
| `server/billing/stripeGateway.ts` | The only file importing the `stripe` SDK: customers, subscriptions list, Checkout, portal, price, signature check. Errors reduced to `unavailable` / `auth` / `rejected`; Stripe's messages are never copied |
| `server/billing/store.ts` | PostgreSQL copy (`postgresBillingStore`), admin views, in-memory store for tests |
| `server/billing/service.ts` | HTTP routes, webhook processing, synchronization, reconciliation |
| `server/billing/entitlements.ts` | `billingAwareUsageStore`: the entitlement engine's assignment read, extended with billing |
| `components/auth/account/BillingSection.tsx`, `billingView.ts` | `/compte`: plan, subscription status, Subscribe, Manage, cancellation and payment feedback. Displays the server's answer only |

The official SDK is `stripe` (MIT, no dependency), API version pinned by the installed SDK. Since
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
- On the account page, when a stored period has expired (once a minute per account).
- Every hour in the web process (first run two minutes after start): customers whose stored
  non-terminal subscription has passed its period end.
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
| `server/billing/policy.test.ts` | the eight statuses, graces, scheduled cancellation, unknown status or price, combination with manual assignments |
| `server/billing/service.test.ts` | lifecycle with the real SDK against a fake Stripe: first subscription, payment, incomplete, renewal, failed payment, recovery, cancellation, immediate cancel, expiry without webhook, pause, trial, duplicate / out-of-order / replayed / missing / forged / live events, Stripe and database outages, idempotent retries, portal ownership, redirects |
| `server/billing/gate.test.ts` | the real HTTP gate: billing off, webhook without session or origin, CSRF, body limits, request tampering, pending accounts, Pro never opening owner-only paths, no secret in any answer or log |
| `server/billing/store.integration.test.ts` | PostgreSQL: privileges, constraints and isolation, concurrent event claims, transactional rollback, last-read-wins across pools, reconciliation queries, deletion guard, admin commands |
| `components/auth/account/billingView.test.ts` | the account page's reading and wording of every state, price format, redirect checks |
| `server/config.test.ts` | the switch: default off, live refused, incomplete settings, never blocking startup |
