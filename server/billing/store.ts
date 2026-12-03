/**
 * Tessera - facturation : copie locale de l'état Stripe (Postgres), serveur uniquement
 *
 * - Un client Stripe par compte et par mode (essai, réel) ; le lien n'est écrit que par le serveur, pour un compte
 *   dont la session vient d'être vérifiée. Aucune recherche de client par e-mail.
 * - `applySync` remplace l'état des abonnements d'un client par celui qui vient d'être lu chez Stripe, dans une
 *   seule transaction : une lecture plus ancienne (`syncedAt` inférieur) n'écrase jamais une plus récente, un
 *   abonnement que Stripe ne renvoie plus est clos, et l'événement qui a déclenché la lecture est marqué traité
 *   dans la même transaction.
 * - `recordEvent` : un événement n'est traité qu'une fois (clé primaire). Un événement déjà reçu mais non abouti
 *   (échec, ou serveur arrêté en cours de route) est repris.
 * - Mémoire (`memoryBillingStore`) : même contrat, pour les tests du service ; jamais en production.
 */

import type { Sql } from '../db/client';
import { PENDING_RESYNC_MS, PENDING_STATUSES, isStale, isTerminal, type SubscriptionState } from './policy';

export interface BillingCustomer {
  userId: string;
  stripeCustomerId: string;
  livemode: boolean;
}

export interface StoredSubscription extends SubscriptionState {
  userId: string;
  stripeCustomerId: string;
  livemode: boolean;
  priceId: string | null;
  canceledAt: number | null;
  trialEnd: number | null;
  stripeCreatedAt: number;
  /** Début de la lecture chez Stripe qui a produit cet état */
  syncedAt: number;
}

export interface WebhookEventRecord {
  id: string;
  type: string;
  livemode: boolean;
  createdAt: number;
  stripeCustomerId: string | null;
}

/** new : jamais vu ; retry : déjà reçu sans aboutir ; done : déjà traité ou écarté */
export type EventClaim = 'new' | 'retry' | 'done';
export type EventOutcome = 'processed' | 'ignored' | 'failed';

export interface SyncInput {
  customer: BillingCustomer;
  subscriptions: StoredSubscription[];
  syncedAt: number;
  /** Événement à marquer traité dans la même transaction */
  eventId?: string;
}

export interface BillingStore {
  customerOf(userId: string, livemode: boolean): Promise<BillingCustomer | null>;
  customerByStripeId(stripeCustomerId: string): Promise<BillingCustomer | null>;
  /** Enregistre le lien compte ↔ client ; si le compte en a déjà un pour ce mode, c'est lui qui est renvoyé */
  saveCustomer(customer: BillingCustomer): Promise<BillingCustomer>;
  subscriptionsOf(userId: string, livemode: boolean): Promise<StoredSubscription[]>;
  applySync(input: SyncInput): Promise<void>;
  recordEvent(event: WebhookEventRecord): Promise<EventClaim>;
  finishEvent(eventId: string, outcome: EventOutcome, errorCode?: string): Promise<void>;
  /** Clients dont un abonnement est à relire (`isStale` : période échue, ou attente d'une action du client) */
  staleCustomers(now: number, livemode: boolean, limit: number): Promise<BillingCustomer[]>;
  /** Tous les clients d'un mode, par page (rapprochement complet) */
  customers(livemode: boolean, limit: number, afterUserId?: string): Promise<BillingCustomer[]>;
}

// ============================================
// POSTGRES
// ============================================

interface SubscriptionRow {
  stripe_subscription_id: string; user_id: string; stripe_customer_id: string; livemode: boolean; status: string; plan: string | null;
  stripe_price_id: string | null; current_period_start: Date | null; current_period_end: Date | null; cancel_at_period_end: boolean;
  cancel_at: Date | null; canceled_at: Date | null; ended_at: Date | null; trial_end: Date | null; stripe_created_at: Date; synced_at: Date;
}
interface CustomerRow { user_id: string; stripe_customer_id: string; livemode: boolean }

