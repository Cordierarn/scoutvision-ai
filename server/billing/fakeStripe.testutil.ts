/**
 * Faux Stripe pour les tests : serveur HTTP local qui parle le protocole de l'API (formulaires, listes, erreurs,
 * clés d'idempotence), interrogé par le vrai SDK `stripe`. Aucun appel réseau vers Stripe, aucun paiement.
 * Il vérifie ce que Tessera envoie réellement et tient un petit monde (clients, sessions, abonnements) que les
 * tests font évoluer comme le ferait Stripe (paiement, renouvellement, échec, résiliation).
 * Identifiants et adresses fictifs.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { STRIPE_API_VERSION } from './stripeGateway';

export interface FakeSubscription {
  id: string;
  customer: string;
  status: string;
  price: string;
  /** Instants en millisecondes */
  periodStart: number;
  periodEnd: number;
  cancelAtPeriodEnd: boolean;
  cancelAt: number | null;
  canceledAt: number | null;
  endedAt: number | null;
  trialEnd: number | null;
  created: number;
  livemode: boolean;
}

export interface FakeSession { id: string; customer: string; price: string; status: 'open' | 'complete' | 'expired'; url: string; metadata: Record<string, string>; params: Record<string, string> }
export interface RecordedRequest { method: string; path: string; query: Record<string, string>; body: Record<string, string>; authorization: string; idempotencyKey: string | null; stripeVersion: string | null }

export const MONTH_MS = 30 * 24 * 3600_000;
const s = (t: number | null) => (t === null ? null : Math.floor(t / 1000));

