/**
 * Tessera - polices de marque des documents PDF (thème papier)
 *
 * IBM Plex Sans (corps 400, titres et valeurs 600) et Newsreader (titre du rapport), chargées à l'export seulement :
 * aucune page ne les télécharge avant. Les fichiers sont servis par l'application (styles/fonts/pdf, même origine).
 * Si le chargement échoue (hors ligne, navigateur sans DecompressionStream), le document est composé avec les polices
 * standard du PDF et le dit dans sa note de méthodologie : l'export ne dépend jamais d'une police.
 */

import sansUrl from '../styles/fonts/pdf/IBMPlexSans-Regular.woff?url';
import sansBoldUrl from '../styles/fonts/pdf/IBMPlexSans-SemiBold.woff?url';
import serifUrl from '../styles/fonts/pdf/Newsreader-Medium.woff?url';
import { binaryString, canReadWoff, woffToSfnt } from './woff';
import type { PdfFonts } from './scoutReportPdfKit';

/** Polices prêtes pour jsPDF à partir des fichiers WOFF */
export async function decodePdfFonts(files: { sans: Uint8Array; sansBold: Uint8Array; serif: Uint8Array }): Promise<PdfFonts> {
  const [sans, sansBold, serif] = await Promise.all([woffToSfnt(files.sans), woffToSfnt(files.sansBold), woffToSfnt(files.serif)]);
  return { sans: binaryString(sans), sansBold: binaryString(sansBold), serif: binaryString(serif) };
}

let cache: Promise<PdfFonts | undefined> | undefined;

/** Polices du document, chargées une fois par session ; undefined si elles ne peuvent pas l'être (jamais d'exception) */
export function loadPdfFonts(timeoutMs = 8000): Promise<PdfFonts | undefined> {
  if (cache) return cache;
  const load = async (): Promise<PdfFonts | undefined> => {
    if (typeof fetch !== 'function' || !canReadWoff()) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const read = async (url: string) => {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) throw new Error(`police ${res.status}`);
        return new Uint8Array(await res.arrayBuffer());
      };
      const [sans, sansBold, serif] = await Promise.all([read(sansUrl), read(sansBoldUrl), read(serifUrl)]);
      return await decodePdfFonts({ sans, sansBold, serif });
    } catch {
      return undefined;
    } finally {
      clearTimeout(timer);
    }
  };
  cache = load().then(fonts => { if (!fonts) cache = undefined; return fonts; });   // un échec n'est pas mis en cache
  return cache;
}
