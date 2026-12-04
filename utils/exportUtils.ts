import { PlayerData } from '../types';
import { can, lockedMessage } from '../services/entitlements';

/** Début de cellule interprété comme une formule par les tableurs (=, +, -, @, tabulation, retour chariot) */
const FORMULA_START = /^[=+\-@\t\r]/;
/** Nombre écrit en texte (« -3.5 », « +2 ») : jamais une formule, laissé tel quel */
const PLAIN_NUMBER = /^[+-]?(\d+([.,]\d+)?|[.,]\d+)([eE][+-]?\d+)?$/;

/**
 * Cellule CSV. Texte entre guillemets (guillemets doublés) ; un texte qui commencerait une formule
 * est précédé d'une apostrophe (neutralisation recommandée par l'OWASP contre l'injection de formules :
 * le tableur l'affiche comme du texte). Nombres et valeurs absentes inchangés.
 */
export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') return String(value);
  const safe = FORMULA_START.test(value) && !PLAIN_NUMBER.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** Contenu CSV (sans BOM) : ligne d'en-têtes puis une ligne par joueur */
export function buildCsv(players: PlayerData[], headers: string[]): string {
  const csvRows = [headers.map(h => `"${h}"`).join(',')];
  players.forEach(player => csvRows.push(headers.map(header => csvCell(player[header])).join(',')));
  return csvRows.join('\n');
}

/** Résultat d'un export : fichier remis (nombre de lignes, nom), ou raison pour laquelle aucun fichier n'a été créé */
export type CsvExportResult =
  | { ok: true; rows: number; fileName: string }
  | { ok: false; reason: 'locked' | 'empty' | 'failed'; message: string };

/**
 * Exporte des lignes joueur en CSV (BOM UTF-8, virgules, une ligne d'en-têtes) et renvoie ce qui s'est passé.
 * `notify` reçoit le message quand aucun fichier n'est créé : boîte d'alerte par défaut ; une page qui affiche
 * elle-même le résultat (zone d'état annoncée) passe sa propre fonction. Le contenu du fichier ne dépend pas de `notify`.
 */
export function exportToCSV(
  players: PlayerData[],
  filename: string = 'players_export',
  columns?: string[],
  notify: (message: string) => void = message => alert(message),
): CsvExportResult {
  const refuse = (reason: 'locked' | 'empty' | 'failed', message: string): CsvExportResult => { notify(message); return { ok: false, reason, message }; };
  // Export absent de l'offre du compte : aucun fichier n'est créé (les boutons ne sont pas proposés non plus)
  if (!can('export.csv')) return refuse('locked', lockedMessage('Export CSV'));
  if (players.length === 0) return refuse('empty', 'Aucun joueur à exporter');

  // Determine columns to export
  const headers = columns || Object.keys(players[0]);
  const fileName = `${filename}_${new Date().toISOString().split('T')[0]}.csv`;
  try {
    const csvContent = buildCsv(players, headers);

    // Create and download file
    const blob = new Blob(['\ufeff' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } catch {
    return refuse('failed', 'Le fichier CSV n\'a pas pu être créé. Réessayez.');
  }
  return { ok: true, rows: players.length, fileName };
}

/**
 * Export du Chasseur de pépites : rang, rôle et indice du rôle, puis les colonnes habituelles
 * et les critères éliminatoires du rôle
 */
export function exportProspects(
  rows: { player: PlayerData; rank: number; index: number }[],
  roleName: string,
  metricColumns: string[]
): void {
  const baseColumns = ['Player', 'Team', 'Position', 'Age', 'Minutes played', 'Market value', 'League'];
  const columns = ['Rang', 'Rôle', 'Indice du rôle', ...baseColumns, ...metricColumns];
  const records = rows.map(({ player, rank, index }) => ({ ...player, 'Rang': rank, 'Rôle': roleName, 'Indice du rôle': index } as PlayerData));
  const sanitizedRole = roleName.replace(/[^a-zA-Z0-9]/g, '_');
  exportToCSV(records, `prospects_${sanitizedRole}`, columns);
}
