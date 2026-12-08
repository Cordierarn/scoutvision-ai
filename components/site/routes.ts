/**
 * Tessera - pages publiques : table unique des routes (titres, descriptions, indexation, plan du site)
 *
 * Lue par le serveur (rendu des pages, en-tête, robots.txt, sitemap.xml, garde d'accès) et par les tests. Ajouter
 * une page publique, c'est ajouter une ligne ici : aucune autre liste de chemins n'existe.
 *
 * - `draft` : page de structure à faire valider (mentions légales, confidentialité, conditions). Jamais indexée,
 *   jamais dans le plan du site, bandeau « Projet » visible.
 * - `requires: 'contact'` : la page n'existe que si le serveur a une adresse de contact (TESSERA_CONTACT_EMAIL) ;
 *   sans elle, aucun lien n'y mène et le chemin n'est pas public : le garde le traite comme un chemin de
 *   l'application (redirection 302 vers la connexion), comme tout chemin inconnu.
 * - L'application garde ses propres chemins : un compte connecté qui ouvre `/` reçoit l'application, comme avant ;
 *   les autres pages publiques s'affichent à tous.
 */

export type SitePath = '/' | '/features' | '/pricing' | '/help' | '/contact' | '/legal' | '/privacy' | '/terms';

export interface SiteRoute {
  path: SitePath;
  /** Titre de l'onglet et des aperçus de partage */
  title: string;
  /** Description des moteurs de recherche et des aperçus (150 caractères environ) */
  description: string;
  /** Libellé dans la navigation principale ; absent : hors navigation */
  nav?: string;
  draft?: boolean;
  requires?: 'contact';
}

export const SITE_NAME = 'Tessera';
export const SITE_DESCRIPTOR = 'Football intelligence';
export const SITE_SIGNATURE = 'Evidence, assembled.';

export const SITE_ROUTES: readonly SiteRoute[] = [
  {
    path: '/',
    title: 'Tessera — Football intelligence',
    description: 'Percentiles par rôle, profils similaires, analyse d\'équipe, liste de suivi et rapports de scouting : chaque chiffre dit sa population.',
  },
  {
    path: '/features',
    nav: 'Fonctionnalités',
    title: 'Fonctionnalités · Tessera',
    description: 'Base joueurs, fiches, comparaison, joueurs similaires, analyse d\'équipe, liste de suivi et rapports : ce que Tessera fait, et comment.',
  },
  {
    path: '/pricing',
    nav: 'Offres',
    title: 'Offres Free et Pro · Tessera',
    description: 'Ce que comprennent les offres Free et Pro de Tessera : données, fonctions, exports et analyses IA, tirés du catalogue appliqué par le serveur.',
  },
  {
    path: '/help',
    nav: 'Démarrer',
    title: 'Démarrer avec Tessera',
    description: 'Obtenir un accès, confirmer son adresse, se connecter et faire ses premiers pas dans Tessera ; questions fréquentes.',
  },
  {
    path: '/contact',
    nav: 'Contact',
    title: 'Contact · Tessera',
    description: 'Écrire à l\'équipe Tessera pour demander un accès ou poser une question.',
    requires: 'contact',
  },
  {
    path: '/legal',
    title: 'Mentions légales (projet) · Tessera',
    description: 'Structure des mentions légales de Tessera, à compléter et à faire valider.',
    draft: true,
  },
  {
    path: '/privacy',
    title: 'Confidentialité (projet) · Tessera',
    description: 'Structure de la politique de confidentialité de Tessera, à compléter et à faire valider.',
    draft: true,
  },
  {
    path: '/terms',
    title: 'Conditions d\'utilisation (projet) · Tessera',
    description: 'Structure des conditions d\'utilisation de Tessera, à compléter et à faire valider.',
    draft: true,
  },
];

const BY_PATH = new Map<string, SiteRoute>(SITE_ROUTES.map(r => [r.path, r]));

/** Ce que le serveur sait au moment de servir une page (rien ne vient de la requête, sauf l'origine vérifiée) */
export interface SiteOptions {
  /** Adresse de contact publiée (TESSERA_CONTACT_EMAIL) ; null : pas de page Contact */
  contactEmail: string | null;
}

/** Route publique servie pour ce chemin ; null : pas une page publique (ou page absente de cette configuration) */
export function siteRouteFor(path: string, opts: SiteOptions): SiteRoute | null {
  const route = BY_PATH.get(path) ?? null;
  if (!route) return null;
  if (route.requires === 'contact' && !opts.contactEmail) return null;
  return route;
}

/** Pages de la navigation principale, dans l'ordre de la table */
export const navRoutes = (opts: SiteOptions) => SITE_ROUTES.filter(r => r.nav && siteRouteFor(r.path, opts));

/** Pages du plan du site : publiques, hors projets */
export const sitemapRoutes = (opts: SiteOptions) => SITE_ROUTES.filter(r => !r.draft && siteRouteFor(r.path, opts));

/** Liens du pied de page vers les pages en projet */
export const legalRoutes = () => SITE_ROUTES.filter(r => r.draft);

/** Chemin de connexion : /login renvoie vers la page de connexion du mode actif (historique ou comptes Supabase) */
export const SIGN_IN_PATH = '/login';
export const SIGN_UP_PATH = '/compte/inscription';
