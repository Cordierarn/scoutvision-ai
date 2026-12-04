/**
 * Facturation derrière le garde : serveur HTTP réel, identités d'un service de comptes simulé (l'authentification
 * est couverte par server/account/gate.test.ts), vrai SDK Stripe contre un faux Stripe local, offres appliquées par
 * le vrai moteur de droits. Comptes, clubs et identifiants fictifs ; aucun appel vers Stripe.
 */
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AccountIdentity, AccountService } from '../account/service';
import type { BillingConfig } from '../config';
import { createFixtureData } from '../entitlements/fixtures.testutil';
import { DATA_RIGHTS, type DataRight } from '../entitlements/plans';
import { createEntitlementService } from '../entitlements/service';
import { memoryUsageStore, periodsAt } from '../entitlements/usage';
import { AiQuota, createPrivateServer } from '../privateServer';
import { billingAwareUsageStore } from './entitlements';
import { MONTH_MS, startFakeStripe, type FakeStripe, type FakeSubscription } from './fakeStripe.testutil';
import { WEBHOOK_MAX_BYTES, createBillingService } from './service';
import { memoryBillingStore } from './store';
import { createStripeGateway, signPayload } from './stripeGateway';

let dataDir: string;
beforeAll(() => { dataDir = createFixtureData(); });
afterAll(() => { rmSync(dataDir, { recursive: true, force: true }); });

type Who = 'owner' | 'alice' | 'bob' | 'horsListe' | 'pending' | 'suspended';
const ids = Object.fromEntries((['owner', 'alice', 'bob', 'horsListe', 'pending', 'suspended'] as Who[]).map(w => [w, randomUUID()])) as Record<Who, string>;

const T0 = Date.UTC(2026, 11, 3, 12);
const SECRET_KEY = 'sk_test_cleFictive0123456789';
const WEBHOOK_SECRET = 'whsec_secretFictif0123456789';
const PRICE = 'price_proFictif';
const ORIGIN = 'https://tessera.exemple.invalid';
const OLD_SEASON = '/data/players/2023-24.json';

interface Gate {
  base: string; clock: { now: number }; stripe: FakeStripe | null; store: ReturnType<typeof memoryBillingStore>; usage: ReturnType<typeof memoryUsageStore>;
  bodies: string[]; logs: string[]; close: () => Promise<void>;
}
const gates: Gate[] = [];
afterEach(async () => { await Promise.all(gates.splice(0).map(g => g.close())); });

/** Statut de compte imposé par un test (suspension d'un compte abonné) */
const statusOverride = new Map<string, 'active' | 'pending' | 'suspended'>();
afterEach(() => statusOverride.clear());

