/**
 * Tessera - mesure d'audience des pages publiques (adaptateur, désactivé par défaut)
 *
 * Plan et règles : docs/phase-5d/analytics-plan.md.
 * - Sept événements, nommés une fois ici ; tout autre nom est ignoré.
 * - Propriétés en liste blanche, valeurs bornées : chemin d'une page publique, offre publique. Jamais d'identité de joueur, de rapport, de recherche, d'adresse e-mail ni d'autre donnée personnelle.
 * - Fournisseur par défaut : aucun (rien ne quitte le navigateur, aucun cookie, aucun bandeau nécessaire).
 *   Brancher un fournisseur (Umami auto-hébergé, par exemple) demande une décision écrite, une mise à jour de la
 *   politique de sécurité (connect-src) et, s'il dépose un traceur soumis à consentement, un recueil du
 *   consentement avant tout envoi.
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