const ms = (d: Date | null) => (d ? d.getTime() : null);
const date = (t: number | null) => (t === null ? null : new Date(t));
const toCustomer = (r: CustomerRow): BillingCustomer => ({ userId: r.user_id, stripeCustomerId: r.stripe_customer_id, livemode: r.livemode });
const toSubscription = (r: SubscriptionRow): StoredSubscription => ({
  id: r.stripe_subscription_id, userId: r.user_id, stripeCustomerId: r.stripe_customer_id, livemode: r.livemode, status: r.status, plan: r.plan,
  priceId: r.stripe_price_id, currentPeriodStart: ms(r.current_period_start), currentPeriodEnd: ms(r.current_period_end),
  cancelAtPeriodEnd: r.cancel_at_period_end, cancelAt: ms(r.cancel_at), canceledAt: ms(r.canceled_at), endedAt: ms(r.ended_at), trialEnd: ms(r.trial_end),
  stripeCreatedAt: r.stripe_created_at.getTime(), syncedAt: r.synced_at.getTime(),
});

export function postgresBillingStore(sql: Sql): BillingStore {
  return {
    async customerOf(userId, livemode) {
      const rows = await sql<CustomerRow[]>`
        select user_id, stripe_customer_id, livemode from tessera.billing_customers where user_id = ${userId}::uuid and livemode = ${livemode}`;
      return rows[0] ? toCustomer(rows[0]) : null;
    },

    async customerByStripeId(stripeCustomerId) {
      const rows = await sql<CustomerRow[]>`
        select user_id, stripe_customer_id, livemode from tessera.billing_customers where stripe_customer_id = ${stripeCustomerId}`;
      return rows[0] ? toCustomer(rows[0]) : null;
    },

    async saveCustomer(customer) {
      await sql`
        insert into tessera.billing_customers (user_id, livemode, stripe_customer_id)
        values (${customer.userId}::uuid, ${customer.livemode}, ${customer.stripeCustomerId})
        on conflict (user_id, livemode) do nothing`;
      const rows = await sql<CustomerRow[]>`
        select user_id, stripe_customer_id, livemode from tessera.billing_customers where user_id = ${customer.userId}::uuid and livemode = ${customer.livemode}`;
      return toCustomer(rows[0]);
    },

    async subscriptionsOf(userId, livemode) {
      const rows = await sql<SubscriptionRow[]>`
        select stripe_subscription_id, user_id, stripe_customer_id, livemode, status, plan, stripe_price_id, current_period_start, current_period_end,
               cancel_at_period_end, cancel_at, canceled_at, ended_at, trial_end, stripe_created_at, synced_at
          from tessera.billing_subscriptions where user_id = ${userId}::uuid and livemode = ${livemode}
         order by stripe_created_at desc`;
      return rows.map(toSubscription);
    },

    async applySync({ customer, subscriptions, syncedAt, eventId }) {
      const at = new Date(syncedAt);
      await sql.begin(async tx => {
        // Un seul écrivain à la fois par client (plusieurs événements, plusieurs instances du serveur)
        await tx`select pg_advisory_xact_lock(hashtextextended(${`tessera:billing:${customer.stripeCustomerId}`}, 0))`;
        for (const s of subscriptions) {
          await tx`
            insert into tessera.billing_subscriptions as b (stripe_subscription_id, user_id, stripe_customer_id, livemode, status, plan, stripe_price_id,
              current_period_start, current_period_end, cancel_at_period_end, cancel_at, canceled_at, ended_at, trial_end, stripe_created_at, synced_at)
            values (${s.id}, ${customer.userId}::uuid, ${customer.stripeCustomerId}, ${customer.livemode}, ${s.status}, ${s.plan}, ${s.priceId},
              ${date(s.currentPeriodStart)}, ${date(s.currentPeriodEnd)}, ${s.cancelAtPeriodEnd}, ${date(s.cancelAt)}, ${date(s.canceledAt)},
              ${date(s.endedAt)}, ${date(s.trialEnd)}, ${new Date(s.stripeCreatedAt)}, ${at})
            on conflict (stripe_subscription_id) do update set status = excluded.status, plan = excluded.plan, stripe_price_id = excluded.stripe_price_id,
              current_period_start = excluded.current_period_start, current_period_end = excluded.current_period_end,
              cancel_at_period_end = excluded.cancel_at_period_end, cancel_at = excluded.cancel_at, canceled_at = excluded.canceled_at,
              ended_at = excluded.ended_at, trial_end = excluded.trial_end, synced_at = excluded.synced_at, updated_at = now()
            where b.synced_at <= excluded.synced_at and b.user_id = excluded.user_id and b.stripe_customer_id = excluded.stripe_customer_id`;
        }
        // Abonnement connu ici mais absent de la lecture complète : il n'existe plus chez Stripe, donc plus aucun droit
        const seen = subscriptions.map(s => s.id);
        await tx`
          update tessera.billing_subscriptions set status = 'canceled', ended_at = coalesce(ended_at, ${at}), synced_at = ${at}, updated_at = now()
           where stripe_customer_id = ${customer.stripeCustomerId} and synced_at < ${at} and status not in ('canceled', 'incomplete_expired')
             ${seen.length > 0 ? tx`and stripe_subscription_id not in ${tx(seen)}` : tx``}`;
        if (eventId) await tx`update tessera.stripe_webhook_events set status = 'processed', processed_at = now(), error_code = null where event_id = ${eventId}`;
      });
    },

    async recordEvent(event) {
      const inserted = await sql`
        insert into tessera.stripe_webhook_events (event_id, type, livemode, stripe_created_at, stripe_customer_id)
        values (${event.id}, ${event.type.slice(0, 120)}, ${event.livemode}, ${new Date(event.createdAt)}, ${event.stripeCustomerId})
        on conflict (event_id) do nothing returning event_id`;
      if (inserted.length > 0) return 'new';
      const retried = await sql`
        update tessera.stripe_webhook_events set attempts = attempts + 1, status = 'received'
         where event_id = ${event.id} and status in ('received', 'failed') returning event_id`;
      return retried.length > 0 ? 'retry' : 'done';
    },

    async finishEvent(eventId, outcome, errorCode) {
      await sql`
        update tessera.stripe_webhook_events
           set status = ${outcome}, error_code = ${errorCode?.slice(0, 60) ?? null}, processed_at = ${outcome === 'failed' ? null : new Date()}
         where event_id = ${eventId}`;
    },

    async staleCustomers(now, livemode, limit) {
      const rows = await sql<CustomerRow[]>`
        select distinct c.user_id, c.stripe_customer_id, c.livemode
          from tessera.billing_subscriptions s join tessera.billing_customers c on c.stripe_customer_id = s.stripe_customer_id
         where s.livemode = ${livemode} and s.status not in ('canceled', 'incomplete_expired') and s.ended_at is null
           and ((s.current_period_end is not null and s.current_period_end <= ${new Date(now)})
             or (s.status in ${sql([...PENDING_STATUSES])} and s.synced_at <= ${new Date(now - PENDING_RESYNC_MS)}))
         order by c.user_id
         limit ${limit}`;
      return rows.map(toCustomer);
    },

    async customers(livemode, limit, afterUserId) {
      const rows = await sql<CustomerRow[]>`
        select user_id, stripe_customer_id, livemode from tessera.billing_customers
         where livemode = ${livemode} ${afterUserId ? sql`and user_id > ${afterUserId}::uuid` : sql``}
         order by user_id limit ${limit}`;
      return rows.map(toCustomer);
    },
  };
}

