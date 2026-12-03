/**
 * Tessera - moteur de la Base joueurs (recherche, filtres, tri, colonnes), hors React pour rester testable
 *
 * Aucun calcul de modèle ici : le moteur ne fait que retenir et ordonner les lignes du pipeline. Les règles sont
 * celles de la page depuis son gel : une valeur absente ne correspond jamais à un filtre et se range toujours
 * en fin de tri (elle n'est jamais comptée comme 0) ; le texte se trie selon l'ordre alphabétique français.
 */
import { PlayerData } from '../types';
import { userStorage, StorageLike } from '../services/userStorage';
import { groupMetrics } from './metricCategories';
import { NumericCondition, matchesConditions } from './playerFilters';
import { MissingField, ProfileFilters, applyProfileFilters } from './profileFilters';

export type SortOrder = 'asc' | 'desc';

export interface PlayerTableQuery {
  search: string;
  position: string;                 // 'All' : tous les postes
  conditions: NumericCondition[];
  profile: ProfileFilters;
  sortField: string;
  sortOrder: SortOrder;
}

/** Joueurs retenus par la recherche et les filtres, dans l'ordre du tri ; `missing` : écartés faute de donnée, par champ */
export function filterAndSortPlayers(data: PlayerData[], q: PlayerTableQuery): { list: PlayerData[]; missing: Record<MissingField, number> } {
  let result = [...data];

  // Recherche sur le nom du joueur ou du club
  if (q.search) {
    const lower = q.search.toLowerCase();
    result = result.filter(p => {
      const playerName = typeof p.Player === 'string' ? p.Player.toLowerCase() : '';
      const teamName = typeof p.Team === 'string' ? p.Team.toLowerCase() : '';
      return playerName.includes(lower) || teamName.includes(lower);
    });
  }

  if (q.position !== 'All') result = result.filter(p => p.Position === q.position);

  // Conditions numériques : une valeur absente ne correspond jamais (elle n'est pas comptée comme 0)
  if (q.conditions.length > 0) result = result.filter(p => matchesConditions(p as unknown as Record<string, unknown>, q.conditions));

  // Filtres qualitatifs : une valeur absente ne correspond pas ; écartés faute de donnée comptés par champ
  const prof = applyProfileFilters(result, q.profile);
  result = prof.rows;

  // Tri : valeurs absentes toujours en fin de liste, texte selon l'ordre alphabétique français
  const dir = q.sortOrder === 'asc' ? 1 : -1;
  const field = q.sortField as keyof PlayerData;
  result.sort((a, b) => {
    const valA = a[field];
    const valB = b[field];
    const missingA = valA === undefined || valA === null || valA === '';
    const missingB = valB === undefined || valB === null || valB === '';
    if (missingA || missingB) return missingA === missingB ? 0 : missingA ? 1 : -1;
    if (typeof valA === 'string' && typeof valB === 'string') return dir * valA.localeCompare(valB, 'fr');
    if (valA < valB) return -dir;
    if (valA > valB) return dir;
    return 0;
  });

  return { list: result, missing: prof.missing };
}

const TEXT_FIELDS = new Set(['Player', 'Team', 'Position']);

/** Tri après un clic sur un en-tête : même colonne, le sens s'inverse ; autre colonne, A → Z pour le texte, du plus grand au plus petit pour les nombres */
export function nextSort(current: { field: string; order: SortOrder }, clicked: string): { field: string; order: SortOrder } {
  if (current.field === clicked) return { field: clicked, order: current.order === 'asc' ? 'desc' : 'asc' };
  return { field: clicked, order: TEXT_FIELDS.has(clicked) ? 'asc' : 'desc' };
}

/** Effectif par poste dans les données chargées (affiché à côté de chaque poste du filtre) */
export function positionCounts(data: PlayerData[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of data) if (p.Position) counts.set(p.Position, (counts.get(p.Position) ?? 0) + 1);
  return counts;
}

