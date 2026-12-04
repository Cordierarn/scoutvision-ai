/** Palette de commandes : commandes selon le rôle et l'offre, recherche, raccourci, pages récentes (comptes fictifs) */
import { describe, expect, it } from 'vitest';
import type { CustomerFeatureId } from '../../services/entitlements';
import { ACCOUNT_GROUP, activeCommand, buildCommands, Command, CommandContext, commandScore, displayOrder, filterCommands, isPaletteShortcut, normalize, PAGES_GROUP, pushRecent, RECENT_GROUP, shortcutLabel } from './commands';
import { visibleGroups } from './navigation';

const ctx = (over: Partial<CommandContext> = {}): CommandContext => ({
  groups: visibleGroups('member'), currentView: 'TEAM_ANALYSIS', can: () => true, upgradeLabel: null,
  accountHref: '/compte', signedIn: true, theme: 'dark', sidebarCollapsed: false, recent: [], ...over,
});
const ids = (commands: readonly Command[]) => commands.map(c => c.id);
const byId = (commands: readonly Command[], id: string) => commands.find(c => c.id === id)!;
const free = (f: CustomerFeatureId) => f !== 'recruitment.use';

describe('commandes : pages selon le rôle', () => {
  it.each(['pro', 'member'] as const)('compte %s : aucune commande du propriétaire, même dans la recherche', role => {
    const commands = buildCommands(ctx({ groups: visibleGroups(role) }));
    expect(ids(commands)).not.toContain('page:FORECAST');
    expect(ids(commands)).not.toContain('page:LAB');
    for (const q of ['pronostics', 'labo paris', 'laboratoire', 'cotes', 'modèles']) {
      expect(filterCommands(commands, q).filter(c => c.group === PAGES_GROUP)).toEqual([]);
    }
  });

  it('propriétaire : Pronostics et Laboratoire ; Labo paris retrouve Pronostics (onglet de la page)', () => {
    const commands = buildCommands(ctx({ groups: visibleGroups('owner') }));
    expect(ids(commands)).toEqual(expect.arrayContaining(['page:FORECAST', 'page:LAB']));
    expect(filterCommands(commands, 'labo paris')[0].id).toBe('page:FORECAST');
  });

  it('une commande par entrée de navigation, dans le même ordre, sans doublon ni page inventée', () => {
    const commands = buildCommands(ctx());
    const pages = commands.filter(c => c.group === PAGES_GROUP).map(c => (c.action as { view: string }).view);
    expect(pages).toEqual(visibleGroups('member').flatMap(g => g.items.map(i => i.view)));
    expect(new Set(ids(commands)).size).toBe(commands.length);
  });

  it('la page affichée est signalée (et la fiche joueur rattachée à Base joueurs)', () => {
    expect(byId(buildCommands(ctx()), 'page:TEAM_ANALYSIS')).toMatchObject({ current: true, hint: 'Page affichée' });
    expect(byId(buildCommands(ctx({ currentView: 'PLAYER_DETAIL' })), 'page:DASHBOARD').current).toBe(true);
  });
});

describe('commandes : offre Free et Pro', () => {
  it('Free : Recrutement reste proposé, marqué verrouillé avec l\'offre qui l\'ouvre ; l\'ouvrir mène à la page (qui explique)', () => {
    const recruitment = byId(buildCommands(ctx({ can: free, upgradeLabel: 'Pro' })), 'page:RECRUITMENT');
    expect(recruitment).toMatchObject({ locked: true, hint: 'Offre Pro', action: { kind: 'view', view: 'RECRUITMENT' } });
    expect(byId(buildCommands(ctx({ can: free, upgradeLabel: null })), 'page:RECRUITMENT').hint).toBe('Hors de votre offre');
  });

  it('fonction retenue pour toutes les offres : « Indisponible pour le moment », jamais l\'offre supérieure (elle ne l\'ouvre pas)', () => {
    const recruitment = byId(buildCommands(ctx({ can: free, upgradeLabel: 'Pro', pending: ['market.values', 'recruitment.use'] })), 'page:RECRUITMENT');
    expect(recruitment).toMatchObject({ locked: true, hint: 'Indisponible pour le moment', action: { kind: 'view', view: 'RECRUITMENT' } });
    // Pro sans droit confirmé : même mention, sans offre supérieure à nommer
    expect(byId(buildCommands(ctx({ can: free, upgradeLabel: null, pending: ['recruitment.use'] })), 'page:RECRUITMENT').hint).toBe('Indisponible pour le moment');
  });

  it('Pro (ou offres non appliquées) : aucune commande verrouillée', () => {
    expect(buildCommands(ctx()).filter(c => c.locked)).toEqual([]);
  });
});

