/**
 * Tessera - architecture de la navigation (une seule source pour la barre latérale, le tiroir et le fil d'Ariane)
 *
 * Aucune route n'est créée ici : chaque entrée est une vue existante de l'application (ViewState). Les vues
 * réservées au propriétaire sont retirées par `viewAllowed` (services/authService), la même règle que celle
 * d'App.tsx ; ce retrait est un confort d'affichage, le serveur refuse lui-même leurs données.
 */
import { ArrowLeftRight, CalendarDays, ClipboardList, FlaskConical, Gem, GitCompare, Star, TrendingUp, Users, UserSearch, type LucideIcon } from 'lucide-react';
import { Role, viewAllowed } from '../../services/authService';

export interface NavItem {
  view: string;
  label: string;
  icon: LucideIcon;
  /** Vues filles : l'entrée reste active quand l'une d'elles est affichée */
  also?: readonly { view: string; label: string }[];
}
export interface NavGroup { id: string; label: string; items: readonly NavItem[] }

export const NAV_GROUPS: readonly NavGroup[] = [
  {
    id: 'joueurs', label: 'Joueurs',
    items: [
      { view: 'DASHBOARD', label: 'Base joueurs', icon: Users, also: [{ view: 'PLAYER_DETAIL', label: 'Fiche joueur' }] },
      { view: 'PROSPECTS', label: 'Chasseur de pépites', icon: Gem },
      { view: 'COMPARISON', label: 'Comparaison', icon: ArrowLeftRight },
      { view: 'SIMILARITY', label: 'Joueurs similaires', icon: GitCompare },
      { view: 'WATCHLIST', label: 'Liste de suivi', icon: Star },
    ],
  },
  {
    id: 'equipes', label: 'Équipes',
    items: [
      { view: 'TEAM_ANALYSIS', label: 'Analyse d\'équipe', icon: TrendingUp },
      { view: 'RECRUITMENT', label: 'Recrutement', icon: UserSearch },
    ],
  },
  {
    id: 'rapports', label: 'Rapports',
    items: [
      { view: 'SCOUT_REPORT', label: 'Rapports de scouting', icon: ClipboardList },
    ],
  },
  {
    // Réservé au propriétaire : le groupe entier disparaît pour tout autre rôle
    id: 'modeles', label: 'Modèles',
    items: [
      { view: 'FORECAST', label: 'Pronostics', icon: CalendarDays },
      { view: 'LAB', label: 'Laboratoire', icon: FlaskConical },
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
