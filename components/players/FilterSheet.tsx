/**
 * Tessera - conteneur des filtres avancés de la Base joueurs
 *
 * À partir de 640 px : panneau sous la barre de recherche, comme avant. En dessous : feuille en bas d'écran, dans une
 * boîte de dialogue native (focus gardé à l'intérieur, Échap, arrière-plan inerte), pour que le tableau ne soit pas
 * repoussé hors de l'écran. Motif repris de data-table-filters (openstatusHQ, MIT :
 * `data-table-filter-controls-drawer.tsx`), réécrit sans vaul ni Radix. Le contenu des filtres est le même.
 */
import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';

export const SHEET_QUERY = '(max-width: 639px)';

interface FilterSheetProps {
  open: boolean;
  onClose: () => void;
  resultCount: number;
  children: React.ReactNode;
  /** Force la feuille (tests de rendu statique) */
  forceSheet?: boolean;
}

export const FilterSheet: React.FC<FilterSheetProps> = ({ open, onClose, resultCount, children, forceSheet }) => {
  const [narrow, setNarrow] = useState(() => forceSheet ?? (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(SHEET_QUERY).matches));
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (forceSheet !== undefined || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia(SHEET_QUERY);
    const update = () => setNarrow(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, [forceSheet]);

  const sheet = open && narrow;
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (sheet && !dialog.open) dialog.showModal?.();
    if (!sheet && dialog.open) dialog.close();
  }, [sheet]);

  if (!open) return null;
  if (!narrow) return <div className="sv-panel p-3 animate-fade-in-down">{children}</div>;

  return (
    <dialog ref={ref} aria-label="Filtres" onClose={onClose} onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      className="sv-sheet fixed inset-x-0 bottom-0 top-auto m-0 w-full max-w-none max-h-[calc(100dvh-3rem)] p-0 bg-surface text-ink-2 border-t border-line-strong rounded-t-lg backdrop:bg-canvas/70">
      <div className="flex flex-col max-h-[calc(100dvh-3rem)]">
        <div className="shrink-0 flex items-center justify-between gap-2 h-12 pl-4 pr-1.5 border-b border-line">
          <h2 className="text-sm font-semibold text-ink">Filtres</h2>
          <button type="button" onClick={onClose} className="inline-flex items-center justify-center w-11 h-11 rounded-md text-ink-2 hover:text-ink hover:bg-raised/60" aria-label="Fermer les filtres">
            <X className="w-5 h-5" aria-hidden />
          </button>
        </div>
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4">{children}</div>
        <div className="shrink-0 p-3 border-t border-line">
          <button type="button" onClick={onClose} className="sv-btn sv-btn-primary w-full !h-11">
            Afficher {resultCount.toLocaleString('fr-FR')} {resultCount > 1 ? 'joueurs' : 'joueur'}
          </button>
        </div>
      </div>
    </dialog>
  );
};
