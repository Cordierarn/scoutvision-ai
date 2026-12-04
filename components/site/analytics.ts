/**
 * Tessera - mesure d'audience des pages publiques (adaptateur, désactivé par défaut)
 *
 * Plan et règles : docs/phase-5d/analytics-plan.md.
 * - Sept événements, nommés une fois ici ; tout autre nom est ignoré.
 * - Propriétés en liste blanche, valeurs bornées : chemin d'une page publique, offre publique. Jamais d'identité de joueur, de rapport, de recherche, d'adresse e-mail ni d'autre donnée personnelle.
 * - Fournisseur par défaut : aucun (rien ne quitte le navigateur, aucun cookie, aucun bandeau nécessaire).
 * - Activation explicite côté serveur seulement (TESSERA_ANALYTICS=plausible|umami, phase 5E) : le serveur écrit
 *   alors une balise <meta name="tessera-analytics"> et ouvre `connect-src` au seul point de collecte. Sans cette
 *   balise, `analyticsFromDocument` rend l'adaptateur muet : aucune requête, quel que soit l'événement.
 * - Cible : Plausible Cloud (UE), sans cookie ; repli : Umami auto-hébergé. Aucun script tiers chargé : l'envoi
 *   passe par `fetch` vers l'API d'événements du fournisseur, avec l'adresse de la page réduite à un chemin public.
 * - Navigateur qui demande à ne pas être suivi (Global Privacy Control, Do Not Track) : aucun envoi.
 */
import type { SitePath } from './routes';

export const ANALYTICS_EVENTS = [
  'marketing_page_view',
  'primary_cta_clicked',
  'signup_started',
  'signup_completed',
  'pricing_viewed',
  'plan_selected',
  'demo_request_submitted',
] as const;
export type AnalyticsEvent = typeof ANALYTICS_EVENTS[number];

/** Valeurs admises pour chaque propriété ; tout le reste est retiré avant l'envoi */
const PATHS: readonly SitePath[] = ['/', '/features', '/pricing', '/help', '/contact', '/legal', '/privacy', '/terms'];
const ALLOWED: Record<string, readonly string[]> = {
  path: PATHS,
  plan: ['free', 'pro'],
};
export type AnalyticsProps = Partial<Record<'path' | 'plan', string>>;

export interface AnalyticsProvider { send(event: AnalyticsEvent, props: AnalyticsProps): void }

/** Fournisseur par défaut : aucun envoi */
export const noopProvider: AnalyticsProvider = { send: () => {} };

export const isAnalyticsEvent = (v: unknown): v is AnalyticsEvent => typeof v === 'string' && (ANALYTICS_EVENTS as readonly string[]).includes(v);

/** Propriétés réduites à la liste blanche (clé connue et valeur admise) */
export function sanitizeProps(props: Record<string, unknown>): AnalyticsProps {
  const out: AnalyticsProps = {};
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === 'string' && ALLOWED[key]?.includes(value)) out[key as keyof AnalyticsProps] = value;
  }
  return out;
}

export interface Analytics { track(event: string, props?: Record<string, unknown>): void }

export function createAnalytics(provider: AnalyticsProvider = noopProvider): Analytics {
  return {
    track(event, props = {}) {
      if (!isAnalyticsEvent(event)) return;
      try { provider.send(event, sanitizeProps(props)); } catch { /* la mesure ne doit jamais gêner la page */ }
    },
  };
}

/** Lien marqué `data-track` → événement mesuré (les autres marques ne produisent rien) */
export const TRACKED_LINKS: Readonly<Record<string, AnalyticsEvent>> = {
  primary_cta: 'primary_cta_clicked',
  signup_started: 'signup_started',
  plan_selected: 'plan_selected',
};

// ============================================
// FOURNISSEURS (activés seulement par le serveur)
// ============================================