async function startGate(opts: { billing?: boolean; dataRights?: readonly DataRight[]; globalAiDailyCap?: number } = {}): Promise<Gate> {
  const clock = { now: T0 };
  const usage = memoryUsageStore();
  const store = memoryBillingStore();
  const logs: string[] = [];
  const stripe = opts.billing === false ? null : await startFakeStripe(clock);
  stripe?.addPrice(PRICE);
  const identify = async (req: IncomingMessage): Promise<AccountIdentity | null> => {
    const who = String(req.headers['x-test-user'] ?? '') as Who;
    if (!ids[who]) return null;
    const status = statusOverride.get(ids[who]) ?? (who === 'pending' ? 'pending' : who === 'suspended' ? 'suspended' : 'active');
    return { provider: 'supabase', userId: ids[who], sessionId: randomUUID(), email: `${who}@exemple.invalid`, displayName: `Scout ${who}`, status, owner: who === 'owner', appAccess: status === 'active' };
  };
  const accounts = { identify, handle: async (_req: IncomingMessage, res: ServerResponse) => { res.statusCode = 404; res.end('{"error":"Introuvable."}'); return true; }, clearCookies: () => {} } as unknown as AccountService;
  // Cache des droits à sa durée réelle (30 s) : seul `invalidate`, appelé après chaque synchronisation, le rafraîchit
  const entitlements = createEntitlementService({
    store: stripe ? billingAwareUsageStore(usage, store, { livemode: false, now: () => clock.now }) : usage, dataDir, now: () => clock.now, log: () => {}, dataRights: opts.dataRights ?? DATA_RIGHTS,
    ...(opts.globalAiDailyCap !== undefined ? { globalAiDailyCap: opts.globalAiDailyCap } : {}),
  });
  const config: BillingConfig = { mode: 'test', secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET, prices: { pro: PRICE }, publicOrigin: ORIGIN, testAccounts: [ids.alice, ids.bob, ids.owner, ids.pending, ids.suspended] };
  const billing = stripe ? createBillingService({
    config, store, now: () => clock.now, log: m => logs.push(m), onSynced: id => entitlements.invalidate(id),
    gateway: createStripeGateway({ secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET, endpoint: stripe.endpoint, maxNetworkRetries: 0 }, [PRICE]),
  }) : undefined;
  const handler = createPrivateServer({
    mode: 'production', auth: null, authMode: 'supabase', accounts, entitlements, ...(billing ? { billing } : {}),
    dataDir, secureCookies: true, trustProxy: false, hsts: false, cdn: 'proxy', log: () => {}, now: () => clock.now, aiQuota: new AiQuota(),
    api: async (_req, res) => { res.statusCode = 200; res.setHeader('Content-Type', 'application/json'); res.end('{"content":"Réponse fictive."}'); },
  });
  const server: Server = createServer((req, res) => { void handler(req, res); });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const gate: Gate = {
    base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, clock, stripe, store, usage, bodies: [], logs,
    close: async () => { await new Promise<void>(r => server.close(() => r())); await stripe?.close(); },
  };
  gates.push(gate);
  return gate;
}

async function call(g: Gate, who: Who | null, method: string, p: string, opts: { origin?: string | null; body?: string; headers?: Record<string, string> } = {}) {
  const origin = opts.origin === undefined ? g.base : opts.origin;
  const res = await fetch(`${g.base}${p}`, {
    method, redirect: 'manual',
    headers: { ...(who ? { 'x-test-user': who } : {}), ...(origin ? { Origin: origin } : {}), ...(opts.body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...opts.headers },
    ...(opts.body !== undefined ? { body: opts.body } : {}),
  });
  const text = await res.text();
  g.bodies.push(text);
  let json: Record<string, unknown> = {};
  try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* corps non JSON */ }
  return { status: res.status, json, headers: res.headers };
}
const get = (g: Gate, who: Who | null, p: string) => call(g, who, 'GET', p, { origin: null });
const post = (g: Gate, who: Who | null, p: string, opts: Parameters<typeof call>[4] = {}) => call(g, who, 'POST', p, opts);
const planOf = async (g: Gate, who: Who) => ((await get(g, who, '/api/auth/session')).json as { entitlements: { plan: string } }).entitlements.plan;

/** Webhook tel que Stripe l'envoie : ni session, ni origine, seulement la signature */
function webhook(g: Gate, event: { payload: string }, opts: { signature?: string; headers?: Record<string, string>; who?: Who } = {}) {
  return call(g, opts.who ?? null, 'POST', '/api/billing/webhook', {
    origin: null, body: event.payload,
    headers: { 'Stripe-Signature': opts.signature ?? signPayload(event.payload, WEBHOOK_SECRET, Math.floor(g.clock.now / 1000)), ...opts.headers },
  });
}

async function subscribe(g: Gate, who: Who): Promise<FakeSubscription> {
  const checkout = await post(g, who, '/api/billing/checkout');
  expect(checkout.status).toBe(200);
  const sub = g.stripe!.completeCheckout(g.stripe!.lastSessionId());
  expect((await webhook(g, g.stripe!.subscriptionEvent('customer.subscription.created', sub))).status).toBe(200);
  return sub;
}

