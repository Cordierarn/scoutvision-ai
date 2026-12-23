/**
 * Tessera - facturation : passerelle vers Stripe (SDK officiel `stripe`), serveur uniquement
 *
 * Seul fichier qui parle à Stripe. Le reste de la facturation ne voit que l'interface `BillingGateway` :
 * - objets ramenés à ce dont Tessera a besoin (instants en millisecondes, identifiants) ;
 * - erreurs ramenées à trois cas (`GatewayError`) : `unavailable` (réseau, 5xx, débit : à réessayer),
 *   `auth` (clé refusée ou sans le droit : réglage à corriger), `rejected` (requête refusée par Stripe).
 *   Un message d'erreur de Stripe n'est jamais recopié : seuls son type et son code sortent d'ici ;
 * - signature des webhooks vérifiée localement sur le corps brut (HMAC, horodatage toléré 5 minutes), sans appel réseau ;
 * - version de l'API fixée ici (`STRIPE_API_VERSION`), jamais par le SDK installé ; nouvelles tentatives automatiques du SDK, qui porte alors une clé
 *   d'idempotence ; clés d'idempotence explicites pour la création du client et de la session de paiement.
 * Depuis la version 2025-03-31 de l'API, la période en cours se lit sur les lignes de l'abonnement, plus sur l'abonnement.
 */

import Stripe from 'stripe';

export type GatewayErrorKind = 'unavailable' | 'auth' | 'rejected';

export class GatewayError extends Error {
  constructor(public readonly kind: GatewayErrorKind, public readonly code: string) { super(`Stripe : ${kind} (${code})`); this.name = 'GatewayError'; }
}

export class SignatureError extends Error {
  constructor() { super('Signature Stripe invalide.'); this.name = 'SignatureError'; }
}

export interface RemoteSubscription {
  id: string;
  customerId: string;
  status: string;
  priceId: string | null;
  currentPeriodStart: number | null;
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  cancelAt: number | null;
  canceledAt: number | null;
  endedAt: number | null;
  trialEnd: number | null;
  createdAt: number;
  livemode: boolean;
}

export interface RemotePrice {
  id: string;
  active: boolean;
  livemode: boolean;
  currency: string;
  /** Montant dans la plus petite unité de la devise ; null : prix sans montant fixe */
  unitAmount: number | null;
  /** null : prix non récurrent */
  interval: string | null;
  intervalCount: number | null;
}

export interface VerifiedEvent {
  id: string;
  type: string;
  livemode: boolean;
  createdAt: number;
  /** Client Stripe concerné, s'il se lit dans l'événement */
  customerId: string | null;
}

export interface CheckoutRequest {
  customerId: string;
  userId: string;
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
}

export interface BillingGateway {
  /** Crée le client Stripe d'un compte (clé d'idempotence par compte : deux appels simultanés donnent le même client) */
  createCustomer(input: { userId: string; email: string }): Promise<{ id: string; livemode: boolean }>;
  /** Tous les abonnements d'un client, quel que soit leur statut ; client supprimé chez Stripe : liste vide */
  listSubscriptions(customerId: string): Promise<RemoteSubscription[]>;
  /** Session de paiement encore ouverte de ce client pour ce prix, à réutiliser plutôt que d'en créer une seconde */
  openCheckoutSession(customerId: string, priceId: string): Promise<{ id: string; url: string; livemode: boolean } | null>;
  createCheckoutSession(input: CheckoutRequest): Promise<{ id: string; url: string; livemode: boolean }>;
  createPortalSession(input: { customerId: string; returnUrl: string; configuration?: string }): Promise<{ url: string; livemode: boolean }>;
  price(priceId: string): Promise<RemotePrice>;
  /** Mode du compte Stripe atteint par la clé (true : réel) */
  livemode(): Promise<boolean>;
  /** Événement d'un webhook dont la signature et l'horodatage sont valides ; lève SignatureError sinon */
  verifyEvent(rawBody: Buffer, signature: string, now: number): VerifiedEvent;
}

