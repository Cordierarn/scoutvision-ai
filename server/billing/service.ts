/**
 * Tessera - facturation : souscription, portail, webhooks et rapprochement (serveur uniquement)
 *
 *   compte vérifié → serveur Tessera → Stripe Checkout → abonnement Stripe → webhook signé → lecture de l'état
 *   chez Stripe → tessera.billing_* → droits (server/billing/policy.ts) → garde d'accès.
 *
 * Règles :
 * - Stripe est la source de vérité de la facturation ; la base en garde le dernier état lu. Un événement ne porte
 *   aucun état : il déclenche une lecture complète des abonnements du client chez Stripe. Ordre d'arrivée, doublons
 *   et rejeux n'ont donc pas d'effet ; un événement manqué est rattrapé par le rapprochement (retour de paiement,
 *   consultation du compte, tâche périodique, outil d'administration).
 * - Le navigateur ne choisit rien : ni prix, ni offre, ni client Stripe. Le corps des requêtes est ignoré ; le
 *   compte est celui de la session vérifiée, le client Stripe celui que la base lui associe.
 * - Mode essai : tout objet ou événement Stripe marqué `livemode` est refusé ; paiement et portail ne sont ouverts
 *   qu'aux comptes autorisés par le serveur. Le propriétaire ne souscrit jamais : il n'a besoin d'aucune offre.
 * - Un client Stripe inconnu de la base n'est jamais rattaché à un compte à partir de ce que dit Stripe
 *   (métadonnées, e-mail) : l'événement est écarté.
 * - Panne de Stripe ou de la base : la demande échoue (503) ou le webhook répond en erreur pour que Stripe le
 *   renvoie ; aucun droit n'est accordé par défaut. Aucun secret, aucun message brut de Stripe dans les journaux.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';
import type { BillingConfig } from '../config';
import { dbErrorCode } from '../db/client';
import { PLANS, type PlanId } from '../entitlements/plans';
import { createRateLimiter } from '../scoutReport';
import { accessUntil, isStale, isTerminal, statusLabel } from './policy';
import type { BillingCustomer, BillingStore, StoredSubscription } from './store';
import { GatewayError, SignatureError, type BillingGateway, type RemotePrice, type RemoteSubscription } from './stripeGateway';

export const BILLING_API_PREFIX = '/api/billing/';
export const BILLING_WEBHOOK_PATH = '/api/billing/webhook';
/** Corps d'un webhook : au-delà, la requête est refusée avant toute vérification */
export const WEBHOOK_MAX_BYTES = 512 * 1024;
/** Retour de paiement : page du compte, avec un indicateur que le serveur n'interprète jamais comme une preuve */
export const RETURN_PATH = '/compte';

/** Événements qui peuvent changer l'état d'un abonnement : chacun déclenche une lecture chez Stripe */
export const HANDLED_EVENTS: readonly string[] = [
  'checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed',
  'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted',
  'customer.subscription.paused', 'customer.subscription.resumed', 'customer.subscription.pending_update_applied',
  'customer.subscription.pending_update_expired', 'customer.subscription.trial_will_end',
  'invoice.paid', 'invoice.payment_failed', 'invoice.payment_action_required', 'invoice.payment_succeeded', 'invoice.marked_uncollectible', 'invoice.voided',
  'customer.deleted',
];

const CHECKOUT_HOST = 'checkout.stripe.com';
const PORTAL_HOST = 'billing.stripe.com';

/** Compte de la requête, tel que vérifié par le garde (jamais lu dans la requête) */
export interface BillingSubject {
  userId: string;
  owner: boolean;
  email: string;
  /** Accès à l'application (compte actif, adresse confirmée) */
  appAccess: boolean;
  /** Offre effective du compte d'après le garde ; null : inconnue */
  plan: string | null;
}

export interface PublicSubscription {
  status: string;
  statusLabel: string;
  plan: string | null;
  planLabel: string | null;
  /** L'abonnement ouvre-t-il son offre en ce moment ? */
  access: boolean;
  accessUntil: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  cancelAt: string | null;
}

