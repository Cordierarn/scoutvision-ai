/**
 * Cycle de vie d'un abonnement, de la souscription au retour à l'offre par défaut : vrai SDK Stripe (requêtes,
 * signatures de webhook) contre un faux Stripe local, copie de l'état en mémoire (le vrai Postgres est couvert par
 * store.integration.test.ts). Aucun appel vers Stripe, aucun paiement : comptes et identifiants fictifs.
 */
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { BillingConfig } from '../config';
import { memoryUsageStore } from '../entitlements/usage';
import { resolveEntitlements } from '../entitlements/plans';
import { billingAwareUsageStore } from './entitlements';
import { MONTH_MS, startFakeStripe, type FakeStripe } from './fakeStripe.testutil';
import { PAST_DUE_GRACE_MS, SYNC_LAG_GRACE_MS } from './policy';
import { HANDLED_EVENTS, createBillingService, safeStripeUrl, type BillingSubject } from './service';
import { memoryBillingStore } from './store';
import { GatewayError, SIGNATURE_TOLERANCE_S, createStripeGateway, signPayload, toGatewayError } from './stripeGateway';

const T0 = Date.UTC(2026, 11, 3, 12);
const DAY = 24 * 3600_000;
const SECRET_KEY = 'sk_test_cleFictive0123456789';
const WEBHOOK_SECRET = 'whsec_secretFictif0123456789';
const PRICE = 'price_proFictif';
const ORIGIN = 'https://tessera.exemple.invalid';

interface World {
  clock: { now: number };
  stripe: FakeStripe;
  store: ReturnType<typeof memoryBillingStore>;
  usage: ReturnType<typeof memoryUsageStore>;
  service: ReturnType<typeof createBillingService>;
  logs: string[];
  synced: string[];
  config: BillingConfig;
  subject: (patch?: Partial<BillingSubject>) => BillingSubject;
  /** Offre effective du compte, telle que le garde la calcule */
  plan: (userId: string) => Promise<string>;
  deliver: (event: { payload: string }, opts?: { secret?: string; at?: number; signature?: string }) => Promise<{ status: number; body: Record<string, unknown> }>;
}

const worlds: World[] = [];
afterEach(async () => { await Promise.all(worlds.splice(0).map(w => w.stripe.close())); });

async function world(opts: { testAccounts?: string[]; retries?: number; timeoutMs?: number } = {}): Promise<World & { alice: string; bob: string }> {
  const clock = { now: T0 };
  const alice = randomUUID();
  const bob = randomUUID();
  const stripe = await startFakeStripe(clock);
  stripe.addPrice(PRICE);
  const config: BillingConfig = { mode: 'test', secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET, prices: { pro: PRICE }, publicOrigin: ORIGIN, testAccounts: opts.testAccounts ?? [alice, bob] };
  const store = memoryBillingStore();
  const usage = memoryUsageStore();
  const logs: string[] = [];
  const synced: string[] = [];
  const gateway = createStripeGateway({ secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET, endpoint: stripe.endpoint, maxNetworkRetries: opts.retries ?? 0, timeoutMs: opts.timeoutMs ?? 5000 }, [PRICE]);
  const service = createBillingService({ config, gateway, store, now: () => clock.now, log: m => logs.push(m), onSynced: id => synced.push(id) });
  const rights = billingAwareUsageStore(usage, store, { livemode: false, now: () => clock.now });
  const w = {
    clock, stripe, store, usage, service, logs, synced, config, alice, bob,
    subject: (patch: Partial<BillingSubject> = {}): BillingSubject => ({ userId: alice, owner: false, email: 'alice@exemple.invalid', appAccess: true, plan: 'free', ...patch }),
    plan: async (userId: string) => resolveEntitlements({ owner: false, assignment: await rights.assignment(userId), now: clock.now }).plan,
    deliver: (event: { payload: string }, o: { secret?: string; at?: number; signature?: string } = {}) => service.webhook(
      Buffer.from(event.payload), o.signature ?? signPayload(event.payload, o.secret ?? WEBHOOK_SECRET, Math.floor((o.at ?? clock.now) / 1000)),
    ),
  };
  worlds.push(w);
  return w;
}

/** Souscription menée à son terme : session créée par le serveur, paiement chez (le faux) Stripe, webhook reçu */
async function subscribe(w: Awaited<ReturnType<typeof world>>, subject = w.subject()) {
  const out = await w.service.checkout(subject);
  if (out.ok === false) throw new Error(`souscription refusée : ${out.code}`);
  const sub = w.stripe.completeCheckout(w.stripe.lastSessionId());
  expect((await w.deliver(w.stripe.subscriptionEvent('customer.subscription.created', sub))).status).toBe(200);
  return sub;
}