export interface StripeGatewayOptions {
  secretKey: string;
  webhookSecret: string;
  /** Serveur de remplacement (tests) : hôte, port et protocole du SDK */
  endpoint?: { host: string; port: number; protocol: 'http' | 'https' };
  timeoutMs?: number;
  maxNetworkRetries?: number;
}

/** Tolérance sur l'horodatage de la signature (secondes) : un événement plus ancien est refusé (rejeu) */
export const SIGNATURE_TOLERANCE_S = 300;
/**
 * Version de l'API demandée à Stripe. Sans ce réglage, chaque mise à jour du SDK changerait la version sans que rien ne
 * le signale. À changer seulement dans une PR dédiée, après lecture des nouveautés de Stripe et les tests de facturation.
 */
export const STRIPE_API_VERSION: string = '2026-11-18.endive';
export const PRICE_METADATA_KEY = 'tessera_price';
export const USER_METADATA_KEY = 'tessera_user_id';

const toMs = (seconds: number | null | undefined) => (typeof seconds === 'number' && Number.isFinite(seconds) ? seconds * 1000 : null);
const idOf = (value: unknown): string | null => {
  if (typeof value === 'string') return value;
  const id = (value as { id?: unknown } | null)?.id;
  return typeof id === 'string' ? id : null;
};

/** Erreur du SDK ramenée à un cas de `GatewayError`, sans message ni valeur */
export function toGatewayError(error: unknown): GatewayError {
  if (error instanceof GatewayError) return error;
  const raw = error as { type?: unknown; code?: unknown; statusCode?: unknown } | null;
  const type = typeof raw?.type === 'string' ? raw.type : 'inconnue';
  const code = typeof raw?.code === 'string' && /^[a-z0-9_]{1,60}$/i.test(raw.code) ? raw.code : type;
  if (type === 'StripeAuthenticationError' || type === 'StripePermissionError') return new GatewayError('auth', code);
  if (type === 'StripeInvalidRequestError' || type === 'StripeCardError' || type === 'StripeIdempotencyError') return new GatewayError('rejected', code);
  // Réseau, délai, 5xx, limite de débit, erreur inattendue : rien ne dit que l'opération a échoué pour de bon
  return new GatewayError('unavailable', code);
}

/** Abonnement Stripe ramené à l'état utile ; période lue sur la ligne de l'offre (ou la première ligne) */
export function toRemoteSubscription(sub: Stripe.Subscription, knownPrices: readonly string[] = []): RemoteSubscription {
  const items = sub.items?.data ?? [];
  const item = items.find(i => knownPrices.includes(i.price?.id ?? '')) ?? items[0];
  return {
    id: sub.id,
    customerId: idOf(sub.customer) ?? '',
    status: sub.status,
    priceId: item?.price?.id ?? null,
    currentPeriodStart: toMs(item?.current_period_start),
    currentPeriodEnd: toMs(item?.current_period_end),
    cancelAtPeriodEnd: sub.cancel_at_period_end === true,
    cancelAt: toMs(sub.cancel_at),
    canceledAt: toMs(sub.canceled_at),
    endedAt: toMs(sub.ended_at),
    trialEnd: toMs(sub.trial_end),
    createdAt: toMs(sub.created) ?? 0,
    livemode: sub.livemode === true,
  };
}

/** Client concerné par un événement : l'objet lui-même pour `customer.*`, sinon son champ `customer` */
function eventCustomer(event: Stripe.Event): string | null {
  const object = event.data?.object as unknown as { object?: unknown; id?: unknown; customer?: unknown } | undefined;
  if (!object) return null;
  const id = object.object === 'customer' ? idOf(object.id) : idOf(object.customer);
  return id && /^cus_[A-Za-z0-9_]{1,120}$/.test(id) ? id : null;
}