// ============================================
// ADMINISTRATION
// ============================================

export interface AdminBillingView {
  customers: BillingCustomer[];
  subscriptions: StoredSubscription[];
}

/** État de facturation d'un compte, tous modes confondus (lecture seule) */
export async function adminBillingOf(sql: Sql, userId: string): Promise<AdminBillingView> {
  const customers = await sql<CustomerRow[]>`select user_id, stripe_customer_id, livemode from tessera.billing_customers where user_id = ${userId}::uuid order by livemode`;
  const subscriptions = await sql<SubscriptionRow[]>`
    select stripe_subscription_id, user_id, stripe_customer_id, livemode, status, plan, stripe_price_id, current_period_start, current_period_end,
           cancel_at_period_end, cancel_at, canceled_at, ended_at, trial_end, stripe_created_at, synced_at
      from tessera.billing_subscriptions where user_id = ${userId}::uuid order by stripe_created_at desc`;
  return { customers: customers.map(toCustomer), subscriptions: subscriptions.map(toSubscription) };
}

/**
 * Délie un compte de son client Stripe (avant la suppression du compte). Refusé tant qu'un abonnement n'est pas
 * terminé : il continuerait d'être prélevé sans que Tessera le sache. Renvoie le nombre de clients déliés.
 */
export async function adminUnlinkBilling(sql: Sql, userId: string): Promise<{ unlinked: number } | { blockedBy: string[] }> {
  return sql.begin(async tx => {
    const open = await tx<{ stripe_subscription_id: string }[]>`
      select stripe_subscription_id from tessera.billing_subscriptions
       where user_id = ${userId}::uuid and status not in ('canceled', 'incomplete_expired') and ended_at is null`;
    if (open.length > 0) return { blockedBy: open.map(o => o.stripe_subscription_id) };
    await tx`delete from tessera.billing_subscriptions where user_id = ${userId}::uuid`;
    const removed = await tx`delete from tessera.billing_customers where user_id = ${userId}::uuid returning user_id`;
    return { unlinked: removed.length };
  });
}

