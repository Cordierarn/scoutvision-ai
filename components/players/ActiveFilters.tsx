/**
 * Tessera - filtres actifs de la Base joueurs, toujours visibles sous la barre de recherche
 *
 * Motif repris de tablecn (sadmann7/tablecn, MIT : `data-table-filter-menu.tsx`, `data-table-toolbar.tsx`) et de
 * data-table-filters (openstatusHQ, MIT : `data-table-reset-button.tsx`), réécrit : une liste de puces nommées,
 * chacune retirable au clavier, et un seul bouton qui remet tout à zéro, recherche comprise. Rien n'est rendu sans
 * filtre actif.
 */
import React from 'react';
import { X } from 'lucide-react';

export interface ActiveFilter {
  id: string;
  /** Texte de la puce (« xG ≥ 5 ») */
  label: React.ReactNode;
  /** Nom complet pour le bouton de retrait (« Retirer la condition xG ») */
  removeLabel: string;
  onRemove: () => void;
}

export const ActiveFilters: React.FC<{ filters: ActiveFilter[]; onReset: () => void; className?: string }> = ({ filters, onReset, className = '' }) => {
  if (filters.length === 0) return null;
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      <span className="text-xs text-ink-3" id="filtres-actifs">Filtres actifs</span>
      <ul className="contents" aria-labelledby="filtres-actifs">
        {filters.map(f => (
          <li key={f.id} className="contents">
            <button type="button" onClick={f.onRemove} className="sv-chip sv-chip-on max-w-full" aria-label={f.removeLabel} title={f.removeLabel}>
              <span className="truncate">{f.label}</span> <X className="w-3.5 h-3.5 shrink-0" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      <button type="button" onClick={onReset} className="sv-btn sv-btn-ghost sv-btn-sm">Tout effacer</button>
    </div>
  );
};
