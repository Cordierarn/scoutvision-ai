/**
 * ScoutVision - Recrutement : colonnes retirées de la liste des candidats, gardées dans l'espace du compte
 * (services/userStorage). Préférence d'affichage seulement : aucune donnée, aucun droit.
 */

import { userStorage } from '../../services/userStorage';
import type { CandidateColumnId } from './candidateColumns';

const KEY = 'scoutvision_recruitment_columns';
/** Colonnes que l'on peut retirer ; le joueur et la projection restent toujours affichés */
export const HIDEABLE_COLUMNS: CandidateColumnId[] = ['age', 'club', 'gain', 'value', 'estimate', 'complement', 'signals'];

/** Lecture tolérante : tout ce qui n'est pas une liste de colonnes connues est ignoré */
export function parseHiddenColumns(raw: string | null): CandidateColumnId[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? HIDEABLE_COLUMNS.filter(id => parsed.includes(id)) : [];
  } catch { return []; }
}

export function readHiddenColumns(): CandidateColumnId[] {
  try { return parseHiddenColumns(userStorage()?.getItem(KEY) ?? null); } catch { return []; }
}

export function writeHiddenColumns(hidden: CandidateColumnId[]): void {
  try {
    const storage = userStorage();
    if (hidden.length === 0) storage?.removeItem(KEY);
    else storage?.setItem(KEY, JSON.stringify(HIDEABLE_COLUMNS.filter(id => hidden.includes(id))));
  } catch { /* stockage indisponible : le choix vaut pour la session */ }
}