describe('facturation désactivée (réglage par défaut)', () => {
  it('aucune route de facturation : webhook, souscription et portail répondent 404, l\'état dit « désactivée » ; rien d\'autre ne change', async () => {
    const g = await startGate({ billing: false });
    expect((await call(g, null, 'POST', '/api/billing/webhook', { origin: null, body: '{}', headers: { 'Stripe-Signature': 't=1,v1=00' } })).status).toBe(404);
    expect((await get(g, null, '/api/billing/status')).status).toBe(401);
    expect(await get(g, 'alice', '/api/billing/status')).toMatchObject({ status: 200, json: { enabled: false } });
    for (const action of ['checkout', 'portal', 'sync']) expect((await post(g, 'alice', `/api/billing/${action}`)).status, action).toBe(404);
    expect((await get(g, 'owner', '/api/billing/status')).json).toEqual({ enabled: false });
    expect((await post(g, 'alice', '/api/billing/status')).status).toBe(404);
    // Les offres attribuées par l'outil d'administration continuent de s'appliquer
    expect(await planOf(g, 'alice')).toBe('free');
    g.usage.assignments.set(ids.bob, { plan: 'pro', validUntil: null });
    expect(await planOf(g, 'bob')).toBe('pro');
    expect((await get(g, 'bob', OLD_SEASON)).status).toBe(200);
    expect((await get(g, 'alice', OLD_SEASON)).status).toBe(403);
    expect((await get(g, 'owner', '/data/forecast.json')).status).toBe(200);
  });
});

