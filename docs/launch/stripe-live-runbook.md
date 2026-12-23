# Stripe — audit and future live switch runbook (phase 5E)

> **MANUAL GATE.** Nothing in this document may be executed without the owner's explicit GO recorded in
> `docs/launch/launch-gates.json` (`launchApproval`). No live object, live key, live webhook or live price exists or
> was created. Billing runs in test mode only and is off by default (`TESSERA_BILLING=off`).

## Audit

Read-only audit of `server/billing/` on 2026-12-04 (no Stripe call was made from this session).

| Area | State | Reference |
|---|---|---|
| Modes | `TESSERA_BILLING` = `off` (default) or `test`; `live` refused at start-up | `server/config.ts` |
| Keys | `sk_live_` and `rk_live_` refused; test key, `whsec_` secret, `price_` id, optional `bpc_` portal configuration | `server/config.ts` |
| Live objects | `livemode` is fixed to `false`; a live customer, session, event, subscription or price is rejected | `server/billing/service.ts` |
| Admin | `billing-check stripe` fails on a live key | `server/account/adminCli.ts` |
| API version | set in the code (`STRIPE_API_VERSION` = `2026-11-18.endive`), whatever the installed SDK; not yet exercised against Stripe's test servers | `server/billing/stripeGateway.ts` |
| Checkout | price only from `TESSERA_BILLING_PRICE_PRO` (request body ignored), `mode=subscription`, `locale=fr`, idempotent customer per account, return URLs on the public origin, duplicate subscription refused (409), owner refused, test-account allowlist, 6 per 10 min | `server/billing/service.ts` |
| Portal | customer from the database only, return to `/compte`, configuration from the dashboard | same |
| Webhooks | signature checked (300 s tolerance) before any session logic; idempotence table (ids only, no payload); event content never trusted: the subscription is re-read from Stripe under an advisory lock; 503 with `Retry-After` on failure | `server/billing/service.ts` |
| Status policy | `BILLING_POLICY_VERSION = 1`: active and trialing open Pro; `past_due` keeps Pro for 3 days from the period start; 24 h synchronisation grace after the period end; unpaid, incomplete, canceled, paused close it | `server/billing/policy.ts` |
| Refunds and disputes | **not handled**: `charge.refunded` and `charge.dispute.*` are not subscribed | gap |
| Tax | **no** `automatic_tax`, no tax id collection, no billing address collection | gap |
| Tests | policy, lifecycle, forged/replayed/duplicated/out-of-order/concurrent webhooks, outages, full HTTP flow, no secret in logs — all against a **fake** Stripe server | `server/billing/*.test.ts` |
| Real Stripe | never exercised against Stripe's test servers | gate STRIPE-TEST-E2E |

## Price

The catalogue holds no amount: Pro's price is whatever the configured Stripe price says. The figure "49 € per month"
appears only in test fixtures and in the test-dashboard guidance of `docs/billing.md`; **it is not a decided or
verified price** (gate PRICE-PRO-AMOUNT). No price is published on `/pricing` (gate PRICE-PUBLICATION).

## Tax and invoicing

To be decided by the owner with an accountant before any live payment (gates TAX-*):

1. VAT regime of the publisher (VAT exemption threshold or liable).
2. Consumers in other EU countries: VAT of the customer's country, OSS registration.
3. EU businesses: VAT number collection, VIES check, reverse-charge mention.
4. Invoice mentions and numbering; French e-invoicing timeline for B2B.
5. Then configure Stripe Tax (or equivalent), `automatic_tax`, tax id and address collection in Checkout, and the
   invoice settings — in a separate reviewed PR.

## Test mode end to end

Before any live work, run once on a **staging** instance (never production) with test keys (gate STRIPE-TEST-E2E):

1. Config Vars on staging: `TESSERA_BILLING=test`, test `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` of a test
   endpoint `<staging>/api/billing/webhook`, `TESSERA_BILLING_PRICE_PRO` (test price), `TESSERA_BILLING_TEST_ACCOUNTS`
   (uuid of a dedicated test account).