describe('commandes : compte et préférences', () => {
  it('compte Supabase connecté : Mon compte (profil, offre et abonnement), thème, barre latérale, déconnexion', () => {
    const account = buildCommands(ctx()).filter(c => c.group === ACCOUNT_GROUP);
    expect(account.map(c => c.label)).toEqual(['Mon compte', 'Passer au thème clair', 'Réduire la navigation', 'Se déconnecter']);
    expect(byId(account, 'account').action).toEqual({ kind: 'href', href: '/compte' });
    // Abonnement et facturation : la page du compte, pas une seconde entrée
    expect(filterCommands(buildCommands(ctx()), 'abonnement').map(c => c.id)).toEqual(['account']);
  });

  it('compte historique : pas de page du compte ; mode local ouvert : ni compte ni déconnexion', () => {
    expect(ids(buildCommands(ctx({ accountHref: null })))).not.toContain('account');
    const open = buildCommands(ctx({ accountHref: null, signedIn: false }));
    expect(ids(open)).not.toContain('account');
    expect(ids(open)).not.toContain('logout');
    expect(ids(open)).toContain('theme');
  });

  it('libellés qui suivent l\'état : thème clair ou sombre, barre réduite ou non, absente sans barre latérale', () => {
    expect(byId(buildCommands(ctx({ theme: 'light' })), 'theme').label).toBe('Passer au thème sombre');
    expect(byId(buildCommands(ctx({ sidebarCollapsed: true })), 'sidebar').label).toBe('Développer la navigation');
    expect(ids(buildCommands(ctx({ sidebarCollapsed: null })))).not.toContain('sidebar');
  });
});

describe('commandes : recherche', () => {
  const commands = buildCommands(ctx());

  it('sans accents ni casse, chaque mot doit se retrouver', () => {
    expect(normalize('  Équipe  ÉLÈVE ')).toBe('equipe eleve');
    expect(filterCommands(commands, 'equipe')[0].id).toBe('page:TEAM_ANALYSIS');
    expect(filterCommands(commands, 'PEPITES')[0].id).toBe('page:PROSPECTS');
    expect(filterCommands(commands, 'joueurs similaires')[0].id).toBe('page:SIMILARITY');
    expect(filterCommands(commands, 'joueurs inexistant')).toEqual([]);
  });

  it('le libellé passe avant les mots-clés, le début avant le milieu', () => {
    expect(commandScore({ label: 'Comparaison', keywords: [] }, 'comp')).toBeGreaterThan(commandScore({ label: 'Liste', keywords: ['comparer'] }, 'comp'));
    expect(commandScore({ label: 'Base joueurs', keywords: [] }, 'joueurs')).toBeGreaterThan(commandScore({ label: 'Mes joueursX', keywords: [] }, 'oueurs'));
    expect(filterCommands(commands, 'theme').map(c => c.id)).toEqual(['theme']);
  });

  it('aucune commande ne correspond : liste vide (la palette affiche un message)', () => {
    expect(filterCommands(commands, 'zzz')).toEqual([]);
  });

  it('sans saisie : toutes les commandes ; avec saisie, les récentes ne doublent pas les pages', () => {
    const withRecent = buildCommands(ctx({ recent: ['WATCHLIST', 'DASHBOARD'] }));
    expect(filterCommands(withRecent, '')).toHaveLength(withRecent.length);
    expect(filterCommands(withRecent, 'suivi').map(c => c.id)).toEqual(['page:WATCHLIST']);
  });

  it('ordre du clavier : celui de l\'affichage, groupe par groupe', () => {
    const order = displayOrder(buildCommands(ctx({ recent: ['WATCHLIST'] })));
    expect(order[0].group).toBe(RECENT_GROUP);
    expect(order.at(-1)!.id).toBe('logout');
  });
});

