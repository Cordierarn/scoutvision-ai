/**
 * Tessera - architecture de la navigation (une seule source pour la barre latérale, le tiroir, le fil d'Ariane et la
 * palette de commandes)
 *
 * Aucune route n'est créée ici : chaque entrée est une vue existante de l'application (ViewState). Les vues
 * réservées au propriétaire sont retirées par `viewAllowed` (services/authService), la même règle que celle
 * d'App.tsx ; ce retrait est un confort d'affichage, le serveur refuse lui-même leurs données. Une entrée liée à une
 * fonction d'offre (`feature`) reste proposée et se dit verrouillée quand l'offre ne la contient pas : la page
 * explique alors ce qui manque, et le serveur ne remet pas les données.
 */
import { ArrowLeftRight, CalendarDays, ClipboardList, FlaskConical, Gem, GitCompare, Star, TrendingUp, Users, UserSearch, type LucideIcon } from 'lucide-react';
import { Role, viewAllowed } from '../../services/authService';
import type { CustomerFeatureId } from '../../services/entitlements';

export interface NavItem {
  view: string;
  label: string;
  icon: LucideIcon;
  /** Vues filles : l'entrée reste active quand l'une d'elles est affichée */
  also?: readonly { view: string; label: string }[];
  /** Fonction d'offre requise (même règle qu'App.tsx) ; absente : page ouverte à toute offre */
  feature?: CustomerFeatureId;
  /** Mots qui retrouvent l'entrée dans la palette de commandes (onglets, anciens noms) */
  keywords?: readonly string[];
}
export interface NavGroup {
  id: string;
  label: string;
  items: readonly NavItem[];
  /** Groupe réservé au propriétaire : signalé comme tel dans la navigation */
  ownerOnly?: boolean;
}

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'analyse', label: 'Analyse',
    items: [
      { view: 'DASHBOARD', label: 'Base joueurs', icon: Users, also: [{ view: 'PLAYER_DETAIL', label: 'Fiche joueur' }], keywords: ['joueurs', 'recherche', 'fiche', 'tableau', 'export'] },
      { view: 'COMPARISON', label: 'Comparaison', icon: ArrowLeftRight, keywords: ['comparer', 'radar'] },
      { view: 'SIMILARITY', label: 'Joueurs similaires', icon: GitCompare, keywords: ['similarité', 'profil', 'remplaçant'] },
      { view: 'PROSPECTS', label: 'Chasseur de pépites', icon: Gem, keywords: ['pépites', 'jeunes', 'prospects', 'gem hunter'] },
    ],
  },
  {
    id: 'equipes', label: 'Équipes',
    items: [
      { view: 'TEAM_ANALYSIS', label: 'Analyse d\'équipe', icon: TrendingUp, keywords: ['club', 'effectif', 'style de jeu'] },
    ],
  },
  {
    id: 'scouting', label: 'Scouting',
    items: [
      { view: 'WATCHLIST', label: 'Liste de suivi', icon: Star, keywords: ['suivis', 'favoris', 'watchlist'] },
      { view: 'SCOUT_REPORT', label: 'Rapports de scouting', icon: ClipboardList, keywords: ['rapport', 'dossier', 'pdf'] },
      { view: 'RECRUITMENT', label: 'Recrutement', icon: UserSearch, feature: 'recruitment.use', keywords: ['besoins', 'cibles', 'mercato'] },
    ],
  },
  {
    // Réservé au propriétaire : le groupe entier disparaît pour tout autre rôle
    id: 'modeles', label: 'Modèles', ownerOnly: true,
    items: [
      { view: 'FORECAST', label: 'Pronostics', icon: CalendarDays, keywords: ['labo paris', 'paris', 'matchs', 'simulateur', 'cotes'] },
      { view: 'LAB', label: 'Laboratoire', icon: FlaskConical, keywords: ['recherche', 'expériences'] },
    ],
  },
];

/** Groupes visibles pour un rôle ; un groupe sans entrée visible n'est pas rendu */
export function visibleGroups(role: Role, groups: readonly NavGroup[] = NAV_GROUPS): NavGroup[] {
  return groups
    .map(g => ({ ...g, items: g.items.filter(item => viewAllowed(role, item.view)) }))
    .filter(g => g.items.length > 0);
}

/** L'entrée est-elle celle de la vue affichée (elle-même ou l'une de ses vues filles) */
export const isActive = (item: NavItem, view: string) => item.view === view || !!item.also?.some(a => a.view === view);

/**
 * Entrée verrouillée pour l'offre du compte : seulement un affichage, d'après les droits remis par le serveur
 * (`can`). Sans droits remis (offres non appliquées), rien n'est verrouillé, comme dans App.tsx.
 */
export const isLocked = (item: Pick<NavItem, 'feature'>, can: (feature: CustomerFeatureId) => boolean) => !!item.feature && !can(item.feature);

/**
 * Précision d'une entrée verrouillée. Une fonction retenue pour tous les comptes (`pending` remis par le serveur)
 * n'est ouverte par aucune offre : on ne nomme donc pas l'offre supérieure, qui ne la rendrait pas disponible.
 */
export function lockedHint(item: Pick<NavItem, 'feature'>, upgradeLabel: string | null | undefined, pending: readonly string[] = []): string {
  if (item.feature && pending.includes(item.feature)) return 'indisponible pour le moment';
  return upgradeLabel ? `offre ${upgradeLabel}` : 'hors de votre offre';
}

export interface Crumb { label: string; view?: string }

/**
 * Fil d'Ariane d'une vue : groupe, entrée, puis vue fille. Seule une entrée parente porte `view` (lien de retour) ;
 * le dernier élément est la page affichée. Une vue inconnue ou non visible pour le rôle donne un fil vide.
 */
export function breadcrumb(role: Role, view: string): Crumb[] {
  for (const group of visibleGroups(role)) {
    for (const item of group.items) {
      if (item.view === view) return [{ label: group.label }, { label: item.label }];
      const child = item.also?.find(a => a.view === view);
      if (child) return [{ label: group.label }, { label: item.label, view: item.view }, { label: child.label }];
    }
  }
  return [];
}

/** Titre de la page affichée (dernier élément du fil) ; chaîne vide si la vue n'est pas dans la navigation */
export const pageTitle = (role: Role, view: string) => breadcrumb(role, view).at(-1)?.label ?? '';

/** Titre de l'onglet du navigateur : la page, puis la marque */
export const documentTitle = (role: Role, view: string) => {
  const page = pageTitle(role, view);
  return page ? `${page} · Tessera` : 'Tessera';
};
