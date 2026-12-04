/**
 * Tessera - commandes de la palette (Ctrl+K, ⌘K), hors React pour rester testable
 *
 * La palette ne propose que ce que la navigation propose déjà : les pages visibles pour le rôle (mêmes groupes,
 * même règle `viewAllowed`), le compte, le thème, la barre latérale, la déconnexion. Aucune donnée n'est cherchée ici
 * (pas de recherche de joueurs, pas d'appel réseau). Une page liée à une fonction absente de l'offre reste proposée,
 * marquée verrouillée : l'ouvrir montre l'explication de la page, et le serveur ne remet pas les données.
 */
import { CircleUserRound, LogOut, Moon, PanelLeftClose, PanelLeftOpen, Sun, type LucideIcon } from 'lucide-react';
import { NavGroup, isLocked, lockedHint } from './navigation';
import type { CustomerFeatureId } from '../../services/entitlements';

export type CommandAction =
  | { kind: 'view'; view: string }
  | { kind: 'href'; href: string }
  | { kind: 'theme' }
  | { kind: 'sidebar' }
  | { kind: 'logout' };

export interface Command {
  id: string;
  group: string;
  label: string;
  icon: LucideIcon;
  /** Précision affichée à droite (groupe de navigation, « offre Pro », page affichée) */
  hint?: string;
  keywords: readonly string[];
  action: CommandAction;
  locked?: boolean;
  current?: boolean;
}

export interface CommandContext {
  groups: readonly NavGroup[];
  currentView: string;
  can: (feature: CustomerFeatureId) => boolean;
  /** Libellé de l'offre qui ouvre les fonctions verrouillées (« Pro »), si le serveur l'a remis */
  upgradeLabel?: string | null;
  /** Fonctions retenues pour tous les comptes : aucune offre ne les ouvre (jamais « Offre Pro » pour elles) */
  pending?: readonly string[];
  /** Compte Supabase connecté : la page du compte existe */
  accountHref?: string | null;
  signedIn: boolean;
  theme: 'dark' | 'light';
  /** Barre latérale réductible à cette largeur ; null : pas de commande (tiroir) */
  sidebarCollapsed: boolean | null;
  /** Pages consultées récemment dans cette session (les plus récentes d'abord) */
  recent?: readonly string[];
}

export const PAGES_GROUP = 'Pages';
export const RECENT_GROUP = 'Récentes';
export const ACCOUNT_GROUP = 'Compte et préférences';

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function buildCommands(ctx: CommandContext): Command[] {
  const pages: Command[] = ctx.groups.flatMap(group => group.items.map(item => {
    const locked = isLocked(item, ctx.can);
    const current = item.view === ctx.currentView || !!item.also?.some(a => a.view === ctx.currentView);
    return {
      id: `page:${item.view}`, group: PAGES_GROUP, label: item.label, icon: item.icon,
      hint: current ? 'Page affichée' : locked ? capitalize(lockedHint(item, ctx.upgradeLabel, ctx.pending)) : group.label,
      keywords: [group.label, ...(item.keywords ?? [])], action: { kind: 'view', view: item.view }, locked, current,
    } satisfies Command;
  }));
  const byView = new Map(pages.map(c => [(c.action as { view: string }).view, c]));
  const recent: Command[] = (ctx.recent ?? [])
    .filter(v => v !== ctx.currentView && byView.has(v))
    .slice(0, 3)
    .map(v => ({ ...byView.get(v)!, id: `recent:${v}`, group: RECENT_GROUP }));

  const account: Command[] = [];
  if (ctx.accountHref) account.push({ id: 'account', group: ACCOUNT_GROUP, label: 'Mon compte', icon: CircleUserRound, hint: 'Profil, offre et abonnement', keywords: ['compte', 'profil', 'abonnement', 'facturation', 'offre', 'mot de passe'], action: { kind: 'href', href: ctx.accountHref } });
  account.push({ id: 'theme', group: ACCOUNT_GROUP, label: ctx.theme === 'light' ? 'Passer au thème sombre' : 'Passer au thème clair', icon: ctx.theme === 'light' ? Moon : Sun, keywords: ['thème', 'apparence', 'sombre', 'clair', 'mode'], action: { kind: 'theme' } });
  if (ctx.sidebarCollapsed !== null) account.push({ id: 'sidebar', group: ACCOUNT_GROUP, label: ctx.sidebarCollapsed ? 'Développer la navigation' : 'Réduire la navigation', icon: ctx.sidebarCollapsed ? PanelLeftOpen : PanelLeftClose, keywords: ['barre latérale', 'menu', 'navigation'], action: { kind: 'sidebar' } });
  if (ctx.signedIn) account.push({ id: 'logout', group: ACCOUNT_GROUP, label: 'Se déconnecter', icon: LogOut, keywords: ['déconnexion', 'quitter', 'sortir'], action: { kind: 'logout' } });

  return [...recent, ...pages, ...account];
}