describe('souscription (Stripe Checkout)', () => {
  it('première souscription : session créée par le serveur, pour le client du compte, au prix du serveur', async () => {
    const w = await world();
    const out = await w.service.checkout(w.subject());
    expect(out).toEqual({ ok: true, value: { url: expect.stringMatching(/^https:\/\/checkout\.stripe\.com\/c\/pay\/cs_test_/) } });

    const created = w.stripe.requests.find(r => r.method === 'POST' && r.path === '/v1/checkout/sessions')!;
    const customer = w.store.customerRows[0];
    expect(customer).toMatchObject({ userId: w.alice, livemode: false });
    expect(created.body).toMatchObject({
      mode: 'subscription', customer: customer.stripeCustomerId, client_reference_id: w.alice, 'line_items[0][price]': PRICE, 'line_items[0][quantity]': '1',
      success_url: `${ORIGIN}/compte?paiement=succes`, cancel_url: `${ORIGIN}/compte?paiement=annule`, 'metadata[tessera_user_id]': w.alice,
    });
    expect(created.idempotencyKey).toBe(`tessera:checkout:${w.alice}:${PRICE}:${Math.floor(T0 / 60_000)}`);
    // Clé secrète : dans l'en-tête d'autorisation vers Stripe seulement ; version de l'API fixée par le code
    expect(created.authorization).toBe(`Bearer ${SECRET_KEY}`);
    expect(created.stripeVersion).toBe('2026-11-18.endive');
    const customerRequest = w.stripe.requests.find(r => r.path === '/v1/customers')!;
    expect(customerRequest.body).toMatchObject({ email: 'alice@exemple.invalid', 'metadata[tessera_user_id]': w.alice });
    expect(customerRequest.idempotencyKey).toBe(`tessera:customer:${w.alice}`);
    // Tant qu'aucun paiement n'est vérifié, le compte reste sur l'offre par défaut
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('paiement réussi : Free → Pro seulement après le webhook vérifié et la lecture de l\'état chez Stripe', async () => {
    const w = await world();
    await w.service.checkout(w.subject());
    const sub = w.stripe.completeCheckout(w.stripe.lastSessionId());
    expect(await w.plan(w.alice)).toBe('free');
    const result = await w.deliver(w.stripe.sessionEvent('checkout.session.completed', w.stripe.sessions.get(w.stripe.lastSessionId())!));
    expect(result).toEqual({ status: 200, body: { received: true } });
    expect(await w.plan(w.alice)).toBe('pro');
    expect(w.synced).toContain(w.alice);
    expect(w.store.subscriptionRows.get(sub.id)).toMatchObject({ userId: w.alice, status: 'active', plan: 'pro', priceId: PRICE, currentPeriodEnd: T0 + MONTH_MS, livemode: false });
    // L'autre compte n'a rien gagné
    expect(await w.plan(w.bob)).toBe('free');
  });

  it('session terminée sans paiement abouti : l\'abonnement incomplet n\'ouvre aucun droit, puis expire', async () => {
    const w = await world();
    await w.service.checkout(w.subject());
    const sub = w.stripe.completeCheckout(w.stripe.lastSessionId(), { status: 'incomplete' });
    await w.deliver(w.stripe.sessionEvent('checkout.session.completed', w.stripe.sessions.get(w.stripe.lastSessionId())!));
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('incomplete');
    expect(await w.plan(w.alice)).toBe('free');
    w.stripe.update(sub.id, { status: 'incomplete_expired', endedAt: T0 + DAY });
    w.clock.now = T0 + DAY;
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.updated', sub));
    expect(await w.plan(w.alice)).toBe('free');
    // Une nouvelle souscription redevient possible
    expect((await w.service.status(w.subject())).ok && (await w.service.status(w.subject()) as { value: { canCheckout: boolean } }).value.canCheckout).toBe(true);
  });

  it('le navigateur ne choisit ni le prix, ni l\'offre, ni le client : seuls le compte vérifié et le réglage du serveur comptent', async () => {
    const w = await world();
    const forged = { ...w.subject(), priceId: 'price_gratuit', stripeCustomerId: 'cus_dunAutre', plan: 'free', owner: false } as BillingSubject;
    await w.service.checkout(forged);
    const created = w.stripe.requests.find(r => r.method === 'POST' && r.path === '/v1/checkout/sessions')!;
    expect(created.body['line_items[0][price]']).toBe(PRICE);
    expect(created.body.customer).toBe(w.store.customerRows[0].stripeCustomerId);
  });

  it('abonnement en double : refusé, même si la copie locale ne le connaît pas encore (événement manqué)', async () => {
    const w = await world();
    await w.service.checkout(w.subject());
    w.stripe.completeCheckout(w.stripe.lastSessionId());
    // Aucun webhook reçu : la copie locale est vide, mais l'état est relu chez Stripe avant toute nouvelle session
    expect(w.store.subscriptionRows.size).toBe(0);
    w.clock.now += 5 * 60_000;
    const second = await w.service.checkout(w.subject());
    expect(second).toMatchObject({ ok: false, status: 409, code: 'already_subscribed' });
    expect(w.stripe.sessions.size).toBe(1);
    expect(await w.plan(w.alice)).toBe('pro');
  });

  it('double clic et demandes simultanées : une seule session de paiement, un seul client Stripe', async () => {
    const w = await world();
    const results = await Promise.all([1, 2, 3, 4].map(() => w.service.checkout(w.subject())));
    expect(new Set(results.map(r => (r.ok === true ? r.value.url : r.code))).size).toBe(1);
    expect(w.stripe.sessions.size).toBe(1);
    expect(w.stripe.customers.size).toBe(1);
    // Plus tard, la session encore ouverte est réutilisée plutôt que doublée
    w.clock.now += 3 * 60_000;
    const later = await w.service.checkout(w.subject());
    expect(later.ok && later.value.url).toBe(results[0].ok && results[0].value.url);
    expect(w.stripe.sessions.size).toBe(1);
  });

  it('compte non autorisé, propriétaire, compte sans accès, offre déjà attribuée : aucune session', async () => {
    const w = await world();
    const stranger = randomUUID();
    expect(await w.service.checkout(w.subject({ userId: stranger }))).toMatchObject({ ok: false, status: 403, code: 'not_available' });
    expect(await w.service.checkout(w.subject({ owner: true }))).toMatchObject({ ok: false, status: 403, code: 'owner_exempt' });
    expect(await w.service.checkout(w.subject({ appAccess: false }))).toMatchObject({ ok: false, status: 403, code: 'not_available' });
    expect(await w.service.checkout(w.subject({ plan: 'pro' }))).toMatchObject({ ok: false, status: 409, code: 'already_entitled' });
    expect(w.stripe.sessions.size).toBe(0);
    // Liste des comptes autorisés vide : la souscription n'est ouverte à personne
    const closed = await world({ testAccounts: [] });
    expect(await closed.service.checkout(closed.subject())).toMatchObject({ ok: false, status: 403, code: 'not_available' });
    expect(closed.stripe.requests).toHaveLength(0);
  });

  it('demandes répétées : limitées par compte', async () => {
    const w = await world();
    w.stripe.state.mode = 'down';
    const codes: string[] = [];
    for (let i = 0; i < 8; i++) { const r = await w.service.checkout(w.subject()); codes.push(r.ok === true ? 'ok' : r.code); }
    expect(codes.slice(0, 6).every(c => c === 'billing_unavailable')).toBe(true);
    expect(codes.slice(6)).toEqual(['rate_limited', 'rate_limited']);
  });

  it('adresse de redirection : https et hôte Stripe attendu, rien d\'autre', async () => {
    expect(safeStripeUrl('https://checkout.stripe.com/c/pay/cs_test_1', 'checkout.stripe.com')).toBe('https://checkout.stripe.com/c/pay/cs_test_1');
    for (const bad of ['http://checkout.stripe.com/c', 'https://checkout.stripe.com.exemple.invalid/c', 'https://exemple.invalid/?u=checkout.stripe.com', 'https://user:pass@checkout.stripe.com/c', 'javascript:alert(1)', '//checkout.stripe.com', '']) {
      expect(safeStripeUrl(bad, 'checkout.stripe.com'), bad).toBeNull();
    }
    const w = await world();
    w.stripe.state.checkoutUrl = id => `https://paiement.exemple.invalid/${id}`;
    expect(await w.service.checkout(w.subject())).toMatchObject({ ok: false, status: 503, code: 'billing_unavailable' });
  });
});

describe('version de l\'API Stripe', () => {
  it('écrite dans le code et envoyée par chaque appel, quelle que soit la version du SDK installé', async () => {
    const w = await world();
    const gateway = createStripeGateway({ secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET, endpoint: w.stripe.endpoint, maxNetworkRetries: 0 }, [PRICE]);
    const customer = await gateway.createCustomer({ userId: w.alice, email: null });
    await gateway.listSubscriptions(customer.id);
    await gateway.openCheckoutSession(customer.id, PRICE);
    await gateway.createCheckoutSession({ userId: w.alice, customerId: customer.id, priceId: PRICE, successUrl: `${ORIGIN}/compte`, cancelUrl: `${ORIGIN}/compte`, idempotencyKey: 'version' });
    await gateway.createPortalSession({ customerId: customer.id, returnUrl: `${ORIGIN}/compte` });
    await gateway.price(PRICE);
    expect(w.stripe.requests).toHaveLength(6);
    // Valeur écrite en toutes lettres : la changer doit être un choix, jamais l'effet d'une mise à jour de dépendance
    expect([...new Set(w.stripe.requests.map(r => r.stripeVersion))]).toEqual(['2026-11-18.endive']);
  });
});

describe('cycle de vie de l\'abonnement', () => {
  it('renouvellement : la période avance, les droits suivent', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.clock.now = T0 + MONTH_MS + 3600_000;
    // Avant l'événement de renouvellement : le délai de synchronisation garde l'offre ouverte
    expect(await w.plan(w.alice)).toBe('pro');
    w.stripe.update(sub.id, { periodStart: T0 + MONTH_MS, periodEnd: T0 + 2 * MONTH_MS });
    await w.deliver(w.stripe.invoiceEvent('invoice.paid', sub));
    expect(w.store.subscriptionRows.get(sub.id)?.currentPeriodEnd).toBe(T0 + 2 * MONTH_MS);
    w.clock.now = T0 + MONTH_MS + 20 * DAY;
    expect(await w.plan(w.alice)).toBe('pro');
  });

  it('paiement de renouvellement refusé : Pro pendant le délai de grâce, puis Free ; régularisé : Pro de nouveau', async () => {
    const w = await world();
    const sub = await subscribe(w);
    const renewal = T0 + MONTH_MS;
    w.clock.now = renewal + 3600_000;
    w.stripe.update(sub.id, { status: 'past_due', periodStart: renewal, periodEnd: renewal + MONTH_MS });
    await w.deliver(w.stripe.invoiceEvent('invoice.payment_failed', sub));
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('past_due');
    expect(await w.plan(w.alice)).toBe('pro');
    w.clock.now = renewal + PAST_DUE_GRACE_MS - 1000;
    expect(await w.plan(w.alice)).toBe('pro');
    // Délai écoulé, sans aucun nouvel événement : les droits tombent d'eux-mêmes
    w.clock.now = renewal + PAST_DUE_GRACE_MS + 1000;
    expect(await w.plan(w.alice)).toBe('free');
    // Stripe abandonne : unpaid, toujours Free
    w.stripe.update(sub.id, { status: 'unpaid' });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.updated', sub));
    expect(await w.plan(w.alice)).toBe('free');
    // Le client met sa carte à jour : paiement régularisé
    w.stripe.update(sub.id, { status: 'active' });
    await w.deliver(w.stripe.invoiceEvent('invoice.paid', sub));
    expect(await w.plan(w.alice)).toBe('pro');
  });

  it('résiliation en fin de période : Pro jusqu\'à l\'échéance, puis Free', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.clock.now = T0 + 5 * DAY;
    w.stripe.update(sub.id, { cancelAtPeriodEnd: true, cancelAt: T0 + MONTH_MS, canceledAt: w.clock.now });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.updated', sub));
    expect(await w.plan(w.alice)).toBe('pro');
    const view = await w.service.status(w.subject({ plan: 'pro' }));
    expect(view.ok && view.value.subscription).toMatchObject({ status: 'active', cancelAtPeriodEnd: true, cancelAt: new Date(T0 + MONTH_MS).toISOString(), access: true, accessUntil: new Date(T0 + MONTH_MS).toISOString() });
    // À l'échéance, sans attendre l'événement : plus aucun droit (pas de délai pour une résiliation programmée)
    w.clock.now = T0 + MONTH_MS + 1000;
    expect(await w.plan(w.alice)).toBe('free');
    w.stripe.update(sub.id, { status: 'canceled', endedAt: T0 + MONTH_MS });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.deleted', sub));
    expect(w.store.subscriptionRows.get(sub.id)).toMatchObject({ status: 'canceled', endedAt: T0 + MONTH_MS });
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('résiliation immédiate : Pro → Free dès l\'événement', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.clock.now = T0 + 2 * DAY;
    w.stripe.update(sub.id, { status: 'canceled', canceledAt: w.clock.now, endedAt: w.clock.now });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.deleted', sub));
    expect(await w.plan(w.alice)).toBe('free');
    // Le compte peut souscrire de nouveau
    const again = await w.service.checkout(w.subject());
    expect(again.ok).toBe(true);
  });

  it('abonnement expiré sans aucun événement reçu : retour à Free par la règle, puis rapprochement', async () => {
    const w = await world();
    const sub = await subscribe(w);
    // Chez Stripe l'abonnement s'est terminé ; aucun webhook n'arrive jamais
    w.stripe.update(sub.id, { status: 'canceled', endedAt: T0 + MONTH_MS });
    w.clock.now = T0 + MONTH_MS + SYNC_LAG_GRACE_MS - 1000;
    expect(await w.plan(w.alice)).toBe('pro');
    w.clock.now = T0 + MONTH_MS + SYNC_LAG_GRACE_MS + 1000;
    expect(await w.plan(w.alice)).toBe('free');
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('active');
    expect(await w.service.reconcile('stale')).toEqual({ checked: 1, failed: 0 });
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('canceled');
    expect(await w.service.reconcile('stale')).toEqual({ checked: 0, failed: 0 });
  });

  it('pause, prix inconnu du serveur, statut inconnu : aucun droit', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.stripe.update(sub.id, { status: 'paused' });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.paused', sub));
    expect(await w.plan(w.alice)).toBe('free');
    w.stripe.update(sub.id, { status: 'active' });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.resumed', sub));
    expect(await w.plan(w.alice)).toBe('pro');
    // Changement vers un prix que le serveur ne connaît pas (offre future, erreur de réglage) : pas de droits devinés
    w.stripe.update(sub.id, { price: 'price_offreInconnue' });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.updated', sub));
    expect(w.store.subscriptionRows.get(sub.id)).toMatchObject({ plan: null, priceId: 'price_offreInconnue' });
    expect(await w.plan(w.alice)).toBe('free');
    w.stripe.update(sub.id, { price: PRICE, status: 'statut_futur' });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.updated', sub));
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('période d\'essai : Pro jusqu\'à la fin de l\'essai', async () => {
    const w = await world();
    await w.service.checkout(w.subject());
    const sub = w.stripe.completeCheckout(w.stripe.lastSessionId(), { status: 'trialing', periodEnd: T0 + 7 * DAY, trialEnd: T0 + 7 * DAY });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.created', sub));
    expect(await w.plan(w.alice)).toBe('pro');
    w.clock.now = T0 + 7 * DAY + SYNC_LAG_GRACE_MS + 1;
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('attribution manuelle et abonnement : l\'un ne retire rien à l\'autre', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.usage.assignments.set(w.alice, { plan: 'pro', validUntil: T0 - DAY });
    expect(await w.plan(w.alice)).toBe('pro');
    w.stripe.update(sub.id, { status: 'canceled', endedAt: T0 });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.deleted', sub));
    expect(await w.plan(w.alice)).toBe('free');
    w.usage.assignments.set(w.alice, { plan: 'pro', validUntil: null });
    expect(await w.plan(w.alice)).toBe('pro');
  });

  it('client supprimé chez Stripe : ses abonnements sont clos', async () => {
    const w = await world();
    const sub = await subscribe(w);
    const customer = w.store.customerRows[0];
    w.stripe.customers.get(customer.stripeCustomerId)!.deleted = true;
    w.clock.now += 60_000;
    await w.deliver(w.stripe.event('customer.deleted', { id: customer.stripeCustomerId, object: 'customer' }));
    expect(w.store.subscriptionRows.get(sub.id)).toMatchObject({ status: 'canceled' });
    expect(await w.plan(w.alice)).toBe('free');
  });
});

describe('webhooks', () => {
  it('signature absente, fausse, d\'un autre secret, corps modifié : refusés sans rien écrire', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.stripe.update(sub.id, { status: 'canceled', endedAt: T0 });
    const event = w.stripe.subscriptionEvent('customer.subscription.deleted', sub);
    const before = w.store.events.size;
    expect(await w.service.webhook(Buffer.from(event.payload), undefined)).toEqual({ status: 400, body: { error: 'Signature manquante.' } });
    expect((await w.deliver(event, { signature: 't=1,v1=00' })).status).toBe(400);
    expect((await w.deliver(event, { signature: 'nimporte quoi' })).status).toBe(400);
    expect((await w.deliver(event, { secret: 'whsec_unAutreSecret0123456789' })).status).toBe(400);
    const signature = signPayload(event.payload, WEBHOOK_SECRET, Math.floor(T0 / 1000));
    expect((await w.service.webhook(Buffer.from(event.payload.replace('canceled', 'active')), signature)).status).toBe(400);
    expect((await w.service.webhook(Buffer.from('pas du json'), signPayload('autre chose', WEBHOOK_SECRET, Math.floor(T0 / 1000)))).status).toBe(400);
    expect(w.store.events.size).toBe(before);
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('active');
    expect(await w.plan(w.alice)).toBe('pro');
  });

  it('rejeu d\'un événement ancien : refusé au-delà de la tolérance de cinq minutes', async () => {
    const w = await world();
    const sub = await subscribe(w);
    const event = w.stripe.subscriptionEvent('customer.subscription.updated', sub);
    const signedAt = T0;
    w.clock.now = T0 + (SIGNATURE_TOLERANCE_S - 5) * 1000;
    expect((await w.deliver(event, { at: signedAt })).status).toBe(200);
    const late = w.stripe.subscriptionEvent('customer.subscription.updated', sub);
    w.clock.now = T0 + (SIGNATURE_TOLERANCE_S + 5) * 1000;
    expect((await w.deliver(late, { at: signedAt })).status).toBe(400);
    expect(w.store.events.has(late.id)).toBe(false);
  });

  it('événement en double : traité une fois, la seconde remise ne relit rien', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.stripe.update(sub.id, { cancelAtPeriodEnd: true });
    const event = w.stripe.subscriptionEvent('customer.subscription.updated', sub);
    expect(await w.deliver(event)).toEqual({ status: 200, body: { received: true } });
    const reads = w.stripe.requests.filter(r => r.path === '/v1/subscriptions').length;
    for (let i = 0; i < 3; i++) expect(await w.deliver(event)).toEqual({ status: 200, body: { received: true, duplicate: true } });
    expect(w.stripe.requests.filter(r => r.path === '/v1/subscriptions').length).toBe(reads);
    expect(w.store.events.get(event.id)).toMatchObject({ status: 'processed', attempts: 1 });
  });

  it('événements dans le désordre : l\'état final est celui de Stripe, quel que soit l\'ordre d\'arrivée', async () => {
    const w = await world();
    const sub = await subscribe(w);
    // Chez Stripe : mise à jour (résiliation programmée) puis suppression. Les deux événements portent l'état de leur époque.
    w.stripe.update(sub.id, { cancelAtPeriodEnd: true });
    const updated = w.stripe.subscriptionEvent('customer.subscription.updated', sub);
    w.stripe.update(sub.id, { status: 'canceled', endedAt: T0 + 60_000 });
    const deleted = w.stripe.subscriptionEvent('customer.subscription.deleted', sub);
    w.clock.now = T0 + 120_000;
    // Arrivée inversée : la suppression d'abord, la mise à jour (qui disait « actif ») ensuite
    expect((await w.deliver(deleted)).status).toBe(200);
    expect(await w.plan(w.alice)).toBe('free');
    expect((await w.deliver(updated)).status).toBe(200);
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('canceled');
    expect(await w.plan(w.alice)).toBe('free');
    // Et la création rejouée après coup ne ressuscite rien non plus
    const created = w.stripe.event('customer.subscription.created', { id: sub.id, object: 'subscription', customer: sub.customer, status: 'active' });
    await w.deliver(created);
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('remises simultanées de plusieurs événements : état cohérent', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.stripe.update(sub.id, { status: 'past_due', periodStart: T0 - 4 * DAY });
    const events = ['customer.subscription.updated', 'invoice.payment_failed', 'invoice.payment_action_required', 'customer.subscription.updated'].map(type => (
      type.startsWith('invoice') ? w.stripe.invoiceEvent(type, sub) : w.stripe.subscriptionEvent(type, sub)));
    const results = await Promise.all(events.map(e => w.deliver(e)));
    expect(results.map(r => r.status)).toEqual([200, 200, 200, 200]);
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('past_due');
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('webhook manquant : le retour de paiement relit l\'état chez Stripe', async () => {
    const w = await world();
    await w.service.checkout(w.subject());
    w.stripe.completeCheckout(w.stripe.lastSessionId());
    expect(await w.plan(w.alice)).toBe('free');
    const out = await w.service.refresh(w.subject());
    expect(out.ok && out.value.subscription).toMatchObject({ status: 'active', statusLabel: 'Actif', plan: 'pro', planLabel: 'Pro', access: true });
    expect(await w.plan(w.alice)).toBe('pro');
  });

  it('l\'indicateur de retour (?paiement=succes) n\'est jamais une preuve : sans abonnement chez Stripe, rien ne change', async () => {
    const w = await world();
    await w.service.checkout(w.subject());
    const out = await w.service.refresh(w.subject());
    expect(out.ok && out.value.subscription).toBeNull();
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('événement d\'un client inconnu : écarté, jamais rattaché à un compte d\'après les métadonnées', async () => {
    const w = await world();
    const event = w.stripe.event('customer.subscription.created', {
      id: 'sub_forge000001', object: 'subscription', customer: 'cus_inconnu000001', status: 'active', metadata: { tessera_user_id: w.alice },
    });
    expect(await w.deliver(event)).toEqual({ status: 200, body: { received: true, ignored: true } });
    expect(w.store.customerRows).toHaveLength(0);
    expect(await w.plan(w.alice)).toBe('free');
    expect(w.store.events.get(event.id)).toMatchObject({ status: 'ignored', errorCode: 'client_inconnu' });
  });

  it('événement en mode réel : refusé, même correctement signé', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.stripe.update(sub.id, { status: 'canceled', endedAt: T0 });
    const event = w.stripe.subscriptionEvent('customer.subscription.deleted', sub, { livemode: true });
    expect(await w.deliver(event)).toEqual({ status: 400, body: { error: 'Mode non accepté.' } });
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('active');
    expect(w.logs.join(' ')).toContain('mode réel refusé');
  });

  it('abonnement en mode réel renvoyé par Stripe : jamais enregistré, aucun droit', async () => {
    const w = await world();
    await w.service.checkout(w.subject());
    const sub = w.stripe.completeCheckout(w.stripe.lastSessionId(), { livemode: true });
    await w.deliver(w.stripe.sessionEvent('checkout.session.completed', w.stripe.sessions.get(w.stripe.lastSessionId())!));
    expect(w.store.subscriptionRows.has(sub.id)).toBe(false);
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('type non géré ou sans client : accusé de réception, aucun effet', async () => {
    const w = await world();
    const a = w.stripe.event('product.updated', { id: 'prod_fictif', object: 'product' });
    const b = w.stripe.event('invoice.paid', { id: 'in_sansClient', object: 'invoice' });
    expect(await w.deliver(a)).toEqual({ status: 200, body: { received: true, ignored: true } });
    expect(await w.deliver(b)).toEqual({ status: 200, body: { received: true, ignored: true } });
    expect(w.stripe.requests).toHaveLength(0);
    expect(HANDLED_EVENTS).toEqual(expect.arrayContaining(['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'invoice.paid', 'invoice.payment_failed']));
  });
});

describe('pannes', () => {
  it('Stripe indisponible pendant un webhook : 503 pour que Stripe renvoie l\'événement, repris ensuite', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.stripe.update(sub.id, { status: 'canceled', endedAt: T0 });
    const event = w.stripe.subscriptionEvent('customer.subscription.deleted', sub);
    for (const mode of ['down', 'drop', 'rate'] as const) {
      w.stripe.state.mode = mode;
      expect((await w.deliver(event)).status, mode).toBe(503);
    }
    expect(w.store.events.get(event.id)).toMatchObject({ status: 'failed', errorCode: 'stripe_unavailable' });
    // Aucun droit accordé ni retiré sur la foi d'un événement non vérifié chez Stripe
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('active');
    w.stripe.state.mode = 'ok';
    expect(await w.deliver(event)).toEqual({ status: 200, body: { received: true } });
    expect(w.store.events.get(event.id)).toMatchObject({ status: 'processed', attempts: 4, errorCode: null });
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('Stripe indisponible : souscription, portail et synchronisation échouent proprement, sans message brut ni secret', async () => {
    const w = await world();
    await subscribe(w);
    for (const mode of ['down', 'auth', 'drop'] as const) {
      w.stripe.state.mode = mode;
      expect(await w.service.checkout(w.subject({ userId: w.bob, email: 'bob@exemple.invalid' })), mode).toMatchObject({ ok: false, status: 503, code: 'billing_unavailable' });
      expect(await w.service.portal(w.subject()), mode).toMatchObject({ ok: false, status: 503, code: 'billing_unavailable' });
      expect(await w.service.refresh(w.subject()), mode).toMatchObject({ ok: false, status: 503, code: 'billing_unavailable' });
    }
    // L'état déjà synchronisé reste lisible et les droits acquis restent bornés par la règle
    const view = await w.service.status(w.subject({ plan: 'pro' }));
    expect(view.ok && view.value.subscription?.status).toBe('active');
    expect(await w.plan(w.alice)).toBe('pro');
    const journal = w.logs.join('\n');
    expect(journal).toContain('Stripe unavailable');
    expect(journal).toContain('Stripe auth');
    expect(journal).not.toMatch(/sk_test_|whsec_|Message fictif|exemple\.invalid/);
  });

  it('Stripe ne répond pas : délai borné, erreur à réessayer', async () => {
    const w = await world({ timeoutMs: 150 });
    w.stripe.state.mode = 'hang';
    const started = Date.now();
    expect(await w.service.checkout(w.subject())).toMatchObject({ ok: false, status: 503 });
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('panne passagère de Stripe : nouvelle tentative du SDK avec la même clé d\'idempotence', async () => {
    const w = await world({ retries: 1 });
    w.stripe.state.failNext = 1;
    const out = await w.service.checkout(w.subject());
    expect(out.ok).toBe(true);
    const attempts = w.stripe.requests.filter(r => r.path === '/v1/customers');
    expect(attempts).toHaveLength(2);
    expect(attempts[0].idempotencyKey).toBe(attempts[1].idempotencyKey);
    expect(w.stripe.customers.size).toBe(1);
  });

  it('base indisponible : webhook en 503 (Stripe renverra), demandes en 503, aucun droit inventé', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.stripe.update(sub.id, { status: 'canceled', endedAt: T0 });
    const event = w.stripe.subscriptionEvent('customer.subscription.deleted', sub);
    w.store.fail = true;
    expect((await w.deliver(event)).status).toBe(503);
    expect(await w.service.checkout(w.subject())).toMatchObject({ ok: false, status: 503, code: 'billing_unavailable' });
    expect(await w.service.portal(w.subject())).toMatchObject({ ok: false, status: 503 });
    expect(await w.service.status(w.subject())).toMatchObject({ ok: false, status: 503 });
    expect(await w.service.reconcile('all')).toEqual({ checked: 0, failed: 1 });
    await expect(w.plan(w.alice)).rejects.toThrow();
    w.store.fail = false;
    expect((await w.deliver(event)).status).toBe(200);
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('base en panne au milieu d\'un traitement : l\'événement reste à reprendre', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.stripe.update(sub.id, { status: 'canceled', endedAt: T0 });
    const event = w.stripe.subscriptionEvent('customer.subscription.deleted', sub);
    const applySync = w.store.applySync;
    w.store.applySync = async () => { throw Object.assign(new Error('connexion perdue'), { code: 'CONNECTION_CLOSED' }); };
    expect((await w.deliver(event)).status).toBe(503);
    expect(w.store.events.get(event.id)?.status).toBe('failed');
    w.store.applySync = applySync;
    expect((await w.deliver(event)).status).toBe(200);
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('canceled');
  });

  it('rapprochement complet : un client en échec n\'arrête pas les autres', async () => {
    const w = await world();
    await subscribe(w);
    await subscribe(w, w.subject({ userId: w.bob, email: 'bob@exemple.invalid' }));
    expect(await w.service.reconcile('all')).toEqual({ checked: 2, failed: 0 });
    w.stripe.state.mode = 'down';
    expect(await w.service.reconcile('all')).toEqual({ checked: 2, failed: 2 });
  });

  it('erreurs du SDK ramenées à trois cas, sans message', () => {
    expect(toGatewayError({ type: 'StripeAuthenticationError', message: 'clé sk_test_fuite' })).toMatchObject({ kind: 'auth', message: 'Stripe : auth (StripeAuthenticationError)' });
    expect(toGatewayError({ type: 'StripePermissionError' }).kind).toBe('auth');
    expect(toGatewayError({ type: 'StripeInvalidRequestError', code: 'resource_missing' })).toMatchObject({ kind: 'rejected', code: 'resource_missing' });
    expect(toGatewayError({ type: 'StripeCardError', code: 'card_declined' }).kind).toBe('rejected');
    for (const type of ['StripeConnectionError', 'StripeAPIError', 'StripeRateLimitError']) expect(toGatewayError({ type }).kind).toBe('unavailable');
    expect(toGatewayError(new Error('inattendue'))).toMatchObject({ kind: 'unavailable', code: 'inconnue' });
    expect(toGatewayError({ type: 'StripeAPIError', code: 'un code <script> suspect' }).code).toBe('StripeAPIError');
    const same = new GatewayError('auth', 'x');
    expect(toGatewayError(same)).toBe(same);
  });
});

describe('portail client et état du compte', () => {
  it('portail : session créée pour le client du compte de la session, adresse de retour du serveur', async () => {
    const w = await world();
    await subscribe(w);
    await subscribe(w, w.subject({ userId: w.bob, email: 'bob@exemple.invalid' }));
    const [aliceCustomer, bobCustomer] = [w.store.customerRows.find(c => c.userId === w.alice)!, w.store.customerRows.find(c => c.userId === w.bob)!];
    // Un identifiant de client glissé dans la demande n'a aucun effet : le sujet ne porte que le compte vérifié
    const out = await w.service.portal({ ...w.subject(), stripeCustomerId: bobCustomer.stripeCustomerId, customer: bobCustomer.stripeCustomerId } as BillingSubject);
    expect(out).toEqual({ ok: true, value: { url: expect.stringMatching(/^https:\/\/billing\.stripe\.com\/p\/session\//) } });
    const request = w.stripe.requests.filter(r => r.path === '/v1/billing_portal/sessions').pop()!;
    expect(request.body).toMatchObject({ customer: aliceCustomer.stripeCustomerId, return_url: `${ORIGIN}/compte`, locale: 'fr' });
    expect(request.body.customer).not.toBe(bobCustomer.stripeCustomerId);
  });

  it('portail : sans client Stripe, rien à gérer ; adresse inattendue refusée ; configuration du serveur transmise', async () => {
    const w = await world();
    expect(await w.service.portal(w.subject())).toMatchObject({ ok: false, status: 409, code: 'no_subscription' });
    expect(w.stripe.requests).toHaveLength(0);
    await subscribe(w);
    w.stripe.state.portalUrl = id => `https://portail.exemple.invalid/${id}`;
    expect(await w.service.portal(w.subject())).toMatchObject({ ok: false, status: 503 });
    w.stripe.state.portalUrl = id => `https://billing.stripe.com/p/session/${id}`;
    w.config.portalConfiguration = 'bpc_fictif';
    await w.service.portal(w.subject());
    expect(w.stripe.requests.filter(r => r.path === '/v1/billing_portal/sessions').pop()!.body.configuration).toBe('bpc_fictif');
  });

  it('portail encore ouvert à un compte qui a perdu l\'accès à l\'application (il doit pouvoir résilier)', async () => {
    const w = await world();
    await subscribe(w);
    expect((await w.service.portal(w.subject({ appAccess: false }))).ok).toBe(true);
    const view = await w.service.status(w.subject({ appAccess: false, plan: null }));
    expect(view.ok && view.value).toMatchObject({ available: false, canCheckout: false, canManage: true });
  });

  it('état : offre proposée, prix lu chez Stripe, actions possibles', async () => {
    const w = await world();
    const before = await w.service.status(w.subject());
    expect(before).toEqual({ ok: true, value: {
      enabled: true, mode: 'test', available: true, subscription: null, canCheckout: true, canManage: false,
      offer: { plan: 'pro', label: 'Pro', price: { amount: 4900, currency: 'eur', interval: 'month', intervalCount: 1 } },
    } });
    await subscribe(w);
    const after = await w.service.status(w.subject({ plan: 'pro' }));
    expect(after.ok && after.value).toMatchObject({ canCheckout: false, canManage: true, subscription: { status: 'active', access: true, currentPeriodEnd: new Date(T0 + MONTH_MS).toISOString(), cancelAtPeriodEnd: false, cancelAt: null } });
    // La réponse ne porte ni identifiant Stripe, ni secret
    expect(JSON.stringify(after)).not.toMatch(/cus_|sub_|price_|sk_test|whsec/);
  });

  it('état : propriétaire sans abonnement ni souscription ; compte non autorisé informé sans action', async () => {
    const w = await world();
    const owner = await w.service.status(w.subject({ owner: true, plan: 'owner' }));
    expect(owner.ok && owner.value).toMatchObject({ available: false, canCheckout: false, canManage: false, subscription: null });
    expect(w.stripe.requests.filter(r => r.path !== `/v1/prices/${PRICE}`)).toHaveLength(0);
    const stranger = await w.service.status(w.subject({ userId: randomUUID() }));
    expect(stranger.ok && stranger.value).toMatchObject({ available: false, canCheckout: false });
  });

  it('état : un prix réel, inactif ou non récurrent n\'est jamais affiché ; une panne de Stripe ne bloque pas l\'affichage', async () => {
    for (const patch of [{ livemode: true }, { active: false }, { recurring: null }, { unit_amount: null }]) {
      const w = await world();
      w.stripe.addPrice(PRICE, patch);
      const view = await w.service.status(w.subject());
      expect(view.ok && view.value.offer.price, JSON.stringify(patch)).toBeNull();
    }
    const w = await world();
    w.stripe.state.mode = 'down';
    const view = await w.service.status(w.subject());
    expect(view.ok && view.value.offer).toEqual({ plan: 'pro', label: 'Pro', price: null });
  });

  it('état échu consulté : relu chez Stripe, au plus une fois par minute', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.stripe.update(sub.id, { periodStart: T0 + MONTH_MS, periodEnd: T0 + 2 * MONTH_MS });
    w.clock.now = T0 + MONTH_MS + 60_000;
    const reads = () => w.stripe.requests.filter(r => r.path === '/v1/subscriptions').length;
    const before = reads();
    const view = await w.service.status(w.subject({ plan: 'pro' }));
    expect(view.ok && view.value.subscription?.currentPeriodEnd).toBe(new Date(T0 + 2 * MONTH_MS).toISOString());
    expect(reads()).toBe(before + 1);
    await w.service.status(w.subject({ plan: 'pro' }));
    expect(reads()).toBe(before + 1);
  });

  it('une clé qui atteint le mode réel de Stripe : aucun client enregistré, aucune session remise', async () => {
    const w = await world();
    w.stripe.state.livemode = true;
    expect(await w.service.checkout(w.subject())).toMatchObject({ ok: false, status: 503, code: 'billing_unavailable' });
    expect(w.store.customerRows).toHaveLength(0);
    expect(w.stripe.sessions.size).toBe(0);
    expect(w.logs.join(' ')).toContain('mode_reel_refuse');
  });
});

describe('phase 4C : rapprochement, réactivation, propriété des abonnements', () => {
  it('paiement régularisé chez Stripe, événement perdu : relu au rapprochement suivant (une heure), Pro rétabli', async () => {
    const w = await world();
    const sub = await subscribe(w);
    const renewal = T0 + MONTH_MS;
    w.clock.now = renewal + 3600_000;
    w.stripe.update(sub.id, { status: 'past_due', periodStart: renewal, periodEnd: renewal + MONTH_MS });
    await w.deliver(w.stripe.invoiceEvent('invoice.payment_failed', sub));
    w.clock.now = renewal + PAST_DUE_GRACE_MS + 3600_000;
    expect(await w.plan(w.alice)).toBe('free');
    // Le client paie depuis le portail ; l'événement invoice.paid n'arrive jamais
    w.stripe.update(sub.id, { status: 'active' });
    expect(await w.service.reconcile('stale')).toEqual({ checked: 1, failed: 0 });
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('active');
    expect(await w.plan(w.alice)).toBe('pro');
    // Plus rien à relire tant que l'état est sain
    expect(await w.service.reconcile('stale')).toEqual({ checked: 0, failed: 0 });
  });

  it('statut d\'attente relu une fois par heure au plus, pas à chaque rapprochement', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.stripe.update(sub.id, { status: 'unpaid' });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.updated', sub));
    w.clock.now += 30 * 60_000;
    expect(await w.service.reconcile('stale')).toEqual({ checked: 0, failed: 0 });
    w.clock.now += 31 * 60_000;
    expect(await w.service.reconcile('stale')).toEqual({ checked: 1, failed: 0 });
    expect(await w.service.reconcile('stale')).toEqual({ checked: 0, failed: 0 });
  });

  it('authentification du paiement terminée (incomplete → active), événement perdu : la page du compte relit l\'état', async () => {
    const w = await world();
    await w.service.checkout(w.subject());
    const sub = w.stripe.completeCheckout(w.stripe.lastSessionId(), { status: 'incomplete' });
    await w.deliver(w.stripe.sessionEvent('checkout.session.completed', w.stripe.sessions.get(w.stripe.lastSessionId())!));
    expect(await w.plan(w.alice)).toBe('free');
    w.stripe.update(sub.id, { status: 'active' });
    w.clock.now += 2 * 3600_000;
    const view = await w.service.status(w.subject());
    expect(view.ok && view.value.subscription).toMatchObject({ status: 'active', access: true });
    expect(await w.plan(w.alice)).toBe('pro');
  });

  it('résiliation programmée puis annulée par le client : plus de date de fin, Pro au-delà de l\'échéance initiale', async () => {
    const w = await world();
    const sub = await subscribe(w);
    w.stripe.update(sub.id, { cancelAtPeriodEnd: true, cancelAt: T0 + MONTH_MS });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.updated', sub));
    w.clock.now = T0 + 10 * DAY;
    w.stripe.update(sub.id, { cancelAtPeriodEnd: false, cancelAt: null });
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.updated', sub));
    const view = await w.service.status(w.subject({ plan: 'pro' }));
    expect(view.ok && view.value.subscription).toMatchObject({ cancelAtPeriodEnd: false, cancelAt: null, access: true });
    w.stripe.update(sub.id, { periodStart: T0 + MONTH_MS, periodEnd: T0 + 2 * MONTH_MS });
    w.clock.now = T0 + MONTH_MS + 60_000;
    await w.deliver(w.stripe.invoiceEvent('invoice.paid', sub));
    expect(await w.plan(w.alice)).toBe('pro');
  });

  it('réabonnement après expiration : nouvel abonnement, Pro de nouveau ; l\'ancien reste résilié', async () => {
    const w = await world();
    const first = await subscribe(w);
    w.stripe.update(first.id, { status: 'canceled', endedAt: T0 + MONTH_MS });
    w.clock.now = T0 + MONTH_MS + DAY;
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.deleted', first));
    expect(await w.plan(w.alice)).toBe('free');
    const second = await subscribe(w);
    expect(second.id).not.toBe(first.id);
    expect(await w.plan(w.alice)).toBe('pro');
    expect(w.store.subscriptionRows.get(first.id)?.status).toBe('canceled');
    expect(w.store.customerRows).toHaveLength(1);
  });

  it('webhook livré avec plusieurs jours de retard : l\'état actuel est relu, pas celui de l\'événement', async () => {
    const w = await world();
    const sub = await subscribe(w);
    const old = w.stripe.subscriptionEvent('customer.subscription.updated', sub, { created: T0 });
    w.stripe.update(sub.id, { status: 'canceled', endedAt: T0 + DAY });
    w.clock.now = T0 + 4 * DAY;
    // Stripe signe chaque nouvelle tentative au moment de l'envoi
    expect(await w.deliver(old)).toEqual({ status: 200, body: { received: true } });
    expect(w.store.subscriptionRows.get(sub.id)?.status).toBe('canceled');
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('deux abonnements du même client modifiés en même temps : droits d\'après l\'ensemble relu', async () => {
    const w = await world();
    const a = await subscribe(w);
    // Second abonnement créé côté Stripe (Dashboard, autre session) : Stripe ne l'interdit pas par défaut
    w.stripe.subscriptions.set('sub_second000001', { ...a, id: 'sub_second000001', created: T0 + 1000 });
    w.stripe.update(a.id, { status: 'canceled', endedAt: T0 + 1000 });
    w.clock.now = T0 + 2000;
    const second = w.stripe.subscriptions.get('sub_second000001')!;
    await Promise.all([
      w.deliver(w.stripe.subscriptionEvent('customer.subscription.deleted', a)),
      w.deliver(w.stripe.subscriptionEvent('customer.subscription.created', second)),
      w.deliver(w.stripe.subscriptionEvent('customer.subscription.updated', second)),
    ]);
    expect(w.store.subscriptionRows.get(a.id)?.status).toBe('canceled');
    expect(w.store.subscriptionRows.get(second.id)?.status).toBe('active');
    expect(await w.plan(w.alice)).toBe('pro');
    w.stripe.update(second.id, { status: 'canceled', endedAt: T0 + 3000 });
    w.clock.now = T0 + 4000;
    await w.deliver(w.stripe.subscriptionEvent('customer.subscription.deleted', second));
    expect(await w.plan(w.alice)).toBe('free');
  });

  it('événement forgé côté contenu (abonnement de Bob, client d\'Alice, métadonnées de Bob) : rien ne change de compte', async () => {
    const w = await world();
    await subscribe(w);
    const bobSub = await subscribe(w, w.subject({ userId: w.bob, email: 'bob@exemple.invalid' }));
    const alice = w.store.customerRows.find(c => c.userId === w.alice)!;
    w.clock.now += 60_000;
    const event = w.stripe.event('customer.subscription.updated', {
      id: bobSub.id, object: 'subscription', customer: alice.stripeCustomerId, status: 'active', metadata: { tessera_user_id: w.bob },
    });
    // Le contenu de l'événement n'est pas appliqué : seul le client d'Alice est relu, avec ses propres abonnements
    expect((await w.deliver(event)).status).toBe(200);
    expect(w.store.subscriptionRows.get(bobSub.id)).toMatchObject({ userId: w.bob, stripeCustomerId: bobSub.customer, status: 'active' });
    expect([...w.store.subscriptionRows.values()].filter(s => s.userId === w.alice).map(s => s.stripeCustomerId)).toEqual([alice.stripeCustomerId]);
    expect(await w.plan(w.bob)).toBe('pro');
  });

  it('abonnement filtré quand Stripe le rattache à un autre client que celui lu', async () => {
    const w = await world();
    await subscribe(w);
    const customer = w.store.customerRows[0];
    const foreign = { id: 'sub_autre000001', customerId: 'cus_autre000001', status: 'active', priceId: PRICE, currentPeriodStart: T0, currentPeriodEnd: T0 + MONTH_MS,
      cancelAtPeriodEnd: false, cancelAt: null, canceledAt: null, endedAt: null, trialEnd: null, createdAt: T0, livemode: false };
    const gateway = createStripeGateway({ secretKey: SECRET_KEY, webhookSecret: WEBHOOK_SECRET, endpoint: w.stripe.endpoint, maxNetworkRetries: 0 }, [PRICE]);
    const list = gateway.listSubscriptions;
    gateway.listSubscriptions = async id => [...await list(id), foreign];
    const service = createBillingService({ config: w.config, gateway, store: w.store, now: () => w.clock.now, log: m => w.logs.push(m) });
    w.clock.now += 1000;
    const stored = await service.syncCustomer(customer);
    expect(stored.map(s => s.id)).not.toContain('sub_autre000001');
    expect(w.store.subscriptionRows.has('sub_autre000001')).toBe(false);
    expect(w.logs.join(' ')).toContain('autre mode ou autre client');
  });

  it('propriétaire ayant souscrit avant de le devenir : abonnement visible et résiliable, jamais de nouvelle souscription', async () => {
    const w = await world();
    await subscribe(w);
    const owner = w.subject({ owner: true, plan: 'owner' });
    const view = await w.service.status(owner);
    expect(view.ok && view.value).toMatchObject({ available: false, canCheckout: false, canManage: true, subscription: { status: 'active' } });
    expect((await w.service.portal(owner)).ok).toBe(true);
    expect(await w.service.checkout(owner)).toMatchObject({ ok: false, code: 'owner_exempt' });
  });
});
