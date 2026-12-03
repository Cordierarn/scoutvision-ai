import { PlayerData, getPlayerSeasonId } from '../types';
import { userStorage } from './userStorage';

const WATCHLIST_KEY = 'scoutvision_watchlist';
/** Événement émis à chaque écriture de la liste de suivi dans cet onglet (le compteur de la navigation l'écoute) */
export const WATCHLIST_EVENT = 'tessera:watchlist';

function notifyWatchlist(): void {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') window.dispatchEvent(new Event(WATCHLIST_EVENT));
}

function saveWatchlist(watchlist: WatchlistPlayer[]): void {
  userStorage()?.setItem(WATCHLIST_KEY, JSON.stringify(watchlist));
  notifyWatchlist();
}

export interface WatchlistPlayer {
  player: PlayerData;
  addedAt: string;
  notes: string;
  tags: string[];
}

// ============ WATCHLIST ============

export function getWatchlist(): WatchlistPlayer[] {
  try {
    const stored = userStorage()?.getItem(WATCHLIST_KEY);
    return stored ? JSON.parse(stored) : [];
  } catch (e) {
    console.error('Failed to load watchlist', e);
    return [];
  }
}

export function addToWatchlist(player: PlayerData, notes: string = '', tags: string[] = []): boolean {
  const watchlist = getWatchlist();
  const playerId = getPlayerSeasonId(player);
  
  // Check if already exists
  if (watchlist.some(w => getPlayerSeasonId(w.player) === playerId)) {
    return false; // Already in watchlist
  }
  
  watchlist.push({
    player,
    addedAt: new Date().toISOString(),
    notes,
    tags
  });
  
  saveWatchlist(watchlist);
  return true;
}

export function removeFromWatchlist(player: PlayerData): boolean {
  const watchlist = getWatchlist();
  const playerId = getPlayerSeasonId(player);
  const filtered = watchlist.filter(w => getPlayerSeasonId(w.player) !== playerId);
  
  if (filtered.length === watchlist.length) {
    return false; // Not found
  }
  
  saveWatchlist(filtered);
  return true;
}

export function updateWatchlistNotes(player: PlayerData, notes: string): boolean {
  const watchlist = getWatchlist();
  const playerId = getPlayerSeasonId(player);
  const index = watchlist.findIndex(w => getPlayerSeasonId(w.player) === playerId);
  
  if (index === -1) return false;
  
  watchlist[index].notes = notes;
  saveWatchlist(watchlist);
  return true;
}

export function clearWatchlist(): void {
  userStorage()?.removeItem?.(WATCHLIST_KEY);
  notifyWatchlist();
}