describe('commandes : pages récentes', () => {
  it('au plus trois dans la palette, sans la page affichée ni une page invisible pour le rôle', () => {
    const recent = buildCommands(ctx({ recent: ['TEAM_ANALYSIS', 'LAB', 'WATCHLIST', 'DASHBOARD', 'COMPARISON', 'PROSPECTS'] }))
      .filter(c => c.group === RECENT_GROUP).map(c => c.id);
    expect(recent).toEqual(['recent:WATCHLIST', 'recent:DASHBOARD', 'recent:COMPARISON']);
  });

  it('pushRecent : la plus récente en tête, sans doublon, bornée', () => {
    expect(pushRecent([], 'A')).toEqual(['A']);
    expect(pushRecent(['A', 'B', 'C'], 'B')).toEqual(['B', 'A', 'C']);
    expect(pushRecent(['A', 'B', 'C', 'D', 'E'], 'F')).toEqual(['F', 'A', 'B', 'C', 'D']);
  });
});

describe('commandes : raccourci', () => {
  const key = (over: Partial<Parameters<typeof isPaletteShortcut>[0]>) => ({ key: 'k', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...over });

  it('Ctrl+K et ⌘K, majuscule comprise ; rien sans modificateur, avec Alt ou Maj, ni pendant une composition', () => {
    expect(isPaletteShortcut(key({ ctrlKey: true }))).toBe(true);
    expect(isPaletteShortcut(key({ metaKey: true }))).toBe(true);
    expect(isPaletteShortcut(key({ key: 'K', ctrlKey: true }))).toBe(true);
    expect(isPaletteShortcut(key({}))).toBe(false);
    expect(isPaletteShortcut(key({ ctrlKey: true, altKey: true }))).toBe(false);
    expect(isPaletteShortcut(key({ ctrlKey: true, shiftKey: true }))).toBe(false);
    expect(isPaletteShortcut(key({ ctrlKey: true, isComposing: true }))).toBe(false);
    expect(isPaletteShortcut(key({ key: 'j', ctrlKey: true }))).toBe(false);
  });

  it('libellé selon la plateforme', () => {
    expect(shortcutLabel('MacIntel')).toBe('⌘ K');
    expect(shortcutLabel('iPhone')).toBe('⌘ K');
    expect(shortcutLabel('Win32')).toBe('Ctrl K');
    expect(shortcutLabel('Linux x86_64')).toBe('Ctrl K');
  });
});

describe('commandes : option active (bogue : saisie puis Entrée aussitôt n\'ouvrait rien)', () => {
  const commands = buildCommands(ctx());

  it('une option choisie qui n\'est plus affichée cède la place au premier résultat, calculé au rendu', () => {
    const results = filterCommands(commands, 'theme');
    // L'option active d'avant la saisie (Base joueurs) n'est plus dans la liste : Entrée doit ouvrir « thème »
    expect(activeCommand(results, 'page:DASHBOARD')?.id).toBe('theme');
    expect(activeCommand(results, null)?.id).toBe('theme');
  });

  it('une option choisie encore affichée reste active ; aucune option sans résultat', () => {
    const results = filterCommands(commands, 'joueurs');
    expect(activeCommand(results, 'page:SIMILARITY')?.id).toBe('page:SIMILARITY');
    expect(activeCommand([], 'page:DASHBOARD')).toBeNull();
  });
});