/** Texte comparable : minuscules, sans accents, espaces simples */
export const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Pertinence d'une commande pour la saisie (0 : écartée). Le libellé passe avant les mots-clés : début du libellé,
 * puis début d'un mot, puis n'importe où ; chaque mot saisi doit se retrouver quelque part.
 */
export function commandScore(command: Pick<Command, 'label' | 'keywords' | 'hint'>, query: string): number {
  const q = normalize(query);
  if (!q) return 1;
  const label = normalize(command.label);
  const keys = command.keywords.map(normalize);
  const haystack = [label, ...keys].join(' ');
  if (!q.split(' ').every(word => haystack.includes(word))) return 0;
  if (label.startsWith(q)) return 4;
  if (label.split(' ').some(w => w.startsWith(q))) return 3;
  if (label.includes(q)) return 2.5;
  if (keys.some(k => k.startsWith(q))) return 2;
  return 1;
}

/** Commandes retenues pour la saisie : sans saisie, la liste complète ; sinon par pertinence, sans les récentes (doublons) */
export function filterCommands(commands: readonly Command[], query: string): Command[] {
  if (!normalize(query)) return [...commands];
  return commands
    .filter(c => c.group !== RECENT_GROUP)
    .map((c, i) => ({ c, i, s: commandScore(c, query) }))
    .filter(x => x.s > 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map(x => x.c);
}

/** Regroupe dans l'ordre d'apparition (l'ordre des groupes suit la meilleure commande de chacun) */
export function groupCommands(commands: readonly Command[]): { group: string; commands: Command[] }[] {
  const out: { group: string; commands: Command[] }[] = [];
  for (const c of commands) {
    const g = out.find(x => x.group === c.group);
    if (g) g.commands.push(c); else out.push({ group: c.group, commands: [c] });
  }
  return out;
}

/**
 * Option active : celle que l'utilisateur a choisie (flèches, survol) si elle est encore affichée, sinon la première.
 * Calculée au rendu, jamais après coup : une saisie suivie aussitôt d'Entrée ouvre bien le premier résultat.
 */
export const activeCommand = (results: readonly Command[], activeId: string | null): Command | null =>
  (activeId ? results.find(c => c.id === activeId) : undefined) ?? results[0] ?? null;

/** Ordre de parcours au clavier : celui de l'affichage, groupe par groupe */
export const displayOrder = (commands: readonly Command[]) => groupCommands(commands).flatMap(g => g.commands);

interface KeyLike { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; isComposing?: boolean }

/** Ctrl+K (Windows, Linux) ou ⌘K (macOS), sans autre modificateur */
export const isPaletteShortcut = (e: KeyLike) => (e.key === 'k' || e.key === 'K') && (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && !e.isComposing;

/** Raccourci affiché selon la plateforme */
export const shortcutLabel = (platform: string) => (/mac|iphone|ipad|ipod/i.test(platform) ? '⌘ K' : 'Ctrl K');

/** Pages consultées : la plus récente en tête, sans doublon, au plus `max` */
export function pushRecent(recent: readonly string[], view: string, max = 5): string[] {
  return [view, ...recent.filter(v => v !== view)].slice(0, max);
}