// ============================================
// MÉMOIRE (tests)
// ============================================

export function memoryBillingStore() {
  const customers: BillingCustomer[] = [];
  const subscriptions = new Map<string, StoredSubscription>();
  const events = new Map<string, WebhookEventRecord & { status: 'received' | EventOutcome; attempts: number; errorCode: string | null }>();
  const check = () => { if (store.fail) throw Object.assign(new Error('base indisponible'), { code: 'ECONNREFUSED' }); };
  const store: BillingStore & { customerRows: BillingCustomer[]; subscriptionRows: Map<string, StoredSubscription>; events: typeof events; fail: boolean } = {
    customerRows: customers, subscriptionRows: subscriptions, events, fail: false,
    async customerOf(userId, livemode) { check(); return customers.find(c => c.userId === userId && c.livemode === livemode) ?? null; },
    async customerByStripeId(id) { check(); return customers.find(c => c.stripeCustomerId === id) ?? null; },
    async saveCustomer(customer) {
      check();
      const existing = customers.find(c => c.userId === customer.userId && c.livemode === customer.livemode);
      if (existing) return existing;
      if (customers.some(c => c.stripeCustomerId === customer.stripeCustomerId)) throw Object.assign(new Error('client déjà lié'), { code: '23505' });
      customers.push({ ...customer });
      return customer;
    },
    async subscriptionsOf(userId, livemode) {
      check();
      return [...subscriptions.values()].filter(s => s.userId === userId && s.livemode === livemode).sort((a, b) => b.stripeCreatedAt - a.stripeCreatedAt);
    },
    async applySync({ customer, subscriptions: fresh, syncedAt, eventId }) {
      check();
      for (const s of fresh) {
        const current = subscriptions.get(s.id);
        if (current && (current.syncedAt > syncedAt || current.userId !== customer.userId || current.stripeCustomerId !== customer.stripeCustomerId)) continue;
        subscriptions.set(s.id, { ...s, userId: customer.userId, stripeCustomerId: customer.stripeCustomerId, livemode: customer.livemode, syncedAt });
      }
      const seen = new Set(fresh.map(s => s.id));
      for (const s of subscriptions.values()) {
        if (s.stripeCustomerId !== customer.stripeCustomerId || seen.has(s.id) || s.syncedAt >= syncedAt || isTerminal(s.status)) continue;
        subscriptions.set(s.id, { ...s, status: 'canceled', endedAt: s.endedAt ?? syncedAt, syncedAt });
      }
      const event = eventId ? events.get(eventId) : undefined;
      if (event) { event.status = 'processed'; event.errorCode = null; }
    },
    async recordEvent(event) {
      check();
      const known = events.get(event.id);
      if (!known) { events.set(event.id, { ...event, status: 'received', attempts: 1, errorCode: null }); return 'new'; }
      if (known.status === 'processed' || known.status === 'ignored') return 'done';
      known.attempts += 1; known.status = 'received';
      return 'retry';
    },
    async finishEvent(eventId, outcome, errorCode) {
      check();
      const event = events.get(eventId);
      if (event) { event.status = outcome; event.errorCode = errorCode ?? null; }
    },
    async staleCustomers(now, livemode, limit) {
      check();
      const ids = new Set([...subscriptions.values()].filter(s => s.livemode === livemode && isStale(s, now)).map(s => s.stripeCustomerId));
      return customers.filter(c => ids.has(c.stripeCustomerId)).slice(0, limit);
    },
    async customers(livemode, limit, afterUserId) {
      check();
      return customers.filter(c => c.livemode === livemode && (!afterUserId || c.userId > afterUserId)).sort((a, b) => a.userId.localeCompare(b.userId)).slice(0, limit);
    },
  };
  return store;
}