describe('webhook Stripe derrière le garde', () => {
  it('accepté sans session et sans origine, sur la seule foi de la signature', async () => {
    const g = await startGate();
    const sub = await subscribe(g, 'alice');
    g.stripe!.update(sub.id, { cancelAtPeriodEnd: true });
    const event = g.stripe!.subscriptionEvent('customer.subscription.updated', sub);
    const res = await webhook(g, event);
    expect(res).toMatchObject({ status: 200, json: { received: true } });
    expect(res.headers.get('cache-control')).toBe('no-store');
    // Une origine étrangère (Stripe n'en envoie pas, mais elle ne doit pas bloquer une requête légitime signée)
    const other = g.stripe!.subscriptionEvent('customer.subscription.updated', sub);
    expect((await webhook(g, other, { headers: { Origin: 'https://stripe.exemple.invalid', 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(200);
    expect((await webhook(g, event)).json).toEqual({ received: true, duplicate: true });
  });

  it('signature absente ou fausse : 400 ; une session valide ne remplace pas la signature', async () => {
    const g = await startGate();
    const sub = await subscribe(g, 'alice');
    g.stripe!.update(sub.id, { status: 'canceled', endedAt: T0 });
    const event = g.stripe!.subscriptionEvent('customer.subscription.deleted', sub);
    expect((await call(g, null, 'POST', '/api/billing/webhook', { origin: null, body: event.payload })).status).toBe(400);
    expect((await webhook(g, event, { signature: 't=1764763200,v1=deadbeef' })).status).toBe(400);
    expect((await webhook(g, event, { signature: signPayload(event.payload, 'whsec_unAutreSecret0123456789', Math.floor(T0 / 1000)) })).status).toBe(400);
    // Le propriétaire connecté, depuis la bonne origine, sans signature : toujours refusé
    expect((await call(g, 'owner', 'POST', '/api/billing/webhook', { body: event.payload })).status).toBe(400);
    expect(await planOf(g, 'alice')).toBe('pro');
    expect(g.store.events.has(event.id)).toBe(false);
  });

  it('méthode et taille : POST seulement, corps borné avant toute vérification', async () => {
    const g = await startGate();
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
      const res = await call(g, null, method, '/api/billing/webhook', { origin: null });
      expect(res.status, method).toBe(405);
      expect(res.headers.get('allow')).toBe('POST');
    }
    const huge = JSON.stringify({ id: 'evt_enorme', remplissage: 'x'.repeat(WEBHOOK_MAX_BYTES + 10) });
    expect((await webhook(g, { payload: huge })).status).toBe(413);
    const fits = JSON.stringify({ id: 'evt_gros000001', object: 'event', type: 'product.updated', livemode: false, created: Math.floor(T0 / 1000), data: { object: { object: 'product', remplissage: 'x'.repeat(WEBHOOK_MAX_BYTES - 400) } } });
    expect((await webhook(g, { payload: fits })).status).toBe(200);
  });

  it('panne de Stripe pendant le traitement : 503 avec Retry-After, puis reprise', async () => {
    const g = await startGate();
    const sub = await subscribe(g, 'alice');
    g.stripe!.update(sub.id, { status: 'canceled', endedAt: T0 });
    const event = g.stripe!.subscriptionEvent('customer.subscription.deleted', sub);
    g.stripe!.state.mode = 'down';
    const failed = await webhook(g, event);
    expect(failed.status).toBe(503);
    expect(failed.headers.get('retry-after')).toBe('30');
    expect(await planOf(g, 'alice')).toBe('pro');
    g.stripe!.state.mode = 'ok';
    expect((await webhook(g, event)).status).toBe(200);
    expect(await planOf(g, 'alice')).toBe('free');
  });
});

describe('souscription et portail derrière le garde', () => {
  it('sans session : 401 ; écriture depuis une autre origine ou sans origine : 403 (CSRF)', async () => {
    const g = await startGate();
    for (const action of ['checkout', 'portal', 'sync']) {
      expect((await post(g, null, `/api/billing/${action}`)).status, action).toBe(401);
      expect((await post(g, 'alice', `/api/billing/${action}`, { origin: 'https://attaquant.exemple.invalid' })).status, action).toBe(403);
      expect((await post(g, 'alice', `/api/billing/${action}`, { origin: null })).status, action).toBe(403);
      expect((await post(g, 'alice', `/api/billing/${action}`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, action).toBe(403);
    }
    expect((await get(g, null, '/api/billing/status')).status).toBe(401);
    expect(g.stripe!.sessions.size).toBe(0);
    expect(g.stripe!.customers.size).toBe(0);
  });

  it('parcours complet par HTTP : Free → paiement → webhook → Pro → résiliation → Free', async () => {
    const g = await startGate();
    expect(await planOf(g, 'alice')).toBe('free');
    expect((await get(g, 'alice', OLD_SEASON)).status).toBe(403);
    const before = await get(g, 'alice', '/api/billing/status');
    expect(before.json).toMatchObject({ enabled: true, mode: 'test', available: true, canCheckout: true, canManage: false, subscription: null, offer: { plan: 'pro', label: 'Pro', price: { amount: 4900, currency: 'eur', interval: 'month' } } });

    const checkout = await post(g, 'alice', '/api/billing/checkout');
    expect(checkout.status).toBe(200);
    expect(String(checkout.json.url)).toMatch(/^https:\/\/checkout\.stripe\.com\//);
    expect(checkout.headers.get('cache-control')).toBe('no-store');
    // La session de paiement ouverte ne donne rien : seul un abonnement vérifié chez Stripe ouvre l'offre
    expect(await planOf(g, 'alice')).toBe('free');
    expect((await post(g, 'alice', '/api/billing/sync')).json).toMatchObject({ subscription: null });
    expect(await planOf(g, 'alice')).toBe('free');

    const sub = g.stripe!.completeCheckout(g.stripe!.lastSessionId());
    expect((await webhook(g, g.stripe!.sessionEvent('checkout.session.completed', g.stripe!.sessions.get(g.stripe!.lastSessionId())!))).status).toBe(200);
    // Les droits suivent aussitôt (cache du garde invalidé par la synchronisation)
    expect(await planOf(g, 'alice')).toBe('pro');
    expect((await get(g, 'alice', OLD_SEASON)).status).toBe(200);
    expect((await get(g, 'alice', '/api/billing/status')).json).toMatchObject({ canCheckout: false, canManage: true, subscription: { status: 'active', statusLabel: 'Actif', access: true, cancelAtPeriodEnd: false } });
    expect((await post(g, 'alice', '/api/billing/checkout')).json).toMatchObject({ code: 'already_subscribed' });
    // Le compte voisin n'a rien gagné
    expect(await planOf(g, 'bob')).toBe('free');
    expect((await get(g, 'bob', OLD_SEASON)).status).toBe(403);

    const portal = await post(g, 'alice', '/api/billing/portal');
    expect(portal.status).toBe(200);
    expect(String(portal.json.url)).toMatch(/^https:\/\/billing\.stripe\.com\//);

    g.clock.now = T0 + 3 * 24 * 3600_000;
    g.stripe!.update(sub.id, { status: 'canceled', canceledAt: g.clock.now, endedAt: g.clock.now });
    expect((await webhook(g, g.stripe!.subscriptionEvent('customer.subscription.deleted', sub))).status).toBe(200);
    expect(await planOf(g, 'alice')).toBe('free');
    expect((await get(g, 'alice', OLD_SEASON)).status).toBe(403);
    expect((await get(g, 'alice', '/api/billing/status')).json).toMatchObject({ canCheckout: true, subscription: { status: 'canceled', statusLabel: 'Résilié', access: false } });
  });

  it('corps de la requête ignoré : ni prix, ni offre, ni client, ni compte ne se choisissent depuis le navigateur', async () => {
    const g = await startGate();
    await subscribe(g, 'bob');
    const bobCustomer = g.store.customerRows.find(c => c.userId === ids.bob)!.stripeCustomerId;
    const forged = JSON.stringify({ priceId: 'price_gratuit', price: 'price_gratuit', plan: 'pro', userId: ids.bob, customer: bobCustomer, customerId: bobCustomer, owner: true, successUrl: 'https://attaquant.exemple.invalid' });
    const checkout = await post(g, 'alice', `/api/billing/checkout?price=price_gratuit&customer=${bobCustomer}&plan=pro`, { body: forged, headers: { 'x-user-id': ids.bob, 'x-plan': 'pro' } });
    expect(checkout.status).toBe(200);
    const created = g.stripe!.requests.filter(r => r.method === 'POST' && r.path === '/v1/checkout/sessions').pop()!;
    const aliceCustomer = g.store.customerRows.find(c => c.userId === ids.alice)!.stripeCustomerId;
    expect(created.body).toMatchObject({ customer: aliceCustomer, client_reference_id: ids.alice, 'line_items[0][price]': PRICE, success_url: `${ORIGIN}/compte?paiement=succes` });
    expect(aliceCustomer).not.toBe(bobCustomer);
    expect(await planOf(g, 'alice')).toBe('free');

    // Portail : celui du compte de la session, jamais celui du client nommé dans la requête
    g.stripe!.completeCheckout(g.stripe!.lastSessionId());
    await post(g, 'alice', `/api/billing/portal?customer=${bobCustomer}`, { body: forged });
    expect(g.stripe!.requests.filter(r => r.path === '/v1/billing_portal/sessions').pop()!.body.customer).toBe(aliceCustomer);
  });

  it('corps volumineux, méthode ou action inconnue : refusés', async () => {
    const g = await startGate();
    expect((await post(g, 'alice', '/api/billing/checkout', { body: JSON.stringify({ remplissage: 'x'.repeat(5000) }) })).status).toBe(413);
    for (const action of ['checkout', 'portal', 'sync']) expect((await get(g, 'alice', `/api/billing/${action}`)).status, action).toBe(405);
    expect((await post(g, 'alice', '/api/billing/status')).status).toBe(405);
    for (const p of ['/api/billing/subscribe', '/api/billing/plan', '/api/billing/', '/api/billing/webhook/x', '/api/billing/customers']) {
      expect((await post(g, 'alice', p, { body: '{"plan":"pro"}' })).status, p).toBe(404);
    }
    expect(g.stripe!.sessions.size).toBe(0);
    expect(await planOf(g, 'alice')).toBe('free');
  });

  it('compte hors de la liste d\'essai : informé, mais aucune souscription possible', async () => {
    const g = await startGate();
    expect((await get(g, 'horsListe', '/api/billing/status')).json).toMatchObject({ available: false, canCheckout: false, canManage: false });
    expect(await post(g, 'horsListe', '/api/billing/checkout')).toMatchObject({ status: 403, json: { code: 'not_available' } });
    expect(g.stripe!.customers.size).toBe(0);
  });

  it('compte en attente ou suspendu : ni souscription ni application, mais état et portail restent joignables', async () => {
    const g = await startGate();
    for (const who of ['pending', 'suspended'] as Who[]) {
      expect((await post(g, who, '/api/billing/checkout')).status, who).toBe(403);
      expect((await post(g, who, '/api/billing/sync')).status, who).toBe(403);
      expect((await get(g, who, '/api/billing/status')).json, who).toMatchObject({ available: false, canCheckout: false });
      expect(await post(g, who, '/api/billing/portal'), who).toMatchObject({ status: 409, json: { code: 'no_subscription' } });
      expect((await get(g, who, '/data/index.json')).status, who).toBe(403);
    }
    expect(g.stripe!.sessions.size).toBe(0);
  });
});

describe('propriétaire et modules réservés', () => {
  const OWNER_ONLY = ['/data/forecast.json', '/data/forecast/market_benchmark.json', '/data/lab/experiments.json', '/data/lab/tpvi/index.json', '/data/lab/tpvi-hybrid/research.json'];

  it('un abonnement Pro n\'ouvre aucun module du propriétaire (pronostics, labo paris, laboratoire)', async () => {
    const g = await startGate();
    await subscribe(g, 'alice');
    expect(await planOf(g, 'alice')).toBe('pro');
    for (const p of OWNER_ONLY) expect((await get(g, 'alice', p)).status, p).toBe(403);
    expect((await post(g, 'alice', '/api/ai/betting', { body: '{}' })).status).toBe(403);
    const session = (await get(g, 'alice', '/api/auth/session')).json as { role: string; entitlements: { plan: string; features: Record<string, boolean> } };
    expect(session.role).not.toBe('owner');
    expect(session.entitlements.plan).toBe('pro');
    expect(Object.entries(session.entitlements.features).filter(([k, v]) => k.startsWith('owner.') && v)).toEqual([]);
  });

  it('le propriétaire n\'a besoin d\'aucun abonnement et n\'en souscrit jamais ; la facturation ne lui retire rien', async () => {
    const g = await startGate();
    for (const p of OWNER_ONLY) expect((await get(g, 'owner', p)).status, p).toBe(200);
    expect((await get(g, 'owner', OLD_SEASON)).status).toBe(200);
    expect((await get(g, 'owner', '/api/billing/status')).json).toMatchObject({ available: false, canCheckout: false, canManage: false, subscription: null });
    expect(await post(g, 'owner', '/api/billing/checkout')).toMatchObject({ status: 403, json: { code: 'owner_exempt' } });
    expect(g.stripe!.customers.size).toBe(0);
    // Même un abonnement résilié enregistré à son nom ne change rien à ses droits
    g.store.customerRows.push({ userId: ids.owner, stripeCustomerId: 'cus_fictifProprietaire', livemode: false });
    g.store.subscriptionRows.set('sub_fictifProprietaire', {
      id: 'sub_fictifProprietaire', userId: ids.owner, stripeCustomerId: 'cus_fictifProprietaire', livemode: false, status: 'unpaid', plan: 'pro', priceId: PRICE,
      currentPeriodStart: T0 - MONTH_MS, currentPeriodEnd: T0, cancelAtPeriodEnd: false, cancelAt: null, canceledAt: null, endedAt: null, trialEnd: null, stripeCreatedAt: T0 - MONTH_MS, syncedAt: T0,
    });
    expect(await planOf(g, 'owner')).toBe('owner');
    for (const p of OWNER_ONLY) expect((await get(g, 'owner', p)).status, p).toBe(200);
  });
});

describe('droits de données non confirmés (réglage par défaut du serveur)', () => {
  it('un abonnement Pro ne lève aucune retenue : valeurs de marché, contrats et Recrutement restent retenus', async () => {
    const g = await startGate({ dataRights: [] });
    await subscribe(g, 'alice');
    expect(await planOf(g, 'alice')).toBe('pro');
    for (const [p, feature] of [['/data/market.json', 'market.values'], ['/data/models/transfer.json', 'recruitment.use']]) {
      const res = await get(g, 'alice', p);
      expect(res.status, p).toBe(403);
      expect(res.json, p).toMatchObject({ feature, plan: 'pro', upgrade: null });
    }
    const players = (await get(g, 'alice', '/data/players/2025-26.json')).json as { columns: string[]; rows: unknown[][] };
    const market = players.columns.indexOf('Market value');
    expect(players.rows.length).toBeGreaterThan(0);
    expect(players.rows.every(r => r[market] === null)).toBe(true);
    const session = (await get(g, 'alice', '/api/auth/session')).json as { entitlements: { pending: string[] } };
    expect(session.entitlements.pending).toEqual(['recruitment.use', 'market.values', 'players.bio']);
  });
});

describe('quotas IA et changements de facturation', () => {
  const aiCall = (g: Gate, who: Who) => post(g, who, '/api/scout-report', { body: JSON.stringify({ player: 'Joueur Fictif' }) });
  const day = periodsAt(T0).day.key;
  const month = periodsAt(T0).month.key;
  const used = (g: Gate, who: Who, period: string) => g.usage.counters.get(`${ids[who]}|ai.requests|${period}`) ?? 0;

  it('Pro par abonnement : 20 analyses par jour, puis 429 ; résiliation : Free aussitôt ; réabonnement le même jour : compteur conservé', async () => {
    const g = await startGate();
    expect((await aiCall(g, 'alice')).status).toBe(403);
    const sub = await subscribe(g, 'alice');
    const codes: number[] = [];
    for (let i = 0; i < 21; i++) codes.push((await aiCall(g, 'alice')).status);
    expect(codes.slice(0, 20).every(c => c === 200)).toBe(true);
    expect(codes[20]).toBe(429);
    expect(used(g, 'alice', day)).toBe(20);
    expect(used(g, 'alice', month)).toBe(20);

    // Résiliation immédiate : l'offre Free s'applique dès la requête suivante (cache des droits invalidé)
    g.clock.now += 60_000;
    g.stripe!.update(sub.id, { status: 'canceled', endedAt: g.clock.now });
    await webhook(g, g.stripe!.subscriptionEvent('customer.subscription.deleted', sub));
    const denied = await aiCall(g, 'alice');
    expect(denied.status).toBe(403);
    expect(denied.json).toMatchObject({ code: 'plan_required' });
    expect(used(g, 'alice', day)).toBe(20);

    // Nouvel abonnement le même jour : l'usage déjà compté reste compté
    await subscribe(g, 'alice');
    expect(await planOf(g, 'alice')).toBe('pro');
    expect((await aiCall(g, 'alice')).status).toBe(429);
    expect(used(g, 'alice', day)).toBe(20);
    // Le compte voisin n'est pas touché
    expect(used(g, 'bob', day)).toBe(0);
  });

  it('limite mensuelle de 200 tenue malgré un abonnement neuf', async () => {
    const g = await startGate();
    g.usage.counters.set(`${ids.alice}|ai.requests|${month}`, 199);
    await subscribe(g, 'alice');
    expect((await aiCall(g, 'alice')).status).toBe(200);
    expect((await aiCall(g, 'alice')).status).toBe(429);
    expect(used(g, 'alice', month)).toBe(200);
  });

  it('demandes simultanées d\'un abonné : exactement 20 acceptées', async () => {
    const g = await startGate();
    await subscribe(g, 'alice');
    const results = await Promise.all(Array.from({ length: 40 }, () => aiCall(g, 'alice')));
    expect(results.filter(r => r.status === 200)).toHaveLength(20);
    expect(results.filter(r => r.status === 429)).toHaveLength(20);
    expect(used(g, 'alice', day)).toBe(20);
  });

  it('plafond quotidien global des clients : tenu pour les abonnés', async () => {
    const g = await startGate({ globalAiDailyCap: 3 });
    await subscribe(g, 'alice');
    await subscribe(g, 'bob');
    const codes = [];
    for (const who of ['alice', 'bob', 'alice', 'bob', 'alice'] as Who[]) codes.push((await aiCall(g, who)).status);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    // Le propriétaire n'est pas compté dans le plafond des clients
    expect((await aiCall(g, 'owner')).status).toBe(200);
  });

  it('paiement de renouvellement refusé, délai écoulé : Free, IA refusée sans attendre d\'événement', async () => {
    const g = await startGate();
    const sub = await subscribe(g, 'alice');
    g.clock.now = T0 + MONTH_MS + 3600_000;
    g.stripe!.update(sub.id, { status: 'past_due', periodStart: T0 + MONTH_MS, periodEnd: T0 + 2 * MONTH_MS });
    await webhook(g, g.stripe!.invoiceEvent('invoice.payment_failed', sub));
    expect((await aiCall(g, 'alice')).status).toBe(200);
    g.clock.now = T0 + MONTH_MS + 3 * 24 * 3600_000 + 60_000;
    expect(await planOf(g, 'alice')).toBe('free');
    expect((await aiCall(g, 'alice')).status).toBe(403);
  });
});

describe('compte suspendu ayant un abonnement actif', () => {
  it('l\'abonnement n\'ouvre pas l\'application ; état et portail restent joignables pour résilier', async () => {
    const g = await startGate();
    await subscribe(g, 'alice');
    expect((await get(g, 'alice', OLD_SEASON)).status).toBe(200);
    statusOverride.set(ids.alice, 'suspended');
    expect((await get(g, 'alice', OLD_SEASON)).status).toBe(403);
    expect((await get(g, 'alice', '/data/index.json')).status).toBe(403);
    expect((await post(g, 'alice', '/api/scout-report', { body: '{}' })).status).toBe(403);
    expect((await post(g, 'alice', '/api/billing/checkout')).status).toBe(403);
    expect((await post(g, 'alice', '/api/billing/sync')).status).toBe(403);
    expect((await get(g, 'alice', '/api/billing/status')).json).toMatchObject({ available: false, canCheckout: false, canManage: true, subscription: { status: 'active' } });
    expect((await post(g, 'alice', '/api/billing/portal')).status).toBe(200);
  });
});

describe('facturation désactivée avec des lignes déjà synchronisées', () => {
  it('les abonnements enregistrés ne sont pas lus : l\'offre vient de l\'outil d\'administration seulement', async () => {
    const g = await startGate({ billing: false });
    g.store.customerRows.push({ userId: ids.alice, stripeCustomerId: 'cus_fictifDesactive', livemode: false });
    g.store.subscriptionRows.set('sub_fictifDesactive', {
      id: 'sub_fictifDesactive', userId: ids.alice, stripeCustomerId: 'cus_fictifDesactive', livemode: false, status: 'active', plan: 'pro', priceId: PRICE,
      currentPeriodStart: T0, currentPeriodEnd: T0 + MONTH_MS, cancelAtPeriodEnd: false, cancelAt: null, canceledAt: null, endedAt: null, trialEnd: null, stripeCreatedAt: T0, syncedAt: T0,
    });
    expect(await planOf(g, 'alice')).toBe('free');
    expect((await post(g, 'alice', '/api/scout-report', { body: '{}' })).status).toBe(403);
    expect((await get(g, 'alice', '/api/billing/status')).json).toEqual({ enabled: false });
  });
});

describe('secrets', () => {
  it('aucune réponse ni aucun journal ne porte la clé Stripe, le secret du webhook ou un identifiant Stripe de client', async () => {
    const g = await startGate();
    const sub = await subscribe(g, 'alice');
    await get(g, 'alice', '/api/billing/status');
    await post(g, 'alice', '/api/billing/sync');
    await post(g, 'alice', '/api/billing/portal');
    await get(g, 'alice', '/api/auth/session');
    await webhook(g, g.stripe!.subscriptionEvent('customer.subscription.updated', sub), { signature: 't=1,v1=00' });
    g.stripe!.state.mode = 'auth';
    await post(g, 'alice', '/api/billing/sync');
    await post(g, 'bob', '/api/billing/checkout');
    const everything = [...g.bodies, ...g.logs].join('\n');
    expect(everything).not.toContain(SECRET_KEY);
    expect(everything).not.toContain(WEBHOOK_SECRET);
    expect(everything).not.toMatch(/sk_test_|rk_test_|whsec_|Message fictif|cus_fictif|sub_fictif/);
    expect(g.bodies.length).toBeGreaterThan(8);
  });
});
