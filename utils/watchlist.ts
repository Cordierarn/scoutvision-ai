/**
 * Tessera - Liste de suivi : lecture des lignes enregistrées (recherche, libellés, valeurs absentes)
 *
 * La liste garde la ligne joueur-saison telle qu'elle était le jour de l'ajout (`services/storageService.ts`) :
 * rien n'est recalculé ici. Une valeur absente reste absente (`null`, affichée « – »), jamais zéro.
 */
import { PlayerData } from '../types';
import type { WatchlistPlayer } from '../services/storageService';

export const MISSING = '–';

const INTEGER = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const ADDED = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });

/** Minuscules sans signes diacritiques : « Élian » se trouve en tapant « elian » */
const fold = (value: unknown) => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('fr');

/** Nombre lu dans la ligne enregistrée ; null s'il manque ou n'est pas un nombre fini (jamais 0 par défaut) */
export function storedNumber(player: PlayerData, key: string): number | null {
  const v = player[key];
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') { const n = Number(v); return Number.isFinite(n) ? n : null; }
  return null;
}

/** Entier au format français, « – » si la valeur manque */
export const integerLabel = (value: number | null): string => (value === null ? MISSING : INTEGER.format(value));

/** Fin de contrat « 06/2027 » d'après une date « 2027-06-30 » ; « – » si elle manque ou n'est pas une date */
export function contractLabel(value: unknown): string {
  const m = /^(\d{4})-(\d{2})/.exec(String(value ?? ''));
  return m ? `${m[2]}/${m[1]}` : MISSING;
}

/** Date d'ajout « 4 déc. 2026 » ; « – » si elle est illisible */
export function addedLabel(iso: string | undefined): string {
  if (!iso) return MISSING;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? MISSING : ADDED.format(d);
}

/** Tags présents dans la liste, par ordre alphabétique */
export function watchlistTags(list: WatchlistPlayer[]): string[] {
  return [...new Set(list.flatMap(w => w.tags ?? []))].sort((a, b) => a.localeCompare(b, 'fr'));
}

/** Recherche sur le nom du joueur et du club (sans tenir compte des accents ni de la casse) et filtre par tag ; l'ordre d'ajout est conservé */
export function filterWatchlist(list: WatchlistPlayer[], query: string, tag = ''): WatchlistPlayer[] {
  const q = fold(query.trim());
  return list.filter(w => (!q || fold(w.player.Player).includes(q) || fold(w.player.Team).includes(q)) && (!tag || (w.tags ?? []).includes(tag)));
}

/** « 1 joueur suivi », « 17 joueurs suivis » */
export const followedLabel = (n: number): string => `${INTEGER.format(n)} joueur${n > 1 ? 's' : ''} suivi${n > 1 ? 's' : ''}`;