export function createStripeGateway(options: StripeGatewayOptions, knownPrices: readonly string[] = []): BillingGateway {
  const stripe = new Stripe(options.secretKey, {
    // Le SDK ne déclare que sa propre version dans ses types ; il envoie bien celle qui est demandée
    apiVersion: STRIPE_API_VERSION as Stripe.LatestApiVersion,
    maxNetworkRetries: options.maxNetworkRetries ?? 2,
    timeout: options.timeoutMs ?? 10_000,
    telemetry: false,
    appInfo: { name: 'Tessera' },
    ...(options.endpoint ? { host: options.endpoint.host, port: options.endpoint.port, protocol: options.endpoint.protocol } : {}),
  });
  const call = async <T>(run: () => Promise<T>): Promise<T> => {
    try { return await run(); } catch (error) { throw toGatewayError(error); }
  };

  return {
    createCustomer: ({ userId, email }) => call(async () => {
      const customer = await stripe.customers.create(
        { ...(email ? { email } : {}), metadata: { [USER_METADATA_KEY]: userId } },
        { idempotencyKey: `tessera:customer:${userId}` },
      );
      return { id: customer.id, livemode: customer.livemode === true };
    }),

    listSubscriptions: customerId => call(async () => {
      try {
        const all = await stripe.subscriptions.list({ customer: customerId, status: 'all', limit: 100 }).autoPagingToArray({ limit: 1000 });
        return all.map(s => toRemoteSubscription(s, knownPrices));
      } catch (error) {
        // Client supprimé chez Stripe : plus aucun abonnement
        if (toGatewayError(error).code === 'resource_missing') return [];
        throw error;
      }
    }),

    openCheckoutSession: (customerId, priceId) => call(async () => {
      const sessions = await stripe.checkout.sessions.list({ customer: customerId, status: 'open', limit: 10 });
      const session = sessions.data.find(s => s.mode === 'subscription' && !!s.url && s.metadata?.[PRICE_METADATA_KEY] === priceId);
      return session ? { id: session.id, url: session.url!, livemode: session.livemode === true } : null;
    }),

    createCheckoutSession: input => call(async () => {
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer: input.customerId,
        client_reference_id: input.userId,
        line_items: [{ price: input.priceId, quantity: 1 }],
        success_url: input.successUrl,
        cancel_url: input.cancelUrl,
        locale: 'fr',
        metadata: { [USER_METADATA_KEY]: input.userId, [PRICE_METADATA_KEY]: input.priceId },
        subscription_data: { metadata: { [USER_METADATA_KEY]: input.userId } },
      }, { idempotencyKey: input.idempotencyKey });
      if (!session.url) throw new GatewayError('rejected', 'session_sans_adresse');
      return { id: session.id, url: session.url, livemode: session.livemode === true };
    }),

    createPortalSession: ({ customerId, returnUrl, configuration }) => call(async () => {
      const session = await stripe.billingPortal.sessions.create({ customer: customerId, return_url: returnUrl, locale: 'fr', ...(configuration ? { configuration } : {}) });
      return { url: session.url, livemode: session.livemode === true };
    }),

    price: priceId => call(async () => {
      const price = await stripe.prices.retrieve(priceId);
      return {
        id: price.id, active: price.active === true, livemode: price.livemode === true, currency: price.currency,
        unitAmount: price.unit_amount ?? null, interval: price.recurring?.interval ?? null, intervalCount: price.recurring?.interval_count ?? null,
      };
    }),

    livemode: () => call(async () => (await stripe.balance.retrieve()).livemode === true),

    verifyEvent(rawBody, signature, now) {
      let event: Stripe.Event;
      try {
        // `receivedAt` du SDK est en millisecondes : l'âge de la signature se calcule sur l'horloge du serveur
        event = stripe.webhooks.constructEvent(rawBody, signature, options.webhookSecret, SIGNATURE_TOLERANCE_S, undefined, now);
      } catch { throw new SignatureError(); }
      if (typeof event?.id !== 'string' || !/^evt_[A-Za-z0-9_]{1,120}$/.test(event.id) || typeof event.type !== 'string') throw new SignatureError();
      return { id: event.id, type: event.type, livemode: event.livemode === true, createdAt: toMs(event.created) ?? now, customerId: eventCustomer(event) };
    },
  };
}

/** En-tête de signature d'un corps de webhook (tests et contrôle local) : même calcul que Stripe */
export function signPayload(payload: string, secret: string, timestampSeconds: number): string {
  return Stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp: timestampSeconds });
}