export interface PublicBillingStatus {
  enabled: true;
  mode: 'test';
  /** Souscription ouverte à ce compte */
  available: boolean;
  subscription: PublicSubscription | null;
  canCheckout: boolean;
  canManage: boolean;
  offer: { plan: PlanId; label: string; price: { amount: number; currency: string; interval: string; intervalCount: number } | null };
}

type Outcome<T> = { ok: true; value: T } | { ok: false; status: number; code: string; error: string };

export interface BillingServiceOptions {
  config: BillingConfig;
  gateway: BillingGateway;
  store: BillingStore;
  now?: () => number;
  log?: (message: string) => void;
  /** Droits d'un compte à relire (cache du garde) après une synchronisation */
  onSynced?: (userId: string) => void;
}

const MESSAGES = {
  unavailable: 'Le service de paiement est momentanément indisponible. Réessayez dans un instant.',
  database: 'Facturation momentanément indisponible. Réessayez dans un instant.',
  rate: 'Trop de demandes. Réessayez dans quelques minutes.',
};

const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());

/** Adresse de redirection remise au navigateur : https, hôte Stripe attendu, rien d'autre */
export function safeStripeUrl(value: string, host: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname === host && !url.username && !url.password ? url.toString() : null;
  } catch { return null; }
}

export function createBillingService(opts: BillingServiceOptions) {
  const now = opts.now ?? (() => Date.now());
  const log = opts.log ?? (m => console.warn(m));
  const { config, gateway, store } = opts;
  const livemode = false;
  const planOfPrice = (priceId: string | null): PlanId | null => (priceId !== null && priceId === config.prices.pro ? 'pro' : null);
  const knownPrices = [config.prices.pro];

  const limits = {
    checkout: createRateLimiter(6, 10 * 60_000, now),
    portal: createRateLimiter(12, 10 * 60_000, now),
    sync: createRateLimiter(12, 10 * 60_000, now),
  };
  /** Une seule opération à la fois par clé (compte, client) dans ce processus */
  const chains = new Map<string, Promise<unknown>>();
  function serial<T>(key: string, run: () => Promise<T>): Promise<T> {
    const previous = chains.get(key) ?? Promise.resolve();
    const next = previous.catch(() => {}).then(run);
    const tail = next.catch(() => {});
    chains.set(key, tail);
    void tail.then(() => { if (chains.get(key) === tail) chains.delete(key); });
    return next;
  }
  const lastRefresh = new Map<string, number>();
  let priceCache: { at: number; value: RemotePrice | null } | null = null;

  const eligible = (s: BillingSubject) => !s.owner && s.appAccess && config.testAccounts.includes(s.userId.toLowerCase());

  const failure = (error: unknown, context: string): Outcome<never> => {
    if (error instanceof GatewayError) {
      log(`Facturation : ${context}, Stripe ${error.kind} (${error.code}).`);
      return { ok: false, status: 503, code: 'billing_unavailable', error: MESSAGES.unavailable };
    }
    log(`Facturation : ${context}, base indisponible (${dbErrorCode(error)}).`);
    return { ok: false, status: 503, code: 'billing_unavailable', error: MESSAGES.database };
  };

  const toStored = (customer: BillingCustomer, s: RemoteSubscription, syncedAt: number): StoredSubscription => ({
    id: s.id, userId: customer.userId, stripeCustomerId: customer.stripeCustomerId, livemode: customer.livemode, status: s.status,
    plan: planOfPrice(s.priceId), priceId: s.priceId, currentPeriodStart: s.currentPeriodStart, currentPeriodEnd: s.currentPeriodEnd,
    cancelAtPeriodEnd: s.cancelAtPeriodEnd, cancelAt: s.cancelAt, canceledAt: s.canceledAt, endedAt: s.endedAt, trialEnd: s.trialEnd,
    stripeCreatedAt: s.createdAt, syncedAt,
  });

  /**
   * Lit chez Stripe tous les abonnements du client et remplace la copie locale. Lève en cas de panne (Stripe ou
   * base) : rien n'est alors écrit. Un abonnement d'un autre mode ou d'un autre client n'est jamais enregistré.
   */
  function syncCustomer(customer: BillingCustomer, eventId?: string): Promise<StoredSubscription[]> {
    return serial(`customer:${customer.stripeCustomerId}`, async () => {
      const syncedAt = now();
      const remote = await gateway.listSubscriptions(customer.stripeCustomerId);
      const foreign = remote.filter(s => s.livemode !== customer.livemode || (s.customerId !== '' && s.customerId !== customer.stripeCustomerId));
      if (foreign.length > 0) log(`Facturation : ${foreign.length} abonnement(s) écarté(s) (autre mode ou autre client).`);
      const subscriptions = remote.filter(s => !foreign.includes(s)).map(s => toStored(customer, s, syncedAt));
      await store.applySync({ customer, subscriptions, syncedAt, ...(eventId ? { eventId } : {}) });
      try { opts.onSynced?.(customer.userId); } catch { /* le cache des droits expire de lui-même */ }
      return subscriptions;
    });
  }

  /** Abonnement à montrer : celui qui ouvre des droits, sinon le plus récent non terminé, sinon le plus récent */
  function current(subs: StoredSubscription[], t: number): StoredSubscription | null {
    return subs.find(s => accessUntil(s, t) !== null) ?? subs.find(s => !isTerminal(s.status) && s.endedAt === null) ?? subs[0] ?? null;
  }

  async function price(): Promise<RemotePrice | null> {
    const t = now();
    if (priceCache && t - priceCache.at < (priceCache.value ? 3600_000 : 60_000)) return priceCache.value;
    let value: RemotePrice | null = null;
    try {
      const p = await gateway.price(config.prices.pro);
      // Un prix réel, inactif ou non récurrent n'est jamais affiché comme une offre
      if (!p.livemode && p.active && p.interval && p.unitAmount !== null) value = p;
    } catch { /* affichage du prix seulement : jamais bloquant */ }
    priceCache = { at: t, value };
    return value;
  }

  const describe = (s: StoredSubscription, t: number): PublicSubscription => {
    const until = accessUntil(s, t);
    return {
      status: s.status, statusLabel: statusLabel(s.status), plan: s.plan, planLabel: s.plan && s.plan in PLANS ? PLANS[s.plan as PlanId].label : null,
      access: until !== null, accessUntil: iso(until), currentPeriodEnd: iso(s.currentPeriodEnd),
      cancelAtPeriodEnd: s.cancelAtPeriodEnd, cancelAt: iso(s.cancelAtPeriodEnd ? (s.cancelAt ?? s.currentPeriodEnd) : s.cancelAt),
    };
  };

  async function status(subject: BillingSubject): Promise<Outcome<PublicBillingStatus>> {
    try {
      const t = now();
      // Propriétaire : ne souscrit jamais, mais un abonnement pris avant de le devenir reste visible et résiliable
      const customer = await store.customerOf(subject.userId, livemode);
      let subs = customer ? await store.subscriptionsOf(subject.userId, livemode) : [];
      // État échu (événement manqué) : relu chez Stripe, au plus une fois par minute et par compte ; un échec ne bloque pas l'affichage
      if (customer && subs.some(s => isStale(s, t)) && t - (lastRefresh.get(subject.userId) ?? 0) > 60_000) {
        if (lastRefresh.size > 5000) lastRefresh.clear();
        lastRefresh.set(subject.userId, t);
        try { await syncCustomer(customer); subs = await store.subscriptionsOf(subject.userId, livemode); } catch { /* état local gardé, borné par la règle des droits */ }
      }
      const sub = current(subs, t);
      const open = subs.some(s => !isTerminal(s.status) && s.endedAt === null);
      const available = eligible(subject);
      const p = await price();
      return {
        ok: true,
        value: {
          enabled: true, mode: 'test', available,
          subscription: sub ? describe(sub, t) : null,
          canCheckout: available && !open && subject.plan !== 'pro' && !subject.owner,
          canManage: !!customer,
          offer: { plan: 'pro', label: PLANS.pro.label, price: p ? { amount: p.unitAmount!, currency: p.currency, interval: p.interval!, intervalCount: p.intervalCount ?? 1 } : null },
        },
      };
    } catch (error) { return failure(error, 'état du compte'); }
  }

  /** Client Stripe du compte, créé au besoin ; jamais un client d'un autre mode */
  async function ensureCustomer(subject: BillingSubject): Promise<BillingCustomer> {
    const existing = await store.customerOf(subject.userId, livemode);
    if (existing) return existing;
    const created = await gateway.createCustomer({ userId: subject.userId, email: subject.email });
    if (created.livemode !== livemode) throw new GatewayError('auth', 'mode_reel_refuse');
    return store.saveCustomer({ userId: subject.userId, stripeCustomerId: created.id, livemode });
  }

  function checkout(subject: BillingSubject): Promise<Outcome<{ url: string }>> {
    if (subject.owner) return Promise.resolve({ ok: false, status: 403, code: 'owner_exempt', error: 'Le compte propriétaire n\'a besoin d\'aucun abonnement.' });
    if (!eligible(subject)) return Promise.resolve({ ok: false, status: 403, code: 'not_available', error: 'La souscription n\'est pas encore ouverte pour ce compte.' });
    if (!limits.checkout(subject.userId)) return Promise.resolve({ ok: false, status: 429, code: 'rate_limited', error: MESSAGES.rate });
    return serial(`user:${subject.userId}`, async (): Promise<Outcome<{ url: string }>> => {
      try {
        const customer = await ensureCustomer(subject);
        // État frais lu chez Stripe : un abonnement déjà en cours, même inconnu ici (événement manqué), interdit une seconde souscription
        const subs = await syncCustomer(customer);
        if (subs.some(s => !isTerminal(s.status) && s.endedAt === null)) {
          return { ok: false, status: 409, code: 'already_subscribed', error: 'Ce compte a déjà un abonnement. Gérez-le depuis « Gérer l\'abonnement ».' };
        }
        // Offre déjà ouverte sans abonnement (attribution par l'équipe) : rien à payer
        if (subject.plan === 'pro') return { ok: false, status: 409, code: 'already_entitled', error: `Ce compte dispose déjà de l'offre ${PLANS.pro.label}.` };
        const priceId = config.prices.pro;
        const session = await gateway.openCheckoutSession(customer.stripeCustomerId, priceId) ?? await gateway.createCheckoutSession({
          customerId: customer.stripeCustomerId, userId: subject.userId, priceId,
          successUrl: `${config.publicOrigin}${RETURN_PATH}?paiement=succes`, cancelUrl: `${config.publicOrigin}${RETURN_PATH}?paiement=annule`,
          // Deux demandes dans la même minute (double clic, deux instances du serveur) : la même session
          idempotencyKey: `tessera:checkout:${subject.userId}:${priceId}:${Math.floor(now() / 60_000)}`,
        });
        const url = session.livemode === livemode ? safeStripeUrl(session.url, CHECKOUT_HOST) : null;
        if (!url) { log('Facturation : session de paiement refusée (mode réel ou adresse inattendue).'); return { ok: false, status: 503, code: 'billing_unavailable', error: MESSAGES.unavailable }; }
        return { ok: true, value: { url } };
      } catch (error) { return failure(error, 'souscription'); }
    });
  }

  async function portal(subject: BillingSubject): Promise<Outcome<{ url: string }>> {
    if (!limits.portal(subject.userId)) return { ok: false, status: 429, code: 'rate_limited', error: MESSAGES.rate };
    try {
      // Le client vient de la base, pour le compte de la session : jamais d'un paramètre de la requête
      const customer = await store.customerOf(subject.userId, livemode);
      if (!customer) return { ok: false, status: 409, code: 'no_subscription', error: 'Aucun abonnement à gérer pour ce compte.' };
      const session = await gateway.createPortalSession({
        customerId: customer.stripeCustomerId, returnUrl: `${config.publicOrigin}${RETURN_PATH}`,
        ...(config.portalConfiguration ? { configuration: config.portalConfiguration } : {}),
      });
      const url = session.livemode === livemode ? safeStripeUrl(session.url, PORTAL_HOST) : null;
      if (!url) { log('Facturation : session de portail refusée (mode réel ou adresse inattendue).'); return { ok: false, status: 503, code: 'billing_unavailable', error: MESSAGES.unavailable }; }
      return { ok: true, value: { url } };
    } catch (error) { return failure(error, 'portail'); }
  }

  /** Retour de paiement ou demande du compte : relit l'état chez Stripe sans attendre le webhook */
  async function refresh(subject: BillingSubject): Promise<Outcome<PublicBillingStatus>> {
    if (!limits.sync(subject.userId)) return { ok: false, status: 429, code: 'rate_limited', error: MESSAGES.rate };
    try {
      const customer = await store.customerOf(subject.userId, livemode);
      if (customer) await syncCustomer(customer);
    } catch (error) { return failure(error, 'synchronisation'); }
    return status(subject);
  }

  /** Traite un webhook : statut HTTP à renvoyer à Stripe (2xx : reçu ; 4xx : refusé ; 5xx : à renvoyer) */
  async function webhook(rawBody: Buffer, signature: string | undefined): Promise<{ status: number; body: Record<string, unknown> }> {
    if (!signature) return { status: 400, body: { error: 'Signature manquante.' } };
    let event;
    try { event = gateway.verifyEvent(rawBody, signature, now()); } catch (error) {
      if (!(error instanceof SignatureError)) log('Facturation : webhook illisible.');
      return { status: 400, body: { error: 'Signature invalide.' } };
    }
    if (event.livemode !== livemode) {
      log(`Facturation : événement en mode réel refusé (${event.type}).`);
      return { status: 400, body: { error: 'Mode non accepté.' } };
    }
    let claim;
    try { claim = await store.recordEvent({ id: event.id, type: event.type, livemode: event.livemode, createdAt: event.createdAt, stripeCustomerId: event.customerId }); } catch (error) {
      log(`Facturation : événement non enregistré, base indisponible (${dbErrorCode(error)}).`);
      return { status: 503, body: { error: 'Indisponible.' } };
    }
    if (claim === 'done') return { status: 200, body: { received: true, duplicate: true } };
    try {
      if (!HANDLED_EVENTS.includes(event.type) || !event.customerId) { await store.finishEvent(event.id, 'ignored'); return { status: 200, body: { received: true, ignored: true } }; }
      const customer = await store.customerByStripeId(event.customerId);
      // Client inconnu : jamais rattaché à un compte d'après ce que dit Stripe
      if (!customer || customer.livemode !== livemode) { await store.finishEvent(event.id, 'ignored', 'client_inconnu'); return { status: 200, body: { received: true, ignored: true } }; }
      await syncCustomer(customer, event.id);
      return { status: 200, body: { received: true } };
    } catch (error) {
      const code = error instanceof GatewayError ? `stripe_${error.kind}` : `base_${dbErrorCode(error)}`;
      log(`Facturation : événement ${event.type} non traité (${code}) ; Stripe le renverra.`);
      await store.finishEvent(event.id, 'failed', code).catch(() => {});
      return { status: 503, body: { error: 'Indisponible.' } };
    }
  }

  /** Rapprochement : relit chez Stripe les clients dont l'état est échu (ou tous) ; ne lève jamais */
  async function reconcile(scope: 'stale' | 'all' = 'stale'): Promise<{ checked: number; failed: number }> {
    let checked = 0;
    let failed = 0;
    const run = async (customer: BillingCustomer) => {
      checked += 1;
      try { await syncCustomer(customer); } catch (error) {
        failed += 1;
        log(`Facturation : rapprochement non abouti (${error instanceof GatewayError ? `Stripe ${error.kind}` : `base ${dbErrorCode(error)}`}).`);
      }
    };
    try {
      if (scope === 'stale') { for (const c of await store.staleCustomers(now(), livemode, 200)) await run(c); } else {
        let after: string | undefined;
        for (;;) {
          const page = await store.customers(livemode, 100, after);
          for (const c of page) await run(c);
          if (page.length < 100) break;
          after = page[page.length - 1].userId;
        }
      }
    } catch (error) {
      failed += 1;
      log(`Facturation : rapprochement interrompu, base indisponible (${dbErrorCode(error)}).`);
    }
    return { checked, failed };
  }

  // ============================================
  // HTTP
  // ============================================

  const send = (res: ServerResponse, statusCode: number, body: unknown, headers: Record<string, string> = {}) => {
    res.statusCode = statusCode;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    Object.entries(headers).forEach(([k, v]) => res.setHeader(k, v));
    res.end(JSON.stringify(body));
  };
  function reply<T>(res: ServerResponse, outcome: Outcome<T>) {
    if (outcome.ok === true) return send(res, 200, outcome.value);
    const retry: Record<string, string> = outcome.status === 429 ? { 'Retry-After': '60' } : outcome.status === 503 ? { 'Retry-After': '10' } : {};
    return send(res, outcome.status, { error: outcome.error, code: outcome.code }, retry);
  }

  /** Corps brut d'une requête, borné ; null si la limite est dépassée */
  function rawBody(req: IncomingMessage, limit: number): Promise<Buffer | null> {
    return new Promise(resolve => {
      const declared = Number(req.headers['content-length']);
      if (Number.isFinite(declared) && declared > limit) { req.resume(); return resolve(null); }
      const chunks: Buffer[] = [];
      let size = 0;
      let done = false;
      const finish = (value: Buffer | null) => { if (!done) { done = true; resolve(value); } };
      req.on('data', (chunk: Buffer) => {
        if (done) return;
        size += chunk.length;
        if (size > limit) { finish(null); req.resume(); return; }
        chunks.push(chunk);
      });
      req.on('end', () => finish(Buffer.concat(chunks)));
      req.on('error', () => finish(null));
      req.on('aborted', () => finish(null));
    });
  }

  /** POST /api/billing/webhook : sans session ni contrôle d'origine, authentifié par la signature de Stripe */
  async function handleWebhook(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Méthode non autorisée.' }); }
    const body = await rawBody(req, WEBHOOK_MAX_BYTES);
    if (body === null) return send(res, 413, { error: 'Requête trop volumineuse.' });
    const signature = req.headers['stripe-signature'];
    const result = await webhook(body, typeof signature === 'string' ? signature : undefined);
    return send(res, result.status, result.body, result.status === 503 ? { 'Retry-After': '30' } : {});
  }

  /** Routes de facturation d'un compte connecté ; l'origine des écritures est déjà vérifiée par le garde */
  async function handle(req: IncomingMessage, res: ServerResponse, p: string, subject: BillingSubject): Promise<void> {
    const action = p.slice(BILLING_API_PREFIX.length);
    if (action === 'status') {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.setHeader('Allow', 'GET'); return send(res, 405, { error: 'Méthode non autorisée.' }); }
      return reply(res, await status(subject));
    }
    if (action !== 'checkout' && action !== 'portal' && action !== 'sync') return send(res, 404, { error: 'Introuvable.' });
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return send(res, 405, { error: 'Méthode non autorisée.' }); }
    // Rien n'est lu dans le corps : ni prix, ni offre, ni client. Un corps volumineux est refusé.
    if (await rawBody(req, 1024) === null) return send(res, 413, { error: 'Requête trop volumineuse.' });
    if (action === 'checkout') return reply(res, await checkout(subject));
    if (action === 'portal') return reply(res, await portal(subject));
    return reply(res, await refresh(subject));
  }

  return { status, checkout, portal, refresh, webhook, reconcile, syncCustomer, handle, handleWebhook };
}

export type BillingService = ReturnType<typeof createBillingService>;
