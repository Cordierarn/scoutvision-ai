/**
 * Tessera - activation de la mesure d'audience des pages publiques (serveur)
 *
 * Désactivée par défaut. Seule une valeur explicite l'active :
 * - TESSERA_ANALYTICS=plausible : Plausible Cloud (UE), point de collecte https://plausible.io par défaut
 *   (TESSERA_ANALYTICS_ENDPOINT pour un autre), TESSERA_ANALYTICS_SITE = domaine déclaré chez Plausible ;
 * - TESSERA_ANALYTICS=umami : Umami auto-hébergé, TESSERA_ANALYTICS_ENDPOINT (https) et TESSERA_ANALYTICS_SITE
 *   (identifiant du site) obligatoires.
 * Valeur absente ou « off » : rien. Valeur inconnue ou réglage incomplet : rien, avec un avertissement au démarrage.
 * Aucune de ces valeurs n'est un secret ; aucune n'atteint l'application (pages publiques seulement).
 */
import { validAnalyticsSettings, type AnalyticsSettings } from '../../components/site/analytics';

type Env = Record<string, string | undefined>;
export const PLAUSIBLE_ENDPOINT = 'https://plausible.io';

export function analyticsConfigFrom(env: Env): { settings: AnalyticsSettings | null; warning: string | null } {
  const provider = (env.TESSERA_ANALYTICS ?? '').trim();
  if (provider === '' || provider === 'off') return { settings: null, warning: null };
  if (provider !== 'plausible' && provider !== 'umami') {
    return { settings: null, warning: 'TESSERA_ANALYTICS inconnue (off, plausible ou umami attendu) : mesure d\'audience désactivée.' };
  }
  const endpoint = (env.TESSERA_ANALYTICS_ENDPOINT ?? '').trim().replace(/\/+$/, '') || (provider === 'plausible' ? PLAUSIBLE_ENDPOINT : '');
  const settings = validAnalyticsSettings({ provider, endpoint, site: (env.TESSERA_ANALYTICS_SITE ?? '').trim() });
  return settings
    ? { settings, warning: null }
    : { settings: null, warning: `TESSERA_ANALYTICS=${provider} incomplète (TESSERA_ANALYTICS_SITE, et TESSERA_ANALYTICS_ENDPOINT en https pour umami) : mesure d'audience désactivée.` };
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Balise lue par site.ts ; chaîne vide sans réglages */
export const analyticsMetaTag = (settings: AnalyticsSettings | null): string =>
  settings ? `<meta name="tessera-analytics" content="${attr(JSON.stringify(settings))}" />` : '';

/** Politique de sécurité de la page : `connect-src` ouvert au seul point de collecte ; inchangée sans réglages */
export function cspWithAnalytics(csp: string, settings: AnalyticsSettings | null): string {
  if (!settings) return csp;
  return csp.replace(/connect-src ([^;]*)/, (_m, sources: string) => `connect-src ${sources.trim()} ${settings.endpoint}`);
}
