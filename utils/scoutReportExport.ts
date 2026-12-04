/**
 * Tessera - export PDF d'un dossier, chargé à la demande
 *
 * Le moteur PDF (jsPDF) et ses polices ne servent qu'au moment d'un export : les écrans passent par ce module, qui
 * ne charge utils/scoutReportPdf.ts qu'au premier appel. Aucune autre page ne télécharge le moteur.
 */

import type { ScoutReportRecord } from '../types/scoutReport';
import { can, currentEntitlements, lockedMessage } from '../services/entitlements';
import type { PdfAudit, PdfMode, PdfOptions } from './scoutReportPdf';

export type { PdfMode, PdfOptions };

/**
 * Valeur de marché, contrat et estimation (source tierce) : phrase d'indisponibilité si le compte n'y a pas droit.
 * Le serveur ne remet déjà pas ces champs à un tel compte ; un dossier importé ou un ancien snapshot peut pourtant les
 * contenir, et le document ne doit pas les imprimer.
 */
export const marketWithheldText = (): string | undefined =>
  (can('market.values') ? undefined : lockedMessage('Valeur de marché, contrat et estimation', currentEntitlements(), 'market.values'));

/** Télécharge le PDF du dossier ; lève si le moteur ne peut pas être chargé (hors ligne) ou si la composition échoue */
export async function downloadReportPdf(record: ScoutReportRecord, options: PdfOptions = {}): Promise<{ fileName: string; pages: number; audit: PdfAudit }> {
  const { downloadReportPdf: download } = await import('./scoutReportPdf');
  return download(record, { marketWithheld: marketWithheldText(), ...options });
}
