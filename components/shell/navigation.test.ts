/** Architecture de la navigation : groupes, entrées selon le rôle, entrée active, fil d'Ariane */
import { describe, expect, it } from 'vitest';
import { ViewState } from '../../types';
import { breadcrumb, documentTitle, isActive, isLocked, NAV_GROUPS, pageTitle, visibleGroups } from './navigation';

const views = (groups: ReturnType<typeof visibleGroups>) => groups.flatMap(g => g.items.map(i => i.view));

describe('navigation : architecture', () => {
  it('quatre groupes, dans l\'ordre, sans entrée en double', () => {
    expect(NAV_GROUPS.map(g => g.label)).toEqual(['Analyse', 'Équipes', 'Scouting', 'Modèles']);
    const all = NAV_GROUPS.flatMap(g => g.items.map(i => i.view));
    expect(new Set(all).size).toBe(all.length);
    expect(new Set(NAV_GROUPS.map(g => g.id)).size).toBe(NAV_GROUPS.length);
  });

  it('aucune route inventée, aucune destination perdue : chaque vue de l\'application est atteinte une fois', () => {
    const reachable = NAV_GROUPS.flatMap(g => g.items.flatMap(i => [i.view, ...(i.also ?? []).map(a => a.view)]));
    // UPLOAD est un état historique sans écran : il n'a jamais été une destination
    const expected = Object.values(ViewState).filter(v => v !== ViewState.UPLOAD);
    expect([...reachable].sort()).toEqual([...expected].sort());
  });

  it('seul le groupe Modèles est marqué réservé au propriétaire, et il ne contient que des vues réservées', () => {
    expect(NAV_GROUPS.filter(g => g.ownerOnly).map(g => g.id)).toEqual(['modeles']);
    for (const item of NAV_GROUPS.find(g => g.ownerOnly)!.items) expect(['FORECAST', 'LAB']).toContain(item.view);
  });

  it('seul Recrutement dépend d\'une fonction d\'offre (même règle qu\'App.tsx)', () => {
    expect(NAV_GROUPS.flatMap(g => g.items).filter(i => i.feature).map(i => [i.view, i.feature])).toEqual([['RECRUITMENT', 'recruitment.use']]);
  });

  it('aucun libellé vide, une icône par entrée', () => {
    for (const item of NAV_GROUPS.flatMap(g => g.items)) {
      expect(item.label.trim()).not.toBe('');
      expect(item.icon).toBeTruthy();
    }
  });
});

describe('navigation : entrées selon le rôle', () => {
  it('propriétaire : toutes les entrées, groupe Modèles compris', () => {
    const groups = visibleGroups('owner');
    expect(groups.map(g => g.label)).toEqual(['Analyse', 'Équipes', 'Scouting', 'Modèles']);
    expect(views(groups)).toContain('FORECAST');
    expect(views(groups)).toContain('LAB');
  });

  it.each(['pro', 'member'] as const)('compte %s : ni Pronostics ni Laboratoire, et le groupe Modèles disparaît entièrement', role => {
    const groups = visibleGroups(role);
    expect(groups.map(g => g.label)).toEqual(['Analyse', 'Équipes', 'Scouting']);
    expect(views(groups)).toEqual(['DASHBOARD', 'COMPARISON', 'SIMILARITY', 'PROSPECTS', 'TEAM_ANALYSIS', 'WATCHLIST', 'SCOUT_REPORT', 'RECRUITMENT']);
  });

  it('les entrées communes sont les mêmes, dans le même ordre, pour tous les rôles', () => {
    const common = views(visibleGroups('owner')).filter(v => v !== 'FORECAST' && v !== 'LAB');
    expect(views(visibleGroups('pro'))).toEqual(common);
    expect(views(visibleGroups('member'))).toEqual(common);
  });
});

describe('navigation : entrée active et fil d\'Ariane', () => {
  const item = (view: string) => NAV_GROUPS.flatMap(g => g.items).find(i => i.view === view)!;

  it('une seule entrée active par vue ; la fiche joueur garde Base joueurs active', () => {
    for (const view of Object.values(ViewState).filter(v => v !== ViewState.UPLOAD)) {
      expect(NAV_GROUPS.flatMap(g => g.items).filter(i => isActive(i, view))).toHaveLength(1);
    }
    expect(isActive(item('DASHBOARD'), 'PLAYER_DETAIL')).toBe(true);
    expect(isActive(item('DASHBOARD'), 'DASHBOARD')).toBe(true);
    expect(isActive(item('DASHBOARD'), 'WATCHLIST')).toBe(false);
  });

  it('fil d\'Ariane : groupe puis page ; la fiche joueur ajoute un retour vers Base joueurs', () => {
    expect(breadcrumb('member', 'TEAM_ANALYSIS')).toEqual([{ label: 'Équipes' }, { label: 'Analyse d\'équipe' }]);
    expect(breadcrumb('member', 'PLAYER_DETAIL')).toEqual([{ label: 'Analyse' }, { label: 'Base joueurs', view: 'DASHBOARD' }, { label: 'Fiche joueur' }]);
    expect(pageTitle('member', 'PLAYER_DETAIL')).toBe('Fiche joueur');
    expect(pageTitle('owner', 'LAB')).toBe('Laboratoire');
  });

  it('une vue réservée au propriétaire ne donne aucun fil à un autre rôle ; une vue inconnue non plus', () => {
    expect(breadcrumb('member', 'FORECAST')).toEqual([]);
    expect(breadcrumb('pro', 'LAB')).toEqual([]);
    expect(pageTitle('member', 'LAB')).toBe('');
    expect(breadcrumb('owner', 'INCONNUE')).toEqual([]);
  });
});

describe('navigation : verrou d\'offre et titre de l\'onglet', () => {
  const recruitment = NAV_GROUPS.flatMap(g => g.items).find(i => i.view === 'RECRUITMENT')!;
  const dashboard = NAV_GROUPS.flatMap(g => g.items).find(i => i.view === 'DASHBOARD')!;

  it('verrouillée seulement quand les droits remis par le serveur ne contiennent pas la fonction', () => {
    expect(isLocked(recruitment, () => false)).toBe(true);
    expect(isLocked(recruitment, f => f === 'recruitment.use')).toBe(false);
    // Une page sans fonction d'offre n'est jamais verrouillée
    expect(isLocked(dashboard, () => false)).toBe(false);
  });

  it('titre de l\'onglet : page puis Tessera ; une vue hors navigation ou réservée garde la marque seule', () => {
    expect(documentTitle('member', 'TEAM_ANALYSIS')).toBe('Analyse d\'équipe · Tessera');
    expect(documentTitle('member', 'PLAYER_DETAIL')).toBe('Fiche joueur · Tessera');
    expect(documentTitle('owner', 'LAB')).toBe('Laboratoire · Tessera');
    expect(documentTitle('member', 'LAB')).toBe('Tessera');
    expect(documentTitle('member', 'INCONNUE')).toBe('Tessera');
  });
});
