/** Rendu statique de la Base joueurs : hiérarchie, tri, résultats, états vides, droits (joueurs et clubs fictifs) */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import PlayerList from './PlayerList';
import { PlayerData, getPlayerSeasonId } from '../types';
import { DATA_RIGHTS, PLANS, publicSummary, resolveEntitlements } from '../server/entitlements/plans';
import { parseEntitlements, setEntitlements } from '../services/entitlements';
import { setPendingSharedFilters } from '../utils/savedFilters';
import { EMPTY_PROFILE } from '../utils/profileFilters';

// Horloge injectée : le résumé d'offre ne dépend pas de la date du jour
const NOW = Date.UTC(2026, 0, 15, 12);
const summaryOf = (plan: string) => publicSummary(resolveEntitlements({ owner: false, assignment: { plan, validUntil: null }, now: NOW, rights: DATA_RIGHTS }), []);
const row = (o: Record<string, unknown>) => o as unknown as PlayerData;
const data: PlayerData[] = [
  row({ 'Player ID': 'p1', 'Team ID': 't1', Player: 'Alban Testard', Team: 'Club Fictif A', Competition: 'AAA', League: 'AAA 2026-27', Position: 'ST', Age: 24, 'Minutes played': 900, xG: 6.5, xA: 1.2, Rating: 7.1, 'Rating pct': 80 }),
  row({ 'Player ID': 'p2', 'Team ID': 't2', Player: 'Basile Essai', Team: 'Club Fictif B', Competition: 'BBB', League: 'BBB 2026-27', Position: 'GK', Age: 31, 'Minutes played': 2700, xG: 0, xA: 0 }),
  row({ 'Player ID': 'p3', 'Team ID': 't1', Player: 'Côme Exemple', Team: 'Club Fictif A', Competition: 'AAA', League: 'AAA 2026-27', Position: 'ST', 'Minutes played': 1800, xG: 2.25, xA: 0.4, Rating: 6.4 }),
];
const render = (selectedId?: string) => renderToStaticMarkup(<PlayerList data={data} onSelectPlayer={() => {}} selectedId={selectedId} />);
const shared = (over: Record<string, unknown>) => setPendingSharedFilters({ page: 'players', data: { searchTerm: '', positionFilter: 'All', sortField: 'Minutes played', sortOrder: 'desc', conditions: [], profile: EMPTY_PROFILE, ...over } } as never);
const names = (html: string) => [...html.matchAll(/aria-label="Ouvrir la fiche de ([^"]+)"/g)].map(m => m[1]);

afterEach(() => { setEntitlements(null); setPendingSharedFilters(null); });

describe('PlayerList : hiérarchie de la page', () => {
  it('contexte : titre, saison, périmètre des données, nombre de résultats', () => {
    const html = render();
    expect(html).toMatch(/<h1[^>]*>.*Base joueurs<\/h1>/s);
    expect(html).toMatch(/data-db="scope"[^>]*>Saison <span[^>]*>2026\/27<\/span>/);
    expect(html).toMatch(/data-db="scope".*?<span[^>]*>3<\/span> joueurs.*?<span[^>]*>2<\/span> compétitions/s);
    expect(html).toMatch(/data-db="count"[^>]*><span[^>]*>3<\/span> joueurs/);
    expect(html).toMatch(/role="status" aria-live="polite"[^>]*>3 joueurs correspondent aux critères\./);
  });

  it('recherche, poste avec effectifs, filtres : contrôles nommés', () => {
    const html = render();
    expect(html).toContain('aria-label="Rechercher un joueur ou un club"');
    expect(html).toMatch(/<select[^>]*aria-label="Poste"/);
    expect(html).toContain('Avant-centre (2)');
    expect(html).toContain('Gardien (1)');
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>.*?Filtres/s);
    expect(html).not.toContain('Filtres actifs');
    expect(html).not.toContain('Effacer la recherche');
  });

  it('tableau : légende, en-têtes de colonne, tri porté par aria-sort, icône de tri toujours présente', () => {
    const html = render();
    expect(html).toMatch(/<table[^>]*aria-rowcount="4"[^>]*aria-describedby="base-joueurs-legende"/);
    expect(html).toMatch(/<caption class="sr-only">Joueurs, saison 2026\/27\./);
    const heads = [...html.matchAll(/<th scope="col" aria-sort="(\w+)"/g)].map(m => m[1]);
    // Joueur, Âge, Poste, Club, Valeur, Min, xG, xA, Note
    expect(heads).toHaveLength(9);
    expect(heads.filter(h => h === 'descending')).toHaveLength(1);
    expect(heads.filter(h => h === 'none')).toHaveLength(8);
    expect(html).toMatch(/aria-sort="descending"[^>]*title="Minutes jouées : trier"/);
    expect(html.match(/lucide-chevrons-up-down/g)).toHaveLength(8);
    expect(html.match(/lucide-chevron-down /g)?.length).toBeGreaterThanOrEqual(1);
    expect(names(html)).toEqual(['Basile Essai', 'Côme Exemple', 'Alban Testard']);
  });

  it('légende : percentile expliqué, donnée absente jamais comptée comme zéro, lignes affichées', () => {
    const html = render();
    expect(html).toMatch(/id="base-joueurs-legende"/);
    expect(html).toContain('percentile de la note');
    expect(html).toContain('jamais comptée comme zéro');
    expect(html).toMatch(/3 sur 3 affichés/);
  });

  it('clavier : une seule ligne atteinte par Tab (la première, ou le dernier joueur consulté)', () => {
    const html = render();
    expect(html.match(/<tr[^>]*tabindex="0"/g)).toHaveLength(1);
    expect(html).toMatch(/<tr[^>]*tabindex="0"[^>]*aria-label="Ouvrir la fiche de Basile Essai"/);
    const back = render(getPlayerSeasonId(data[0]));
    expect(back).toMatch(/<tr[^>]*tabindex="0"[^>]*aria-label="Ouvrir la fiche de Alban Testard"[^>]*aria-current="true"/);
    expect(back.match(/<tr[^>]*tabindex="0"/g)).toHaveLength(1);
  });
});