export type AnalyticsProviderId = 'plausible' | 'umami';
/** Réglages publiés par le serveur dans la balise <meta name="tessera-analytics"> (aucun secret) */
export interface AnalyticsSettings {
  provider: AnalyticsProviderId;
  /** Origine HTTPS du point de collecte (https://plausible.io, ou l'instance Umami) */
  endpoint: string;
  /** Plausible : domaine du site déclaré chez le fournisseur ; Umami : identifiant du site (UUID) */
  site: string;
}
export const ANALYTICS_META_NAME = 'tessera-analytics';

const HTTPS_ORIGIN = /^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/;
const PLAUSIBLE_SITE = /^[A-Za-z0-9.-]{1,253}$/;
const UMAMI_SITE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Réglages valides, ou null (valeur absente, inconnue ou mal formée : la mesure reste coupée) */
export function validAnalyticsSettings(value: unknown): AnalyticsSettings | null {
  if (!value || typeof value !== 'object') return null;
  const { provider, endpoint, site } = value as Record<string, unknown>;
  if (typeof endpoint !== 'string' || !HTTPS_ORIGIN.test(endpoint) || typeof site !== 'string') return null;
  if (provider === 'plausible' && PLAUSIBLE_SITE.test(site)) return { provider, endpoint, site };
  if (provider === 'umami' && UMAMI_SITE.test(site)) return { provider, endpoint, site };
  return null;
}

type FetchLike = (url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; keepalive: boolean; credentials: 'omit'; referrerPolicy: 'no-referrer' }) => Promise<unknown>;
export interface AnalyticsEnvironment {
  fetch: FetchLike;
  /** Origine et hôte de la page (window.location) */
  origin: string;
  hostname: string;
  /** Global Privacy Control ou Do Not Track activé */
  optOut: boolean;
}

/** Fournisseur réel : une requête par événement, chemin public seulement, aucune donnée d'identité */
export function providerFor(settings: AnalyticsSettings, env: AnalyticsEnvironment): AnalyticsProvider {
  const post = (url: string, type: string, body: unknown) => {
    void Promise.resolve(env.fetch(url, { method: 'POST', headers: { 'Content-Type': type }, body: JSON.stringify(body), keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' })).catch(() => {});
  };
  return {
    send(event, props) {
      // Sans chemin public reconnu, rien n'est envoyé (aucune adresse libre ne peut partir)
      if (!props.path) return;
      const extra = props.plan ? { plan: props.plan } : undefined;
      if (settings.provider === 'plausible') {
        post(`${settings.endpoint}/api/event`, 'text/plain', {
          name: event === 'marketing_page_view' ? 'pageview' : event,
          url: `${env.origin}${props.path}`,
          domain: settings.site,
          ...(extra ? { props: extra } : {}),
        });
      } else {
        post(`${settings.endpoint}/api/send`, 'application/json', {
          type: 'event',
          payload: {
            website: settings.site, hostname: env.hostname, url: props.path,
            ...(event === 'marketing_page_view' ? {} : { name: event }),
            ...(extra ? { data: extra } : {}),
          },
        });
      }
    },
  };
}

/** Réglages lus dans la page ; null sans balise ou avec une balise invalide */
export function readAnalyticsSettings(doc: Pick<Document, 'querySelector'>): AnalyticsSettings | null {
  const content = doc.querySelector(`meta[name="${ANALYTICS_META_NAME}"]`)?.getAttribute('content');
  if (!content) return null;
  try { return validAnalyticsSettings(JSON.parse(content)); } catch { return null; }
}

/** Adaptateur de la page : muet sans réglages publiés par le serveur, ou si le navigateur refuse le suivi */
export function analyticsFromDocument(doc: Pick<Document, 'querySelector'>, env: AnalyticsEnvironment): Analytics {
  const settings = readAnalyticsSettings(doc);
  return createAnalytics(settings && !env.optOut ? providerFor(settings, env) : noopProvider);
}
