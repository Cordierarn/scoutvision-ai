/** Liste de suivi : chaque écriture prévient la coque (compteur de la navigation), sans minuterie */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addToWatchlist, clearWatchlist, getWatchlist, removeFromWatchlist, updateWatchlistNotes, WATCHLIST_EVENT } from './storageService';
import { setStorageNamespace } from './userStorage';
import type { PlayerData } from '../types';

const player = { Player: 'Joueur Fictif', Squad: 'Club Fictif', Season: '2425', Competition: 'Ligue fictive' } as unknown as PlayerData;

function fakeWindow() {
  const store = new Map<string, string>();
  const events: string[] = [];
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
  vi.stubGlobal('window', { dispatchEvent: (e: Event) => { events.push(e.type); return true; } });
  setStorageNamespace('s-fictif');
  return events;
}

afterEach(() => { vi.unstubAllGlobals(); setStorageNamespace('__invalide__ !'); });

describe('liste de suivi : événement d\'écriture', () => {
  it('ajout, note, retrait et vidage émettent chacun l\'événement ; une écriture refusée n\'émet rien', () => {
    const events = fakeWindow();
    expect(addToWatchlist(player)).toBe(true);
    expect(getWatchlist()).toHaveLength(1);
    expect(addToWatchlist(player)).toBe(false);
    expect(updateWatchlistNotes(player, 'note fictive')).toBe(true);
    expect(removeFromWatchlist(player)).toBe(true);
    expect(removeFromWatchlist(player)).toBe(false);
    clearWatchlist();
    expect(events).toEqual([WATCHLIST_EVENT, WATCHLIST_EVENT, WATCHLIST_EVENT, WATCHLIST_EVENT]);
    expect(WATCHLIST_EVENT).toBe('tessera:watchlist');
  });
});

describe('liste de suivi : persistance et séparation par compte', () => {
  const second = { Player: 'Second Fictif', 'Player ID': 'p-2', Team: 'Club Fictif', 'Team ID': 't-1', Season: '2425', Competition: 'Ligue fictive' } as unknown as PlayerData;

  function fakeStorage() {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
    return store;
  }

  it('clé et format inchangés : tableau JSON de lignes { player, addedAt, notes, tags }, dans l\'ordre d\'ajout', () => {
    const store = fakeStorage();
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-04T12:00:00.000Z'));
    try {
      setStorageNamespace('');
      addToWatchlist(player, 'première note', ['priorité']);
      addToWatchlist(second);
      // Propriétaire historique : clé d'origine, sans suffixe
      expect([...store.keys()]).toEqual(['scoutvision_watchlist']);
      expect(JSON.parse(store.get('scoutvision_watchlist')!)).toEqual([
        { player, addedAt: '2026-12-04T12:00:00.000Z', notes: 'première note', tags: ['priorité'] },
        { player: second, addedAt: '2026-12-04T12:00:00.000Z', notes: '', tags: [] },
      ]);
      // Relue telle quelle après un rechargement (nouvelle lecture du stockage)
      expect(getWatchlist().map(w => w.player.Player)).toEqual(['Joueur Fictif', 'Second Fictif']);
    } finally { vi.useRealTimers(); }
  });

  it('un retrait ne touche que la ligne joueur-saison visée, la note d\'une autre ligne est conservée', () => {
    fakeStorage(); setStorageNamespace('s-fictif');
    addToWatchlist(player); addToWatchlist(second);
    updateWatchlistNotes(second, 'note conservée');
    expect(removeFromWatchlist(player)).toBe(true);
    expect(getWatchlist()).toHaveLength(1);
    expect(getWatchlist()[0]).toMatchObject({ player: { Player: 'Second Fictif' }, notes: 'note conservée' });
    expect(updateWatchlistNotes(player, 'sans effet')).toBe(false);
  });

  it('deux comptes dans le même navigateur : chacun sa liste, vider l\'une ne vide pas l\'autre', () => {
    const store = fakeStorage();
    setStorageNamespace('s-compte-a'); addToWatchlist(player);
    setStorageNamespace('s-compte-b');
    expect(getWatchlist()).toEqual([]);
    addToWatchlist(second);
    expect([...store.keys()].sort()).toEqual(['scoutvision_watchlist::s-compte-a', 'scoutvision_watchlist::s-compte-b']);
    clearWatchlist();
    expect(getWatchlist()).toEqual([]);
    setStorageNamespace('s-compte-a');
    expect(getWatchlist().map(w => w.player.Player)).toEqual(['Joueur Fictif']);
  });

  it('aucun compte identifié : lecture vide, écriture ignorée ; stockage illisible : liste vide sans exception', () => {
    const store = fakeStorage();
    expect(addToWatchlist(player)).toBe(true);
    expect(store.size).toBe(0);
    expect(getWatchlist()).toEqual([]);
    setStorageNamespace('s-fictif');
    store.set('scoutvision_watchlist::s-fictif', '{ pas du JSON');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(getWatchlist()).toEqual([]);
    error.mockRestore();
  });
});
