# Data-subject request and personal-data incident runbooks (phase 5E)

Operational procedures for the rights of GDPR articles 15 to 21 and for a personal-data breach (articles 33-34).
Tessera has no self-service export or deletion endpoint: each request is handled by the owner with the admin
CLI and the Supabase dashboard. Deadline: **one month** from receipt (extendable by two months for complex requests,
with notice to the person within the first month). These runbooks were written from the code; they have not been
rehearsed yet (gate OPS-DSR-DRILL).

Commands run in production through `heroku run`; `<uuid>` is the account id, never written in a ticket together
with the e-mail address. Keep each request's record (date received, identity check, actions, date answered) outside
the repository.

## Common steps

1. **Receive** at the published contact address (LEGAL-CONTACT). Log the date.
2. **Verify identity**: answer only to the e-mail address of the account, or ask the person to sign in and confirm
   from the account. Never accept an identity document by e-mail unless strictly needed.
3. **Find the account**: `node dist-server/admin.js show <e-mail>` gives the uuid, status, plan, owner flag and
   billing link. The e-mail address is shown in the operator's terminal only.

## Access and export (art. 15 and 20)

Collect, as JSON, for the uuid:

| Data | Where | How |
|---|---|---|
| E-mail, creation date, last sign-in, confirmation | Supabase `auth.users` | Supabase dashboard → Authentication → Users → the user (copy fields) |
| Display name, status | `tessera.profiles` | `admin.js show <uuid>` |
| Plan and assignment | `tessera.plan_assignments` | `admin.js show <uuid>` |
| AI usage counters | `tessera.usage_counters` | SQL editor: `select feature, period, used from tessera.usage_counters where user_id = '<uuid>' order by period` (read only) |
| Subscription | `tessera.billing_*`, Stripe | `admin.js billing <uuid>`; invoices from the Stripe dashboard |
| Watchlist, reports, preferences | the person's browser | explain that they never left the device; the application's own export (CSV/PDF where the plan allows) covers them |

Send the file to the account address, describe the purposes, recipients and retention (copy from the privacy
notice) and close the record.

## Rectification (art. 16)

- Display name: the person can change it in `/compte`; otherwise the owner edits it in the Supabase dashboard
  (user metadata) — the profile follows on the next request.
- E-mail address: through Supabase (change e-mail flow with confirmation), never by editing the row directly.

## Erasure (art. 17)

Order matters: billing rows reference the customer with `ON DELETE RESTRICT`.

1. If a subscription exists, cancel it in Stripe (or let the person cancel in the portal), then
   `node dist-server/admin.js billing-unlink <uuid>` (the command records no operator: note it in the request record).
2. Keep what the law requires: invoices stay in Stripe for the accounting retention period; note it in the answer.
3. Delete the user in Supabase dashboard → Authentication → Users → Delete user. The delete cascades to
   `profiles`, then `owners`, `plan_assignments` and `usage_counters`.
4. Check: `admin.js show <uuid>` must report the account as unknown.
5. If an error report or log line could contain the person's data, note that logs are redacted and expire with the
   Heroku and Sentry retention periods (OPS-BACKUPS records them). Backups expire on the Supabase schedule.
6. Tell the person that local browser data is removed by signing out and clearing site data.

## Restriction and objection (art. 18 and 21)

`node dist-server/admin.js suspend <uuid>` blocks access without deleting anything; `activate`
reverses it.

## Personal-data incident (art. 33-34)

| Step | Deadline | Action |
|---|---|---|
| Detect and contain | immediately | follow [observability.md](observability.md#incident-runbook); revoke exposed keys at the provider first; suspend affected accounts if needed |
| Assess | within 24 h | which data, how many people, which risk; keep a written incident record even when no notification is due |
| Notify the CNIL | **72 h** after awareness, unless the breach is unlikely to result in a risk | CNIL online notification service; complete later if facts are missing |
| Inform the people | without undue delay when the risk is high | plain-language message from the contact address; template in [observability.md](observability.md#communication-template) |
| Processors | as their DPA requires | Supabase, Heroku, Stripe, Sentry notify the controller; record their notices |
| Close | after remediation | incident record: timeline, data, decision on notification, fixes, follow-up |