export async function startFakeStripe(clock: { now: number }) {
  const customers = new Map<string, { id: string; email: string | null; metadata: Record<string, string>; deleted: boolean }>();
  const subscriptions = new Map<string, FakeSubscription>();
  const sessions = new Map<string, FakeSession>();
  const prices = new Map<string, { active: boolean; livemode: boolean; unit_amount: number | null; currency: string; recurring: { interval: string; interval_count: number } | null }>();
  const replies = new Map<string, { status: number; json: unknown }>();
  const requests: RecordedRequest[] = [];
  let counter = 0;
  const next = (prefix: string) => `${prefix}_fictif${String(++counter).padStart(6, '0')}`;

  const state = {
    /** ok : répond ; down : 500 ; auth : 401 ; rate : 429 ; drop : coupe la connexion ; hang : ne répond pas */
    mode: 'ok' as 'ok' | 'down' | 'auth' | 'rate' | 'drop' | 'hang',
    /** Simule une clé qui atteint le mode réel : tous les objets sortent `livemode: true` */
    livemode: false,
    /** Adresse renvoyée pour une session de paiement (pour simuler une adresse inattendue) */
    checkoutUrl: (id: string) => `https://checkout.stripe.com/c/pay/${id}`,
    portalUrl: (id: string) => `https://billing.stripe.com/p/session/${id}`,
    /** Nombre de pannes à simuler avant de répondre normalement (nouvelles tentatives du SDK) */
    failNext: 0,
  };

  const subscriptionJson = (sub: FakeSubscription) => ({
    id: sub.id, object: 'subscription', customer: sub.customer, status: sub.status, livemode: sub.livemode || state.livemode, created: s(sub.created),
    cancel_at_period_end: sub.cancelAtPeriodEnd, cancel_at: s(sub.cancelAt), canceled_at: s(sub.canceledAt), ended_at: s(sub.endedAt), trial_end: s(sub.trialEnd),
    items: { object: 'list', has_more: false, data: [{ id: `si_${sub.id}`, object: 'subscription_item', price: { id: sub.price, object: 'price' }, current_period_start: s(sub.periodStart), current_period_end: s(sub.periodEnd) }] },
  });
  const sessionJson = (session: FakeSession) => ({
    id: session.id, object: 'checkout.session', mode: 'subscription', customer: session.customer, status: session.status, url: session.status === 'open' ? session.url : null,
    livemode: state.livemode, metadata: session.metadata, payment_status: session.status === 'complete' ? 'paid' : 'unpaid',
  });
  const error = (status: number, type: string, code?: string) => ({ status, json: { error: { type, ...(code ? { code } : {}), message: 'Message fictif de Stripe, à ne jamais recopier : sk_test_fuite' } } });
  const list = (data: unknown[]) => ({ status: 200, json: { object: 'list', data, has_more: false } });

  function route(r: RecordedRequest): { status: number; json: unknown } {
    const { method, path: p, query, body } = r;
    if (method === 'GET' && p === '/v1/balance') return { status: 200, json: { object: 'balance', livemode: state.livemode, available: [], pending: [] } };
    if (method === 'POST' && p === '/v1/customers') {
      const id = next('cus');
      const metadata = Object.fromEntries(Object.entries(body).filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
      customers.set(id, { id, email: body.email ?? null, metadata, deleted: false });
      return { status: 200, json: { id, object: 'customer', livemode: state.livemode, email: body.email ?? null, metadata } };
    }
    if (method === 'GET' && p === '/v1/subscriptions') {
      const customer = customers.get(query.customer ?? '');
      if (!customer || customer.deleted) return error(404, 'invalid_request_error', 'resource_missing');
      return list([...subscriptions.values()].filter(sub => sub.customer === customer.id).sort((a, b) => b.created - a.created).map(subscriptionJson));
    }
    if (method === 'GET' && p === '/v1/checkout/sessions') {
      return list([...sessions.values()].filter(x => x.customer === query.customer && (!query.status || x.status === query.status)).map(sessionJson));
    }
    if (method === 'POST' && p === '/v1/checkout/sessions') {
      if (!customers.has(body.customer ?? '')) return error(404, 'invalid_request_error', 'resource_missing');
      if (!prices.has(body['line_items[0][price]'] ?? '')) return error(400, 'invalid_request_error', 'resource_missing');
      const id = next('cs_test');
      const metadata = Object.fromEntries(Object.entries(body).filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v]));
      const session: FakeSession = { id, customer: body.customer, price: body['line_items[0][price]'], status: 'open', url: state.checkoutUrl(id), metadata, params: body };
      sessions.set(id, session);
      return { status: 200, json: sessionJson(session) };
    }
    if (method === 'POST' && p === '/v1/billing_portal/sessions') {
      if (!customers.has(body.customer ?? '')) return error(404, 'invalid_request_error', 'resource_missing');
      const id = next('bps');
      return { status: 200, json: { id, object: 'billing_portal.session', customer: body.customer, livemode: state.livemode, url: state.portalUrl(id), return_url: body.return_url } };
    }
    const price = /^\/v1\/prices\/([^/]+)$/.exec(p);
    if (method === 'GET' && price) {
      const found = prices.get(price[1]);
      return found ? { status: 200, json: { id: price[1], object: 'price', ...found } } : error(404, 'invalid_request_error', 'resource_missing');
    }
    return error(404, 'invalid_request_error', 'url_invalid');
  }

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c as Buffer));
    req.on('end', () => {
      const url = new URL(req.url ?? '/', 'http://stripe.invalid');
      const recorded: RecordedRequest = {
        method: req.method ?? 'GET', path: url.pathname, query: Object.fromEntries(url.searchParams), body: Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8'))),
        authorization: String(req.headers.authorization ?? ''), idempotencyKey: typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : null,
        stripeVersion: typeof req.headers['stripe-version'] === 'string' ? req.headers['stripe-version'] : null,
      };
      requests.push(recorded);
      if (state.mode === 'hang') return;
      if (state.mode === 'drop') { req.socket.destroy(); return; }
      let out: { status: number; json: unknown };
      if (state.failNext > 0) { state.failNext -= 1; out = error(500, 'api_error'); }
      else if (state.mode === 'down') out = error(500, 'api_error');
      else if (state.mode === 'auth') out = error(401, 'invalid_request_error');
      else if (state.mode === 'rate') out = error(429, 'rate_limit_error', 'rate_limit');
      else if (recorded.method === 'POST' && recorded.idempotencyKey && replies.has(recorded.idempotencyKey)) out = replies.get(recorded.idempotencyKey)!;
      else {
        out = route(recorded);
        if (recorded.method === 'POST' && recorded.idempotencyKey && out.status < 500) replies.set(recorded.idempotencyKey, out);
      }
      res.statusCode = out.status;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Request-Id', next('req'));
      res.end(JSON.stringify(out.json));
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as AddressInfo).port;

  /** Événement tel que Stripe l'envoie ; `payload` est le corps brut à signer */
  function event(type: string, object: Record<string, unknown>, opts: { id?: string; livemode?: boolean; created?: number } = {}) {
    const id = opts.id ?? next('evt');
    const payload = JSON.stringify({ id, object: 'event', api_version: STRIPE_API_VERSION, type, livemode: opts.livemode ?? false, created: s(opts.created ?? clock.now), data: { object } });
    return { id, payload };
  }

  return {
    endpoint: { host: '127.0.0.1', port, protocol: 'http' as const },
    state, requests, customers, subscriptions, sessions, prices,
    event,
    subscriptionEvent: (type: string, sub: FakeSubscription, opts: { id?: string; livemode?: boolean; created?: number } = {}) => event(type, subscriptionJson(sub), opts),
    invoiceEvent: (type: string, sub: FakeSubscription, opts: { id?: string; created?: number } = {}) => event(type, {
      id: next('in'), object: 'invoice', customer: sub.customer, livemode: false, parent: { type: 'subscription_details', subscription_details: { subscription: sub.id } },
    }, opts),
    sessionEvent: (type: string, session: FakeSession, opts: { id?: string } = {}) => event(type, sessionJson(session), opts),
    addPrice(id: string, patch: Partial<{ active: boolean; livemode: boolean; unit_amount: number | null; currency: string; recurring: { interval: string; interval_count: number } | null }> = {}) {
      prices.set(id, { active: true, livemode: false, unit_amount: 4900, currency: 'eur', recurring: { interval: 'month', interval_count: 1 }, ...patch });
    },
    /** Le client termine la page de paiement : la session est close et l'abonnement créé dans l'état voulu */
    completeCheckout(sessionId: string, patch: Partial<FakeSubscription> = {}): FakeSubscription {
      const session = sessions.get(sessionId);
      if (!session) throw new Error('session inconnue');
      session.status = 'complete';
      const sub: FakeSubscription = {
        id: next('sub'), customer: session.customer, status: 'active', price: session.price, periodStart: clock.now, periodEnd: clock.now + MONTH_MS,
        cancelAtPeriodEnd: false, cancelAt: null, canceledAt: null, endedAt: null, trialEnd: null, created: clock.now, livemode: false, ...patch,
      };
      subscriptions.set(sub.id, sub);
      return sub;
    },
    update(id: string, patch: Partial<FakeSubscription>): FakeSubscription {
      const sub = subscriptions.get(id);
      if (!sub) throw new Error('abonnement inconnu');
      Object.assign(sub, patch);
      return sub;
    },
    lastSessionId: () => [...sessions.keys()].pop() ?? '',
    close: () => new Promise<void>(r => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

export type FakeStripe = Awaited<ReturnType<typeof startFakeStripe>>;
