/** Liste de suivi : lecture des lignes enregistrées (joueurs et clubs fictifs) */
import { describe, expect, it } from 'vitest';
import type { PlayerData } from '../types';
import type { WatchlistPlayer } from '../services/storageService';
import { MISSING, addedLabel, contractLabel, filterWatchlist, followedLabel, integerLabel, storedNumber, watchlistTags } from './watchlist';

const row = (o: Record<string, unknown>) => o as unknown as PlayerData;
const item = (player: Record<string, unknown>, tags: string[] = [], notes = ''): WatchlistPlayer => ({ player: row(player), addedAt: '2026-12-04T12:00:00.000Z', notes, tags });

describe('valeurs de la ligne enregistrée', () => {
  it('une valeur absente reste absente : jamais zéro', () => {
    const player = row({ Player: 'Élian Marchetti', 'Minutes played': undefined, Age: null, 'Market value': '', Rating: 'n/a' });
    for (const key of ['Minutes played', 'Age', 'Market value', 'Rating', 'Colonne inconnue']) expect(storedNumber(player, key), key).toBeNull();
    expect(integerLabel(storedNumber(player, 'Minutes played'))).toBe(MISSING);
    expect(MISSING).toBe('–');
  });

  it('un vrai zéro reste un zéro, un nombre écrit en texte est lu', () => {
    expect(storedNumber(row({ 'Minutes played': 0 }), 'Minutes played')).toBe(0);
    expect(integerLabel(0)).toBe('0');
    expect(storedNumber(row({ 'Minutes played': '1234' }), 'Minutes played')).toBe(1234);
    expect(storedNumber(row({ 'Minutes played': Number.NaN }), 'Minutes played')).toBeNull();
    expect(storedNumber(row({ 'Minutes played': Infinity }), 'Minutes played')).toBeNull();
  });

  it('entiers au format français', () => {
    expect(integerLabel(3420)).toBe('3 420');
    expect(integerLabel(90)).toBe('90');
  });

  it('fin de contrat : mois et année, « – » sans date lisible', () => {
    expect(contractLabel('2027-06-30')).toBe('06/2027');
    expect(contractLabel('2028-12')).toBe('12/2028');
    for (const bad of [undefined, null, '', 'juin 2027', 0]) expect(contractLabel(bad)).toBe(MISSING);
  });

  it('date d\'ajout au format français, « – » si elle est illisible', () => {
    expect(addedLabel('2026-12-04T12:00:00.000Z')).toBe('4 déc. 2026');
    expect(addedLabel(undefined)).toBe(MISSING);
    expect(addedLabel('pas une date')).toBe(MISSING);
  });

  it('accord du nombre de joueurs suivis', () => {
    expect(followedLabel(1)).toBe('1 joueur suivi');
    expect(followedLabel(17)).toBe('17 joueurs suivis');
    expect(followedLabel(1200)).toBe('1 200 joueurs suivis');
  });
});

describe('recherche et tags', () => {
  const list = [
    item({ Player: 'Élian Marchetti', Team: 'Club Fictif' }, ['priorité']),
    item({ Player: 'Noé Valcourt', Team: 'Union Imaginaire' }, ['à revoir', 'priorité']),
    item({ Player: 'Íñigo Çelik-Ørsted', Team: 'Étoile Inventée' }),
    item({ Player: undefined, Team: undefined }),
  ];

  it('sans recherche ni tag : toute la liste, dans l\'ordre d\'ajout', () => {
    expect(filterWatchlist(list, '', '')).toEqual(list);
    expect(filterWatchlist(list, '   ')).toEqual(list);
  });

  it('nom du joueur ou du club, sans tenir compte des accents ni de la casse', () => {
    expect(filterWatchlist(list, 'elian').map(w => w.player.Player)).toEqual(['Élian Marchetti']);
    expect(filterWatchlist(list, 'IMAGINAIRE').map(w => w.player.Player)).toEqual(['Noé Valcourt']);
    expect(filterWatchlist(list, 'inigo celik').map(w => w.player.Player)).toEqual(['Íñigo Çelik-Ørsted']);
    expect(filterWatchlist(list, 'etoile')).toHaveLength(1);
    expect(filterWatchlist(list, 'introuvable')).toEqual([]);
  });

  it('tag exact, combiné à la recherche ; l\'ordre d\'ajout est conservé', () => {
    expect(filterWatchlist(list, '', 'priorité').map(w => w.player.Player)).toEqual(['Élian Marchetti', 'Noé Valcourt']);
    expect(filterWatchlist(list, 'noe', 'priorité')).toHaveLength(1);
    expect(filterWatchlist(list, 'elian', 'à revoir')).toEqual([]);
  });

  it('tags de la liste, triés, sans doublon ; une ligne sans tags ne casse rien', () => {
    expect(watchlistTags(list)).toEqual(['à revoir', 'priorité']);
    expect(watchlistTags([{ ...list[0], tags: undefined as never }])).toEqual([]);
  });
});
