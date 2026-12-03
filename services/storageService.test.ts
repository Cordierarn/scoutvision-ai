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