2. `heroku run node dist-server/admin.js billing-check stripe` → ok.
3. Sign in with the test account, subscribe with card `4242 4242 4242 4242` → Pro within seconds (webhook) or after
   `billing-sync`.
4. Portal: cancel at period end → still Pro; Stripe test clock to the end → Free.
5. Card `4000 0000 0000 0341` (attach succeeds, charge fails) on renewal → `past_due`, Pro kept 3 days, then Free.
6. Replay a webhook from the dashboard → `duplicate`, no change.
7. `billing-reconcile all` → no difference.
8. Record results (dates, event ids) outside the repository.

## Gaps

| Gap | Gate | Resolution |
|---|---|---|
| Live code path absent (by design) | STRIPE-LIVE-CODE-PATH | separate PR: allow `TESSERA_BILLING=live`, live keys and `livemode=true` objects behind an explicit flag, with the whole suite duplicated for live |
| API version set in the code but not yet confirmed against the Stripe account | STRIPE-API-VERSION | confirm it during STRIPE-TEST-E2E, then the owner closes the gate |
| Refunds and disputes | STRIPE-REFUNDS-DISPUTES | policy decision; then subscribe `charge.refunded`, `charge.dispute.created/closed` and define their effect on access |
| Tax | TAX-* | above |
| Portal configuration | STRIPE-PORTAL-CONFIG | cancel at period end, no plan switch, invoice history, set in the live dashboard |
| Webhook failure alerting | OPS-ERROR-MONITORING-PROD | alert on repeated 503 or signature failures |
| Accounting exports | TAX-INVOICING | Stripe reports |

## Live switch runbook (MANUAL GATE — after GO only)

Preconditions, all recorded as `PASS` with approvals in the registry: LEGAL-SALES, LEGAL-REVIEW, PRICE-PRO-AMOUNT,
PRICE-HT-TTC, TAX-VAT-REGIME, TAX-STRIPE-TAX, STRIPE-TEST-E2E, STRIPE-ACCOUNT-ACTIVATION, STRIPE-REFUNDS-DISPUTES,
STRIPE-API-VERSION, STRIPE-LIVE-CODE-PATH (merged and deployed, still off), and `launchApproval`.

1. **Freeze**: announce a window; no other deploy.
2. **Stripe dashboard, live mode** (owner):
   1. account activated, statement descriptor, support e-mail and URL set;
   2. product "Tessera Pro" and one recurring price in EUR with the decided amount and tax behaviour (inclusive for
      consumers); note the `price_` id;
   3. Stripe Tax registrations and settings as decided;
   4. customer portal: cancel at period end, no plan switching, invoices visible; note the `bpc_` id;
   5. webhook endpoint `<prod>/api/billing/webhook` with exactly the events listed in `HANDLED_EVENTS` (`server/billing/service.ts`)
      plus the refund and dispute events once handled; note the `whsec_` secret;
   6. restricted key with only the permissions the gateway uses (customers, checkout sessions, billing portal
      sessions, subscriptions read, prices read).
3. **Heroku Config Vars** (owner): `STRIPE_SECRET_KEY` (live restricted key), `STRIPE_WEBHOOK_SECRET`,
   `TESSERA_BILLING_PRICE_PRO`, `STRIPE_PORTAL_CONFIGURATION`, then `TESSERA_BILLING=live`. Never in the repository or
   a log.
4. **Verify**: `heroku run node dist-server/admin.js billing-check stripe` → ok in live mode; `/readyz` 200.
5. **First real payment** by the owner with a personal card on a non-owner test account; check access, invoice,
   tax lines, portal; refund it from the dashboard and check the refund policy behaviour.
6. **Open**: publish the price on `/pricing` (separate PR, PRICE-PUBLICATION) and the validated terms.
7. **Watch** the first 48 h: webhook deliveries (dashboard), `billing-reconcile stale` hourly, error monitoring.

### Rollback

Set `TESSERA_BILLING=off` (Checkout and portal answer 404; existing Pro access stays from the database until the
next reconcile), disable the live webhook endpoint in the dashboard, then investigate. Subscriptions keep running in
Stripe: cancel or refund from the dashboard if needed and tell the customers.
