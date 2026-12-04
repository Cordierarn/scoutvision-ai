/**
 * ScoutVision - Recrutement : menu « Colonnes » de la liste des candidats
 *
 * Choisir les colonnes et lire ce que chacune montre, au même endroit : les explications qui vivaient dans des
 * infobulles d'en-tête (survol seulement) sont ici accessibles au clic, au toucher et au clavier.
 * État porté par TanStack Table (`column.getIsVisible`, `getToggleVisibilityHandler`, `getCanHide`) ; le panneau
 * garde le choix. Popover : recette shadcn/ui sur Radix, habillée par les jetons Tessera (components/ui/Popover).
 */

import React from 'react';
import type { Column } from '@tanstack/react-table';
import { Columns3 } from 'lucide-react';
import { Candidate } from '../../utils/recruitment';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/Popover';
import { CandidateColumnId, CandidateTableMeta, candidateFeatures } from './candidateColumns';

type CandidateColumn = Column<typeof candidateFeatures, Candidate, unknown>;

const ColumnMenu: React.FC<{
  columns: CandidateColumn[];
  meta: CandidateTableMeta;
  /** Colonnes choisies mais retirées faute de place */
  dropped: CandidateColumnId[];
  allVisible: boolean;
  onReset: () => void;
}> = ({ columns, meta, dropped, allVisible, onReset }) => {
  const hidden = columns.filter(c => !c.getIsVisible()).length;
  return (
    <Popover>
      <PopoverTrigger type="button" className="sv-btn sv-btn-ghost sv-btn-sm shrink-0" data-recruit="columns-button">
        <Columns3 className="w-3.5 h-3.5" aria-hidden /> Colonnes
        {hidden > 0 && <span className="num text-ink-3">({columns.length - hidden}/{columns.length})</span>}
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Colonnes de la liste" data-recruit="columns-menu"
        className="w-[min(22rem,calc(100vw-1rem))] max-h-[min(32rem,var(--radix-popover-content-available-height))] overflow-y-auto">
        <div className="px-3 pt-2.5 pb-1.5 flex items-center justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-[0.08em] text-ink">Colonnes</p>
          <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={onReset} disabled={allVisible}>Tout afficher</button>
        </div>
        <ul className="pb-1.5">
          {columns.map(column => {
            const info = column.columnDef.meta!;
            const id = column.id as CandidateColumnId;
            const fixed = !column.getCanHide();
            const description = info.description?.(meta);
            return (
              <li key={id}>
                <label className={`flex items-start gap-2.5 px-3 py-1.5 ${fixed ? '' : 'cursor-pointer hover:bg-line-strong/40'}`}>
                  <input type="checkbox" className="mt-0.5 shrink-0" name={`column-${id}`} checked={column.getIsVisible()} disabled={fixed}
                    onChange={column.getToggleVisibilityHandler()} />
                  <span className="min-w-0">
                    <span className="block text-sm leading-snug text-ink">
                      {info.label}
                      {fixed && <span className="text-xs text-ink-3"> · toujours affichée</span>}
                      {dropped.includes(id) && column.getIsVisible() && <span className="text-xs text-ink-3"> · masquée faute de place</span>}
                    </span>
                    {description && <span className="block text-xs leading-snug text-ink-3 mt-0.5">{description}</span>}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
};

export default ColumnMenu;