describe('PlayerList : filtres et tri reçus (lien de partage, filtre enregistré)', () => {
  it('filtres actifs toujours visibles, chacun retirable, et rapport au total', () => {
    shared({ searchTerm: 'fictif a', positionFilter: 'ST', conditions: [{ key: 'xG', min: 5, max: '' }] });
    const html = render();
    expect(names(html)).toEqual(['Alban Testard']);
    expect(html).toContain('Filtres actifs');
    expect(html).toContain('aria-label="Effacer la recherche"');
    expect(html).toContain('aria-label="Retirer le filtre Avant-centre"');
    expect(html).toMatch(/aria-label="Retirer la condition [^"]+"/);
    expect(html).toContain('≥ 5');
    expect(html).toMatch(/data-db="count"[^>]*><span[^>]*>1<\/span><span> sur <span[^>]*>3<\/span><\/span> joueurs/);
    expect(html).toContain('1 joueur correspond aux critères.');
    expect(html).toMatch(/<button[^>]*aria-expanded="true"[^>]*>.*?Filtres/s);
  });

  it('tri reçu : sens annoncé sur la bonne colonne, mêmes règles (absents en fin)', () => {
    shared({ sortField: 'Rating', sortOrder: 'asc' });
    const html = render();
    expect(html).toMatch(/aria-sort="ascending"[^>]*>(?:(?!<\/th>).)*Note/s);
    expect(names(html)).toEqual(['Côme Exemple', 'Alban Testard', 'Basile Essai']);
  });

  it('aucun résultat : état vide expliqué, avec remise à zéro ; aucune ligne, aucune légende de lignes', () => {
    shared({ searchTerm: 'introuvable' });
    const html = render();
    expect(names(html)).toEqual([]);
    expect(html).toContain('Aucun joueur ne correspond à ces critères.');
    expect(html).toContain('Élargissez la recherche ou retirez un filtre.');
    expect(html.match(/Tout effacer/g)).toHaveLength(2);
    expect(html).toMatch(/data-db="count"[^>]*><span[^>]*>0<\/span>/);
    expect(html).toContain('0 joueur correspond aux critères.');
    expect(html).not.toContain('affichés');
  });
});

describe('PlayerList : droits de l\'offre (confort d\'affichage, le serveur décide)', () => {
  const plan = (id: 'free' | 'pro') => setEntitlements(parseEntitlements(JSON.parse(JSON.stringify(summaryOf(id)))));

  it('sans droits remis ou offre Pro : export proposé, périmètre complet non mentionné', () => {
    for (const set of [() => setEntitlements(null), () => plan('pro')]) {
      set();
      const html = render();
      expect(html).toContain('aria-label="Exporter en CSV les 500 premiers résultats"');
      expect(html).not.toContain('périmètre de votre offre');
    }
  });

  it('offre Free : export remplacé par la mention de l\'offre, périmètre rappelé', () => {
    plan('free');
    const html = render();
    expect(html).not.toContain('Exporter en CSV');
    expect(html).toContain(PLANS.pro.label);
    expect(html).toContain('périmètre de votre offre : saison en cours, 5 compétitions');
  });
});
