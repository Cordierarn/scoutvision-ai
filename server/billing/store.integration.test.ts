/**
 * Facturation sur un vrai Postgres (jamais la production) : TESSERA_TEST_DATABASE_URL, base créée puis supprimée.
 * Migration 0005, contraintes, idempotence des événements, synchronisation transactionnelle et concurrente
 * (plusieurs connexions, plusieurs « serveurs »), droits déduits, outil d'administration. Le vrai SDK Stripe
 * parle à un faux Stripe local. Comptes et identifiants fictifs (@exemple.invalid).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import path from 'node:path';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runAdmin, type AdminBilling } from '../account/adminCli';
import type { BillingConfig } from '../config';
import { createDatabase, type Database } from '../db/client';
import { loadMigrations, migrate } from '../db/migrations';
import { adminSetPlan } from '../entitlements/admin';
import { resolveEntitlements } from '../entitlements/plans';
import { postgresUsageStore } from '../entitlements/usage';
import { billingAwareUsageStore } from './entitlements';
import { MONTH_MS, startFakeStripe, type FakeStripe } from './fakeStripe.testutil';
import { createBillingService } from './service';
import { adminBillingOf, adminUnlinkBilling, postgresBillingStore, type BillingCustomer, type StoredSubscription } from './store';
import { createStripeGateway, signPayload } from './stripeGateway';

const ADMIN_URL = process.env.TESSERA_TEST_DATABASE_URL;
const REQUIRED = /^(1|true)$/i.test(process.env.TESSERA_REQUIRE_DB_TESTS ?? '');
if (!ADMIN_URL && REQUIRED) throw new Error('TESSERA_REQUIRE_DB_TESTS=1 mais TESSERA_TEST_DATABASE_URL est absente.');

const MIGRATIONS = path.resolve(__dirname, '../../db/migrations');
const AUTH_STUB = `
  create schema if not exists auth;
  create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, banned_until timestamptz, deleted_at timestamptz,
    raw_user_meta_data jsonb not null default '{}', created_at timestamptz not null default now());
  create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users (id) on delete cascade, not_after timestamptz,
    created_at timestamptz not null default now());`;
const T0 = Date.UTC(2026, 11, 3, 12);
const DAY = 24 * 3600_000;
const SECRET_KEY = 'sk_test_cleFictive0123456789';
const WEBHOOK_SECRET = 'whsec_secretFictif0123456789';
const PRICE = 'price_proFictif';

describe.skipIf(!ADMIN_URL)('facturation sur un vrai Postgres', () => {
  const admin = ADMIN_URL ? postgres(ADMIN_URL, { max: 1, onnotice: () => {} }) : null;
  let name: string;
  let url: string;
  let db: Database;
  let stripe: FakeStripe;
  const clock = { now: T0 };
  let n = 0;

  const connect = (poolMax: number) => createDatabase({ url, poolMax, ssl: 'disable', prepare: true, connectTimeoutSeconds: 5, statementTimeoutMs: 15_000 });
  const addUser = async () => {
    const id = randomUUID();
    await db.sql`insert into auth.users (id, email, email_confirmed_at) values (${id}, ${`${randomBytes(4).toString('hex')}@exemple.invalid`}, now())`;
    await db.sql`insert into tessera.profiles (user_id, account_status) values (${id}, 'active')`;
    return id;
  };
  const addCustomer = async (): Promise<BillingCustomer> => postgresBillingStore(db.sql).saveCustomer({ userId: await addUser(), stripeCustomerId: `cus_base${String(++n).padStart(6, '0')}`, livemode: false });
  const stored = (customer: BillingCustomer, patch: Partial<StoredSubscription> = {}): StoredSubscription => ({
    id: `sub_base${String(++n).padStart(6, '0')}`, userId: customer.userId, stripeCustomerId: customer.stripeCustomerId, livemode: false, status: 'active', plan: 'pro', priceId: PRICE,
    currentPeriodStart: T0, currentPeriodEnd: T0 + MONTH_MS, cancelAtPeriodEnd: false, cancelAt: null, canceledAt: null, endedAt: null, trialEnd: null, stripeCreatedAt: T0, syncedAt: T0, ...patch,
  });
  const config = (testAccounts: string[]): BillingConfig => ({ mode: 'test', secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET, prices: { pro: PRICE }, publicOrigin: 'https://tessera.exemple.invalid', testAccounts });
  const gateway = () => createStripeGateway({ secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET, endpoint: stripe.endpoint, maxNetworkRetries: 0 }, [PRICE]);
  const service = (sql = db.sql, testAccounts: string[] = []) => createBillingService({ config: config(testAccounts), gateway: gateway(), store: postgresBillingStore(sql), now: () => clock.now, log: () => {} });
  const deliver = (s: ReturnType<typeof service>, event: { payload: string }) => s.webhook(Buffer.from(event.payload), signPayload(event.payload, WEBHOOK_SECRET, Math.floor(clock.now / 1000)));
  const planOf = async (userId: string) => {
    const rights = billingAwareUsageStore(postgresUsageStore(db.sql), postgresBillingStore(db.sql), { livemode: false, now: () => clock.now });
    return resolveEntitlements({ owner: false, assignment: await rights.assignment(userId), now: clock.now }).plan;
  };
  const eventRow = async (id: string) => (await db.sql<{ status: string; attempts: number; error_code: string | null; processed: boolean }[]>`
    select status, attempts, error_code, processed_at is not null as processed from tessera.stripe_webhook_events where event_id = ${id}`)[0];
  /** Souscription complète d'un nouveau compte, par le service et le faux Stripe */
  const subscribed = async () => {
    const userId = await addUser();
    const s = service(db.sql, [userId]);
    const out = await s.checkout({ userId, owner: false, email: 'client@exemple.invalid', appAccess: true, plan: 'free' });
    if (out.ok === false) throw new Error(out.code);
    const sub = stripe.completeCheckout(stripe.lastSessionId());
    expect((await deliver(s, stripe.subscriptionEvent('customer.subscription.created', sub))).status).toBe(200);
    return { userId, sub, s };
  };

  beforeAll(async () => {
    for (const role of ['anon', 'authenticated']) {
      await admin!.unsafe(`do $$ begin if not exists (select 1 from pg_roles where rolname = '${role}') then create role ${role} nologin; end if; end $$;`);
    }
    name = `tessera_facturation_${randomBytes(5).toString('hex')}`;
    await admin!.unsafe(`create database ${name}`);
    const u = new URL(ADMIN_URL!); u.pathname = `/${name}`;
    url = u.toString();
    db = connect(8);
    await db.sql.unsafe(AUTH_STUB).simple();
    await migrate(db.sql, loadMigrations(MIGRATIONS));
    stripe = await startFakeStripe(clock);
    stripe.addPrice(PRICE);
  });
  afterAll(async () => {
    await stripe?.close();
    await db?.close();
    await admin!.unsafe(`drop database if exists ${name} with (force)`).catch(() => {});
    await admin!.end();
  });

  describe('migration 0005', () => {
    it('tables privées : RLS activée, aucun droit pour les rôles du navigateur', async () => {
      for (const table of ['billing_customers', 'billing_subscriptions', 'stripe_webhook_events']) {
        const [t] = await db.sql<{ rls: boolean; anon_select: boolean; auth_select: boolean; auth_insert: boolean; auth_update: boolean; auth_delete: boolean }[]>`
          select (select relrowsecurity from pg_class where oid = ${`tessera.${table}`}::regclass) as rls,
                 has_table_privilege('anon', ${`tessera.${table}`}, 'SELECT') as anon_select,
                 has_table_privilege('authenticated', ${`tessera.${table}`}, 'SELECT') as auth_select,
                 has_table_privilege('authenticated', ${`tessera.${table}`}, 'INSERT') as auth_insert,
                 has_table_privilege('authenticated', ${`tessera.${table}`}, 'UPDATE') as auth_update,
                 has_table_privilege('authenticated', ${`tessera.${table}`}, 'DELETE') as auth_delete`;
        expect(t, table).toEqual({ rls: true, anon_select: false, auth_select: false, auth_insert: false, auth_update: false, auth_delete: false });
        const [{ policies }] = await db.sql<{ policies: number }[]>`select count(*)::int as policies from pg_policies where schemaname = 'tessera' and tablename = ${table}`;
        expect(policies, table).toBe(0);
      }
    });

    it('appliquée une seule fois ; rejouée sans effet ; aucune colonne de carte ou de moyen de paiement', async () => {
      expect((await migrate(db.sql, loadMigrations(MIGRATIONS))).applied).toEqual([]);
      const versions = await db.sql<{ version: string }[]>`select version from tessera.schema_migrations order by version`;
      expect(versions.map(r => r.version)).toContain('0005');
      const columns = await db.sql<{ column_name: string }[]>`
        select column_name from information_schema.columns where table_schema = 'tessera' and table_name in ('billing_customers', 'billing_subscriptions', 'stripe_webhook_events')`;
      expect(columns.length).toBeGreaterThan(20);
      expect(columns.map(c => c.column_name).filter(c => /card|carte|pan|cvc|iban|payment_method|payload|email|secret/.test(c))).toEqual([]);
    });

    it('contraintes : un client Stripe par compte et par mode, un compte par client Stripe, formats, compte existant', async () => {
      const a = await addCustomer();
      const b = await addUser();
      // Le client Stripe d'un compte ne peut pas être rattaché à un autre compte
      await expect(db.sql`insert into tessera.billing_customers (user_id, livemode, stripe_customer_id) values (${b}, false, ${a.stripeCustomerId})`).rejects.toThrow(/billing_customers_stripe_id_unique/);
      await expect(db.sql`insert into tessera.billing_customers (user_id, livemode, stripe_customer_id) values (${a.userId}, false, 'cus_second000001')`).rejects.toThrow();
      await expect(db.sql`insert into tessera.billing_customers (user_id, livemode, stripe_customer_id) values (${b}, false, 'client-42')`).rejects.toThrow();
      await expect(db.sql`insert into tessera.billing_customers (user_id, livemode, stripe_customer_id) values (${randomUUID()}, false, 'cus_orphelin000001')`).rejects.toThrow();
      // Un client de l'autre mode peut coexister (essai aujourd'hui, réel un jour), sous un autre identifiant
      await db.sql`insert into tessera.billing_customers (user_id, livemode, stripe_customer_id) values (${a.userId}, true, 'cus_autreMode000001')`;
      const sub = { id: 'sub_contrainte000001', at: new Date(T0) };
      const insert = (userId: string, customer: string, id = sub.id, status = 'active', price: string | null = PRICE) => db.sql`
        insert into tessera.billing_subscriptions (stripe_subscription_id, user_id, stripe_customer_id, livemode, status, plan, stripe_price_id, stripe_created_at, synced_at)
        values (${id}, ${userId}, ${customer}, false, ${status}, 'pro', ${price}, ${sub.at}, ${sub.at})`;
      // Isolation : un abonnement ne peut pas être attribué à un autre compte que celui de son client Stripe
      await expect(insert(b, a.stripeCustomerId)).rejects.toThrow(/billing_subscriptions_customer_fk/);
      await expect(insert(a.userId, 'cus_inexistant000001')).rejects.toThrow(/billing_subscriptions_customer_fk/);
      await expect(insert(a.userId, a.stripeCustomerId, 'abonnement-1')).rejects.toThrow();
      await expect(insert(a.userId, a.stripeCustomerId, sub.id, 'Actif !')).rejects.toThrow();
      await expect(insert(a.userId, a.stripeCustomerId, sub.id, 'active', 'tarif')).rejects.toThrow();
      await insert(a.userId, a.stripeCustomerId);
      await expect(insert(a.userId, a.stripeCustomerId)).rejects.toThrow();
      await expect(db.sql`insert into tessera.stripe_webhook_events (event_id, type, livemode, stripe_created_at) values ('evenement-1', 'x', false, now())`).rejects.toThrow();
      await expect(db.sql`insert into tessera.stripe_webhook_events (event_id, type, livemode, stripe_created_at, status) values ('evt_contrainte000001', 'x', false, now(), 'en cours')`).rejects.toThrow();
    });

    it('compte encore lié à un client Stripe : suppression refusée ; délié après résiliation, il se supprime', async () => {
      const { userId, sub, s } = await subscribed();
      await expect(db.sql`delete from auth.users where id = ${userId}`).rejects.toThrow(/billing_customers/);
      expect(await adminUnlinkBilling(db.sql, userId)).toEqual({ blockedBy: [sub.id] });
      stripe.update(sub.id, { status: 'canceled', endedAt: clock.now });
      await deliver(s, stripe.subscriptionEvent('customer.subscription.deleted', sub));
      expect(await adminUnlinkBilling(db.sql, userId)).toEqual({ unlinked: 1 });
      await db.sql`delete from auth.users where id = ${userId}`;
      expect((await adminBillingOf(db.sql, userId)).customers).toEqual([]);
    });
  });

  describe('événements : idempotence', () => {
    it('nouveau, repris après un échec, puis déjà traité', async () => {
      const store = postgresBillingStore(db.sql);
      const event = { id: 'evt_idem000001', type: 'invoice.paid', livemode: false, createdAt: T0, stripeCustomerId: null };
      expect(await store.recordEvent(event)).toBe('new');
      expect(await store.recordEvent(event)).toBe('retry');
      await store.finishEvent(event.id, 'failed', 'stripe_unavailable');
      expect(await eventRow(event.id)).toEqual({ status: 'failed', attempts: 2, error_code: 'stripe_unavailable', processed: false });
      expect(await store.recordEvent(event)).toBe('retry');
      await store.finishEvent(event.id, 'ignored', 'client_inconnu');
      expect(await store.recordEvent(event)).toBe('done');
      expect(await eventRow(event.id)).toEqual({ status: 'ignored', attempts: 3, error_code: 'client_inconnu', processed: true });
    });

    it('40 remises simultanées du même événement sur 8 connexions : une seule ligne, un seul « nouveau »', async () => {
      const store = postgresBillingStore(db.sql);
      const event = { id: 'evt_course000001', type: 'customer.subscription.updated', livemode: false, createdAt: T0, stripeCustomerId: null };
      const claims = await Promise.all(Array.from({ length: 40 }, () => store.recordEvent(event)));
      expect(claims.filter(c => c === 'new')).toHaveLength(1);
      const [{ count }] = await db.sql<{ count: number }[]>`select count(*)::int as count from tessera.stripe_webhook_events where event_id = ${event.id}`;
      expect(count).toBe(1);
    });

    it('webhook en double par deux serveurs : traité, puis reconnu ; l\'événement est marqué dans la transaction de la synchronisation', async () => {
      const { sub, s } = await subscribed();
      const other = connect(4);
      try {
        const second = service(other.sql);
        stripe.update(sub.id, { cancelAtPeriodEnd: true });
        const event = stripe.subscriptionEvent('customer.subscription.updated', sub);
        const results = await Promise.all([deliver(s, event), deliver(second, event), deliver(s, event), deliver(second, event)]);
        expect(results.every(r => r.status === 200)).toBe(true);
        expect(await eventRow(event.id)).toMatchObject({ status: 'processed', error_code: null, processed: true });
        expect(await deliver(second, event)).toEqual({ status: 200, body: { received: true, duplicate: true } });
        const [row] = await db.sql<{ cancel_at_period_end: boolean }[]>`select cancel_at_period_end from tessera.billing_subscriptions where stripe_subscription_id = ${sub.id}`;
        expect(row.cancel_at_period_end).toBe(true);
      } finally { await other.close(); }
    });

    it('échec de la synchronisation : transaction annulée, rien d\'écrit, événement à reprendre', async () => {
      const { userId, sub, s } = await subscribed();
      stripe.update(sub.id, { status: 'canceled', endedAt: clock.now });
      const event = stripe.subscriptionEvent('customer.subscription.deleted', sub);
      // Un abonnement au format refusé par la base, dans la même lecture : toute la synchronisation est annulée
      const store = postgresBillingStore(db.sql);
      const customer = (await store.customerOf(userId, false))!;
      await store.recordEvent({ id: event.id, type: 'customer.subscription.deleted', livemode: false, createdAt: T0, stripeCustomerId: customer.stripeCustomerId });
      await expect(store.applySync({ customer, syncedAt: clock.now + 1000, eventId: event.id, subscriptions: [stored(customer, { id: sub.id, status: 'canceled' }), stored(customer, { id: 'identifiant refusé' })] })).rejects.toThrow();
      expect((await store.subscriptionsOf(userId, false)).map(x => x.status)).toEqual(['active']);
      expect(await eventRow(event.id)).toMatchObject({ status: 'received', processed: false });
      expect(await planOf(userId)).toBe('pro');
      // Stripe renvoie l'événement : repris et abouti
      expect((await deliver(s, event)).status).toBe(200);
      expect(await eventRow(event.id)).toMatchObject({ status: 'processed', attempts: 2 });
      expect(await planOf(userId)).toBe('free');
    });
  });

  describe('synchronisation', () => {
    it('une lecture plus ancienne n\'écrase jamais une plus récente (événements dans le désordre, serveurs concurrents)', async () => {
      const customer = await addCustomer();
      const store = postgresBillingStore(db.sql);
      const sub = stored(customer);
      await store.applySync({ customer, syncedAt: T0 + 2000, subscriptions: [{ ...sub, status: 'canceled', endedAt: T0 + 1500 }] });
      // Lecture commencée avant, écrite après : elle disait encore « actif »
      await store.applySync({ customer, syncedAt: T0 + 1000, subscriptions: [{ ...sub, status: 'active' }] });
      expect((await store.subscriptionsOf(customer.userId, false))[0]).toMatchObject({ status: 'canceled', endedAt: T0 + 1500, syncedAt: T0 + 2000 });
      await store.applySync({ customer, syncedAt: T0 + 3000, subscriptions: [{ ...sub, status: 'active', endedAt: null }] });
      expect((await store.subscriptionsOf(customer.userId, false))[0]).toMatchObject({ status: 'active', endedAt: null, syncedAt: T0 + 3000 });
    });

    it('30 synchronisations simultanées dans un ordre quelconque, sur deux pools : l\'état le plus récent gagne', async () => {
      const customer = await addCustomer();
      const other = connect(4);
      try {
        const stores = [postgresBillingStore(db.sql), postgresBillingStore(other.sql)];
        const sub = stored(customer);
        const order = Array.from({ length: 30 }, (_, i) => i).sort((a, b) => ((a * 7919) % 31) - ((b * 7919) % 31));
        await Promise.all(order.map(i => stores[i % 2].applySync({ customer, syncedAt: T0 + i * 1000, subscriptions: [{ ...sub, status: i === 29 ? 'past_due' : i % 2 ? 'active' : 'unpaid', currentPeriodEnd: T0 + i * DAY }] })));
        expect((await stores[0].subscriptionsOf(customer.userId, false))[0]).toMatchObject({ status: 'past_due', currentPeriodEnd: T0 + 29 * DAY, syncedAt: T0 + 29_000 });
      } finally { await other.close(); }
    });

    it('abonnement absent de la lecture complète : clos ; abonnements d\'un autre client : intouchés', async () => {
      const a = await addCustomer();
      const b = await addCustomer();
      const store = postgresBillingStore(db.sql);
      const [a1, a2, b1] = [stored(a), stored(a), stored(b)];
      await store.applySync({ customer: a, syncedAt: T0, subscriptions: [a1, a2] });
      await store.applySync({ customer: b, syncedAt: T0, subscriptions: [b1] });
      await store.applySync({ customer: a, syncedAt: T0 + 5000, subscriptions: [a2] });
      const mine = await store.subscriptionsOf(a.userId, false);
      expect(mine.find(x => x.id === a1.id)).toMatchObject({ status: 'canceled', endedAt: T0 + 5000 });
      expect(mine.find(x => x.id === a2.id)).toMatchObject({ status: 'active', endedAt: null });
      expect((await store.subscriptionsOf(b.userId, false))[0]).toMatchObject({ id: b1.id, status: 'active' });
      // Lecture vide (client supprimé chez Stripe) : tout est clos
      await store.applySync({ customer: a, syncedAt: T0 + 9000, subscriptions: [] });
      expect((await store.subscriptionsOf(a.userId, false)).map(x => x.status)).toEqual(['canceled', 'canceled']);
    });

    it('isolation : la synchronisation d\'un client ne peut ni lire ni réécrire l\'abonnement d\'un autre compte', async () => {
      const a = await addCustomer();
      const b = await addCustomer();
      const store = postgresBillingStore(db.sql);
      const victim = stored(b);
      await store.applySync({ customer: b, syncedAt: T0, subscriptions: [victim] });
      // Même identifiant d'abonnement présenté pour un autre client : la ligne existante n'est pas réattribuée
      await store.applySync({ customer: a, syncedAt: T0 + 5000, subscriptions: [{ ...victim, userId: a.userId, stripeCustomerId: a.stripeCustomerId, status: 'canceled' }] });
      expect(await store.subscriptionsOf(a.userId, false)).toEqual([]);
      expect((await store.subscriptionsOf(b.userId, false))[0]).toMatchObject({ id: victim.id, userId: b.userId, status: 'active' });
      expect(await store.customerOf(a.userId, true)).toBeNull();
      expect(await store.customerByStripeId('cus_inconnu000001')).toBeNull();
    });

    it('deux enregistrements simultanés du client d\'un même compte : un seul lien, le même pour tous', async () => {
      const userId = await addUser();
      const store = postgresBillingStore(db.sql);
      const saved = await Promise.all(['cus_course000001', 'cus_course000002', 'cus_course000003'].map(id => store.saveCustomer({ userId, stripeCustomerId: id, livemode: false })));
      expect(new Set(saved.map(c => c.stripeCustomerId)).size).toBe(1);
      expect((await adminBillingOf(db.sql, userId)).customers).toHaveLength(1);
    });

    it('rapprochement : clients échus retrouvés, pagination du rapprochement complet', async () => {
      const store = postgresBillingStore(db.sql);
      const late = await addCustomer();
      const fine = await addCustomer();
      const ended = await addCustomer();
      await store.applySync({ customer: late, syncedAt: T0, subscriptions: [stored(late, { currentPeriodEnd: T0 - DAY })] });
      await store.applySync({ customer: fine, syncedAt: T0, subscriptions: [stored(fine)] });
      await store.applySync({ customer: ended, syncedAt: T0, subscriptions: [stored(ended, { status: 'canceled', currentPeriodEnd: T0 - DAY, endedAt: T0 - DAY })] });
      const stale = (await store.staleCustomers(T0, false, 500)).map(c => c.userId);
      expect(stale).toContain(late.userId);
      expect(stale).not.toContain(fine.userId);
      expect(stale).not.toContain(ended.userId);
      expect(await store.staleCustomers(T0, true, 500)).toEqual([]);
      const pages: string[] = [];
      for (let after: string | undefined; ;) {
        const page = await store.customers(false, 3, after);
        pages.push(...page.map(c => c.userId));
        if (page.length < 3) break;
        after = page[page.length - 1].userId;
      }
      expect(new Set(pages).size).toBe(pages.length);
      expect(pages).toEqual(expect.arrayContaining([late.userId, fine.userId, ended.userId]));
      expect(pages).toEqual([...pages].sort());
    });
  });

  describe('rapprochement des statuts d\'attente (phase 4C)', () => {
    it('past_due, incomplete, unpaid, paused lus il y a plus d\'une heure : à relire ; actifs et terminés : non', async () => {
      const store = postgresBillingStore(db.sql);
      const rows: Record<string, BillingCustomer> = {};
      for (const status of ['past_due', 'incomplete', 'unpaid', 'paused', 'active', 'canceled']) {
        const c = await addCustomer();
        rows[status] = c;
        await store.applySync({ customer: c, syncedAt: T0 - 2 * 3600_000, subscriptions: [stored(c, { status, currentPeriodEnd: T0 + 10 * DAY, syncedAt: T0 - 2 * 3600_000 })] });
      }
      const fresh = await addCustomer();
      await store.applySync({ customer: fresh, syncedAt: T0 - 60_000, subscriptions: [stored(fresh, { status: 'past_due', currentPeriodEnd: T0 + 10 * DAY })] });
      const stale = new Set((await store.staleCustomers(T0, false, 1000)).map(c => c.userId));
      for (const status of ['past_due', 'incomplete', 'unpaid', 'paused']) expect(stale.has(rows[status].userId), status).toBe(true);
      expect(stale.has(rows.active.userId)).toBe(false);
      expect(stale.has(rows.canceled.userId)).toBe(false);
      expect(stale.has(fresh.userId)).toBe(false);
    });
  });

  describe('droits déduits de la facturation', () => {
    it('Free → Pro après un abonnement vérifié, Pro → Free après la résiliation ; persistant après redémarrage', async () => {
      const { userId, sub, s } = await subscribed();
      expect(await planOf(userId)).toBe('pro');
      // Rien n'est copié dans les attributions manuelles
      const [{ count }] = await db.sql<{ count: number }[]>`select count(*)::int as count from tessera.plan_assignments where user_id = ${userId}`;
      expect(count).toBe(0);
      const restarted = connect(2);
      try {
        const rights = billingAwareUsageStore(postgresUsageStore(restarted.sql), postgresBillingStore(restarted.sql), { livemode: false, now: () => clock.now });
        expect(await rights.assignment(userId)).toMatchObject({ plan: 'pro' });
      } finally { await restarted.close(); }
      stripe.update(sub.id, { status: 'canceled', endedAt: clock.now });
      await deliver(s, stripe.subscriptionEvent('customer.subscription.deleted', sub));
      expect(await planOf(userId)).toBe('free');
    });

    it('attribution manuelle et abonnement coexistent ; un abonnement en mode réel n\'est jamais lu en mode essai', async () => {
      const { userId, sub, s } = await subscribed();
      await adminSetPlan(db.sql, userId, 'free', { by: 'test', now: T0 });
      expect(await planOf(userId)).toBe('pro');
      stripe.update(sub.id, { status: 'unpaid' });
      await deliver(s, stripe.subscriptionEvent('customer.subscription.updated', sub));
      expect(await planOf(userId)).toBe('free');
      await adminSetPlan(db.sql, userId, 'pro', { by: 'test', now: T0 });
      expect(await planOf(userId)).toBe('pro');

      const other = await addUser();
      await db.sql`insert into tessera.billing_customers (user_id, livemode, stripe_customer_id) values (${other}, true, 'cus_reel000001')`;
      await db.sql`insert into tessera.billing_subscriptions (stripe_subscription_id, user_id, stripe_customer_id, livemode, status, plan, stripe_price_id, current_period_start, current_period_end, stripe_created_at, synced_at)
        values ('sub_reel000001', ${other}, 'cus_reel000001', true, 'active', 'pro', ${PRICE}, ${new Date(T0)}, ${new Date(T0 + MONTH_MS)}, ${new Date(T0)}, ${new Date(T0)})`;
      expect(await planOf(other)).toBe('free');
    });
  });

  describe('outil d\'administration', () => {
    it('billing, billing-sync, billing-reconcile, billing-check, billing-unlink', async () => {
      const { userId, sub } = await subscribed();
      const out: string[] = [];
      const log = (m: string) => { out.push(m); };
      const c = config([userId]);
      const billing: AdminBilling = { config: c, gateway: gateway(), service: createBillingService({ config: c, gateway: gateway(), store: postgresBillingStore(db.sql), now: () => clock.now, log: () => {} }) };
      const deps = { billing, now: () => clock.now };

      expect(await runAdmin(db.sql, ['billing', userId], log, deps)).toBe(0);
      expect(out.join('\n')).toMatch(/Client Stripe cus_\w+ \(essai\)\n {2}sub_\w+ {2}essai {2}Actif \(active\) {2}offre pro {2}période 2026-12-03 → 2027-01-02 {2}droits jusqu'au 2027-01-03/);
      expect(await runAdmin(db.sql, ['billing', 'pas-un-uuid'], log, deps)).toBe(1);
      expect(await runAdmin(db.sql, ['billing', await addUser()], log, deps)).toBe(0);
      expect(out.at(-1)).toBe('Aucun client Stripe pour ce compte.');

      // Sans facturation active : les commandes qui parlent à Stripe refusent, la lecture reste possible
      expect(await runAdmin(db.sql, ['billing-sync', userId], log)).toBe(1);
      expect(out.at(-1)).toMatch(/Facturation inactive/);
      expect(await runAdmin(db.sql, ['billing-check', 'stripe'], log)).toBe(1);
      expect(await runAdmin(db.sql, ['billing', userId], log)).toBe(0);

      stripe.update(sub.id, { status: 'past_due' });
      expect(await runAdmin(db.sql, ['billing-sync', userId], log, deps)).toBe(0);
      expect(out.at(-1)).toMatch(/Paiement en retard \(past_due\)/);
      expect(await runAdmin(db.sql, ['billing-reconcile', 'all'], log, deps)).toBe(0);
      expect(out.at(-1)).toMatch(/^Rapprochement : \d+ client\(s\) relu\(s\), 0 échec\(s\)\.$/);
      expect(await runAdmin(db.sql, ['billing-reconcile', 'tout'], log, deps)).toBe(2);

      out.length = 0;
      expect(await runAdmin(db.sql, ['billing-check', 'stripe'], log, deps)).toBe(0);
      expect(out.join('\n')).toMatch(/OK {2}clé Stripe en mode essai\nOK {2}prix de l'offre Pro en mode essai\nOK {2}prix actif\nOK {2}prix récurrent mensuel \(month\)\nOK {2}montant fixe : 49,00\s€/);
      expect(out.join('\n')).not.toMatch(/sk_test_|whsec_/);
      stripe.state.livemode = true;
      out.length = 0;
      expect(await runAdmin(db.sql, ['billing-check', 'stripe'], log, deps)).toBe(1);
      expect(out.join('\n')).toMatch(/KO {2}la clé atteint le mode RÉEL de Stripe : refusé/);
      stripe.state.livemode = false;
      stripe.state.mode = 'auth';
      expect(await runAdmin(db.sql, ['billing-check', 'stripe'], log, deps)).toBe(1);
      expect(out.at(-1)).toMatch(/KO {2}Stripe : auth/);
      expect(await runAdmin(db.sql, ['billing-sync', userId], log, deps)).toBe(1);
      expect(out.at(-1)).toMatch(/Échec : Stripe auth/);
      stripe.state.mode = 'ok';

      expect(await runAdmin(db.sql, ['billing-unlink', userId], log, deps)).toBe(1);
      expect(out.at(-1)).toMatch(/Refusé : abonnement\(s\) non terminé\(s\)/);
      stripe.update(sub.id, { status: 'canceled', endedAt: clock.now });
      expect(await runAdmin(db.sql, ['billing-sync', userId], log, deps)).toBe(0);
      expect(await runAdmin(db.sql, ['billing-unlink', userId], log, deps)).toBe(0);
      expect(out.at(-1)).toBe('Compte délié de 1 client(s) Stripe.');
      expect(await runAdmin(db.sql, ['billing-unlink', userId], log, deps)).toBe(0);
      expect(out.at(-1)).toBe('Ce compte n\'avait pas de client Stripe.');
    });
  });
});