/** Bornes d'une condition numérique, en clair (« ≥ 5 », « 5 – 8 ») */
export function conditionRange(c: Pick<NumericCondition, 'min' | 'max'>): string {
  const min = c.min === '' ? null : String(c.min).replace('.', ','), max = c.max === '' ? null : String(c.max).replace('.', ',');
  if (min !== null && max !== null) return `${min} – ${max}`;
  if (min !== null) return `≥ ${min}`;
  if (max !== null) return `≤ ${max}`;
  return 'sans borne';
}

/* ---- Colonnes ---- */

/** Toujours affichées : absentes de la préférence enregistrée */
export const LOCKED_STATS = ['xG', 'xA'];
/** Colonnes de contexte, affichées avant les statistiques */
export const CONTEXT_COLUMNS = ['Contract expires', 'Minutes played'];
export const DEFAULT_COLUMNS = ['Minutes played', 'Rating'];
export const MAX_EXTRA_STATS = 8;
// Préférences versionnées : une version précédente ou illisible revient aux colonnes par défaut.
// Clé, version et forme inchangées depuis le gel de la page : aucune préférence enregistrée n'est perdue.
export const COLUMNS_KEY = 'scoutvision_db_columns';
export const COLUMNS_VERSION = 2;

export function loadExtraStats(storage: StorageLike | null = userStorage()): string[] {
  try {
    const saved = JSON.parse(storage?.getItem(COLUMNS_KEY) ?? 'null');
    if (saved?.version === COLUMNS_VERSION && Array.isArray(saved.columns)) {
      const keys: string[] = saved.columns.filter((k: unknown): k is string => typeof k === 'string' && !LOCKED_STATS.includes(k));
      return Array.from(new Set(keys)).slice(0, MAX_EXTRA_STATS);
    }
  } catch { /* stockage indisponible ou illisible : colonnes par défaut */ }
  return DEFAULT_COLUMNS;
}

export function saveExtraStats(keys: string[], storage: StorageLike | null = userStorage()): void {
  try { storage?.setItem(COLUMNS_KEY, JSON.stringify({ version: COLUMNS_VERSION, columns: keys })); } catch { /* non bloquant */ }
}

/** Coche ou décoche une colonne : l'ordre d'ajout est conservé, une colonne verrouillée ou au-delà du maximum est ignorée */
export function toggleColumn(selected: string[], key: string, max = MAX_EXTRA_STATS): string[] {
  if (LOCKED_STATS.includes(key)) return selected;
  if (selected.includes(key)) return selected.filter(k => k !== key);
  return selected.length < max ? [...selected, key] : selected;
}

export interface ColumnOption { key: string; label: string; locked: boolean }
export interface ColumnGroup { id: string; label: string; options: ColumnOption[] }

/**
 * Colonnes proposées, rangées par famille (contexte, puis les catégories de métriques de la fiche joueur) et
 * réduites à la recherche (libellé français ou nom de la donnée). Aucune colonne disponible n'est perdue.
 */
export function columnGroups(metricKeys: string[], search: string, label: (key: string) => string): ColumnGroup[] {
  const needle = search.trim().toLowerCase();
  const match = (k: string) => !needle || k.toLowerCase().includes(needle) || label(k).toLowerCase().includes(needle);
  const option = (k: string): ColumnOption => ({ key: k, label: label(k), locked: LOCKED_STATS.includes(k) });
  const metrics = metricKeys.filter(k => !CONTEXT_COLUMNS.includes(k));
  const groups: ColumnGroup[] = [
    { id: 'context', label: 'Contexte', options: CONTEXT_COLUMNS.slice().reverse().filter(match).map(option) },
    ...groupMetrics(metrics).map(g => ({ id: g.category.id, label: g.category.label, options: g.keys.filter(match).map(option) })),
  ];
  return groups.filter(g => g.options.length > 0);
}

/** Option active suivante au clavier (flèches) ; reste dans la liste, sans boucler */
export function moveActive(keys: string[], current: string | null, delta: number): string | null {
  if (keys.length === 0) return null;
  const index = current === null ? -1 : keys.indexOf(current);
  if (index === -1) return delta > 0 ? keys[0] : keys[keys.length - 1];
  return keys[Math.max(0, Math.min(keys.length - 1, index + delta))];
}
