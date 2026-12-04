/**
 * ScoutVision - Recrutement : liste des candidats (20 d'abord, plus à la demande)
 *
 * Les mêmes lignes, dans le même ordre, en tableau ou en cartes selon la largeur mesurée de la liste
 * (`fitCandidateColumns`). Les cartes écrivent en toutes lettres ce que le tableau montre en colonnes et en
 * icônes (valeur, estimation, complémentarité, signaux) : rien n'y est masqué faute de place.
 *
 * Phase 5C.5B.1 : l'état du tableau est porté par TanStack Table v9 (candidateColumns.tsx). Ce que cela change
 * à l'usage : les en-têtes Âge, Proj., Valeur et Compl. sont des boutons qui demandent au panneau l'un de ses
 * quatre ordres existants ; les colonnes se choisissent (menu « Colonnes ») ; la liste est un seul arrêt de
 * tabulation, parcourue aux flèches. Ce que cela ne change pas : la liste, son ordre, le gain et les signaux
 * arrivent calculés (searchCandidates, tri du panneau) ; le tableau ne trie ni ne filtre rien (`manualSorting`).
 */

import React, { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FlexRender, functionalUpdate, useTable } from '@tanstack/react-table';
import type { ColumnVisibilityState, OnChangeFn, PaginationState, Row, RowSelectionState, SortingState } from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown, Scale } from 'lucide-react';
import { Candidate, displayIndex } from '../../utils/recruitment';
import { positionLabel, positionName } from '../../utils/labels';
import { isRowActivation, rovingIndex } from '../../utils/rowKeys';
import { CompetitionBadge, PlayerAvatar, TeamLogo } from '../Media';
import { Delta } from '../ui';
import { CANDIDATE_FLAGS, EFFICIENT_TIP, FlagChip, formatEuros } from './shared';
import {
  CandidateColumnId, CandidateOrder, CandidateTableMeta, ORDER_DIRECTION, availableColumns, candidateFeatures, fewMinutesTip,
  fitCandidateColumns, orderLabel,
} from './candidateColumns';
import ColumnMenu from './ColumnMenu';

export const PAGE_SIZE = 20;

export const candidateKey = (c: Candidate) => c.player['Player ID'] ?? c.player.Player;

/** Colonne qui porte l'ordre affiché (aria-sort) ; l'ordre lui-même est fixé par le panneau */
export type SortedColumn = { column: CandidateOrder; direction: 'ascending' | 'descending' } | null;

/** Libellé d'accessibilité d'un candidat (identique pour la ligne du tableau et la carte) */
export const candidateLabel = (c: Candidate) =>
  `${c.player.Player}, ${c.player.Age ?? '?'} ans, ${c.player.Team}, projection ${displayIndex(c.forecast.next)} : afficher le dossier`;

// Colonne retirée faute de place : dit où son contenu reste lisible (le club passe sous le nom, sans commentaire)
const DROPPED_NOTE: Partial<Record<CandidateColumnId, string>> = {
  estimate: 'l\'estimation statistique figure dans le dossier',
};

export interface CandidateTableProps {
  candidates: Candidate[];
  selectedId?: string;
  onSelect: (id: string) => void;
  incumbentNext?: number;
  hasMarket: boolean;
  hasComplements: boolean;
  partnerName?: string;
  fewMinutes: number;
  sorted?: SortedColumn;
  /** Demande au panneau l'un de ses ordres existants (clic sur un en-tête) ; sans elle, les en-têtes sont de simples libellés */
  onOrder?: (order: CandidateOrder) => void;
  /** Largeur mesurée de la liste (px) : décide du tableau, de sa densité, des colonnes qui tiennent, ou des cartes */
  width: number;
  /** Colonnes que l'utilisateur a retirées ; le panneau garde ce choix */
  hiddenColumns?: CandidateColumnId[];
  onHiddenColumns?: (hidden: CandidateColumnId[]) => void;
}

// ============================================
// UNE LIGNE, UNE CARTE
// ============================================

type CandidateRow = Row<typeof candidateFeatures, Candidate>;

interface RowProps {
  row: CandidateRow;
  selected: boolean;
  /** Seule ligne atteinte par la tabulation ; les autres le sont aux flèches */
  tabbable: boolean;
  onSelect: (id: string) => void;
  onFocusRow: (id: string) => void;
  onRowKey: (e: React.KeyboardEvent<HTMLElement>, id: string) => void;
}

/**
 * Une ligne n'est rendue de nouveau que si son candidat, sa sélection ou les colonnes changent : ouvrir un dossier
 * ne redessine que deux lignes, changer l'ordre déplace les lignes sans les redessiner (le candidat est le même objet).
 */
const sameRow = <P extends RowProps>(a: P, b: P) => a.row.original === b.row.original && a.selected === b.selected && a.tabbable === b.tabbable
  && a.onSelect === b.onSelect && a.onFocusRow === b.onFocusRow && a.onRowKey === b.onRowKey;

const TableRow = memo<RowProps & { columns: CandidateColumnId[]; meta: CandidateTableMeta }>(({ row, selected, tabbable, columns, onSelect, onFocusRow, onRowKey }) => (
  <tr data-candidate-row tabIndex={tabbable ? 0 : -1} aria-current={selected ? 'true' : undefined}
    aria-label={candidateLabel(row.original)}
    className={`cursor-pointer ${selected ? '[&>td]:!bg-raised' : ''}`}
    onFocus={e => { if (e.target === e.currentTarget) onFocusRow(row.id); }}
    onClick={() => onSelect(row.id)}
    onKeyDown={e => onRowKey(e, row.id)}>
    {row.getVisibleCells().filter(cell => columns.includes(cell.column.id as CandidateColumnId)).map((cell, i) => (
      <td key={cell.id} className={`${cell.column.columnDef.meta?.align === 'right' ? 'text-right' : ''} ${i === 0 ? 'relative !py-1' : ''}`}>
        {i === 0 && selected && <span className="absolute left-0 top-1 bottom-1 w-0.5 rounded-r bg-accent" aria-hidden />}
        <FlexRender cell={cell} />
      </td>
    ))}
  </tr>
), (a, b) => sameRow(a, b) && a.columns === b.columns && a.meta === b.meta);

const CardRow = memo<RowProps & { incumbentNext?: number; hasMarket: boolean; hasComplements: boolean; fewMinutes: number }>(({
  row, selected, tabbable, onSelect, onFocusRow, onRowKey, incumbentNext, hasMarket, hasComplements, fewMinutes,
}) => {
  const c = row.original;
  const gain = incumbentNext !== undefined ? displayIndex(c.forecast.next) - displayIndex(incumbentNext) : undefined;
  return (
    <li>
      <button type="button" data-candidate-row aria-current={selected ? 'true' : undefined} aria-label={candidateLabel(c)}
        tabIndex={tabbable ? 0 : -1} onFocus={() => onFocusRow(row.id)}
        onClick={() => onSelect(row.id)}
        onKeyDown={e => { if (e.key !== 'Enter' && e.key !== ' ') onRowKey(e, row.id); }}
        className={`relative w-full text-left px-3 py-2.5 transition-colors ${selected ? 'bg-raised' : 'hover:bg-raised/60'}`}>
        {selected && <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded-r bg-accent" aria-hidden />}
        <span className="flex items-start gap-2.5">
          <PlayerAvatar player={c.player} name={c.player.Player} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm leading-snug text-ink font-medium break-words">{c.player.Player}</span>
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-0.5 text-xs text-ink-3">
              <span className="sv-tag" title={positionName(c.player.Position)}>{positionLabel(c.player.Position)}</span>
              <span className="num" data-field="age">{c.player.Age != null ? `${c.player.Age} ans` : 'Âge inconnu'}</span>
            </span>
            <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 mt-1 text-xs text-ink-2">
              <TeamLogo src={c.player['Team logo'] as string | undefined} name={c.player.Team} size="xs" />
              <span className="min-w-0 break-words">{c.player.Team}</span>
              <CompetitionBadge competition={c.player.Competition} showName={false} className="shrink-0" />
            </span>
          </span>
          <span className="text-right shrink-0">
            <span className="block text-lg leading-6 font-semibold text-ink num" data-field="next">{displayIndex(c.forecast.next)}</span>
            <span className="block text-xs text-ink-3">projection</span>
          </span>
        </span>
        <span className="mt-2 grid grid-cols-2 sm:grid-cols-4 gap-x-3 gap-y-1 text-xs text-ink-3">
          <span>Indice actuel <span className="num text-ink-2" data-field="now">{displayIndex(c.forecast.now)}</span></span>
          <span>Gain vs titulaire <span data-field="gain">{gain !== undefined ? <Delta value={gain} /> : <span className="text-ink-3">–</span>}</span></span>
          {hasMarket && <span>Valeur <span className="num text-ink-2" data-field="value">{formatEuros(c.market?.value)}</span></span>}
          {hasMarket && <span>Estimation <span className="num text-ink-2" data-field="estimate">{formatEuros(c.market?.estimated)}</span></span>}
          {hasComplements && <span className="col-span-2 sm:col-span-4">Complémentarité indicative <span className="num text-ink-2" data-field="complement">{c.complement?.mean !== undefined ? displayIndex(c.complement.mean) : '–'}</span></span>}
        </span>
        {(c.efficient || c.flags.length > 0) && (
          <span className="mt-2 flex flex-wrap gap-1" data-field="flags">
            {c.efficient && <FlagChip label="Efficient valeur-performance" icon={Scale} title={EFFICIENT_TIP} />}
            {c.flags.map(f => <FlagChip key={f} {...CANDIDATE_FLAGS[f]} title={f === 'fewMinutes' ? fewMinutesTip(fewMinutes) : CANDIDATE_FLAGS[f].title} tone={f === 'contract' ? 'warn' : 'default'} />)}
          </span>
        )}
      </button>
    </li>
  );
}, (a, b) => sameRow(a, b) && a.incumbentNext === b.incumbentNext && a.hasMarket === b.hasMarket && a.hasComplements === b.hasComplements && a.fewMinutes === b.fewMinutes);

// ============================================
// LISTE
// ============================================

const NO_HIDDEN: CandidateColumnId[] = [];
const KEYBOARD_HINT = 'Flèches haut et bas pour parcourir les candidats, Entrée pour ouvrir le dossier.';

const CandidateTable: React.FC<CandidateTableProps> = ({
  candidates, selectedId, onSelect, incumbentNext, hasMarket, hasComplements, partnerName, fewMinutes, sorted = null, onOrder,
  width, hiddenColumns = NO_HIDDEN, onHiddenColumns,
}) => {
  const [shown, setShown] = useState(PAGE_SIZE);
  // Ligne qui reçoit le focus à la tabulation : la dernière parcourue, sinon le dossier ouvert, sinon la première
  const [focusedId, setFocusedId] = useState<string | null>(null);
  // Rappel des touches, affiché quand une ligne a le focus au clavier (pas au clic)
  const [keysShown, setKeysShown] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const focusRank = useRef<number | null>(null);

  const columns = useMemo(() => availableColumns(hasMarket, hasComplements), [hasMarket, hasComplements]);
  const wanted = useMemo(
    () => columns.map(c => c.id as CandidateColumnId).filter(id => !hiddenColumns.includes(id)),
    [columns, hiddenColumns],
  );
  const fit = useMemo(() => fitCandidateColumns(width, wanted), [width, wanted]);
  const meta: CandidateTableMeta = useMemo(
    () => ({ incumbentNext, fewMinutes, partnerName, compact: fit.compact, clubColumn: fit.columns.includes('club') }),
    [incumbentNext, fewMinutes, partnerName, fit],
  );

  // Un candidat choisi ailleurs (nuage) reste visible dans la liste
  const selectedRank = selectedId ? candidates.findIndex(c => candidateKey(c) === selectedId) : -1;
  const pageSize = Math.max(shown, selectedRank + 1);

  // État du tableau : dérivé de ce que le panneau a fixé, jamais décidé ici
  const sorting = useMemo<SortingState>(() => (sorted ? [{ id: sorted.column, desc: sorted.direction === 'descending' }] : []), [sorted]);
  const rowSelection = useMemo<RowSelectionState>(() => (selectedId ? { [selectedId]: true } : {}), [selectedId]);
  const columnVisibility = useMemo<ColumnVisibilityState>(() => Object.fromEntries(hiddenColumns.map(id => [id, false])), [hiddenColumns]);
  const pagination = useMemo<PaginationState>(() => ({ pageIndex: 0, pageSize }), [pageSize]);

  // Un clic sur un en-tête demande l'ordre de cette colonne au panneau : le sens est celui du panneau, il ne s'inverse pas
  const onSortingChange = useCallback<OnChangeFn<SortingState>>(updater => {
    const next = functionalUpdate(updater, sorting)[0]?.id as CandidateOrder | undefined;
    if (next && next in ORDER_DIRECTION) onOrder?.(next);
  }, [sorting, onOrder]);
  const onColumnVisibilityChange = useCallback<OnChangeFn<ColumnVisibilityState>>(updater => {
    const next = functionalUpdate(updater, columnVisibility);
    onHiddenColumns?.(Object.keys(next).filter(id => next[id] === false) as CandidateColumnId[]);
  }, [columnVisibility, onHiddenColumns]);

  const table = useTable({
    features: candidateFeatures,
    columns,
    data: candidates,
    getRowId: c => String(candidateKey(c)),
    state: { sorting, rowSelection, columnVisibility, pagination },
    meta,
    manualSorting: true,
    enableSorting: !!onOrder,
    enableSortingRemoval: false,
    enableMultiSort: false,
    enableMultiRowSelection: false,
    autoResetPageIndex: false,
    onSortingChange,
    onColumnVisibilityChange,
  });

  const rows = table.getRowModel().rows;
  const rest = candidates.length - rows.length;
  const activeId = (focusedId && rows.some(r => r.id === focusedId) ? focusedId : undefined)
    ?? (selectedId && rows.some(r => r.id === selectedId) ? selectedId : undefined) ?? rows[0]?.id;

  // Après « Afficher 20 de plus » : le focus va à la première ligne ajoutée (sinon il resterait sur le bouton, plus bas)
  useLayoutEffect(() => {
    if (focusRank.current === null) return;
    const row = listRef.current?.querySelectorAll<HTMLElement>('[data-candidate-row]')[focusRank.current];
    focusRank.current = null;
    row?.focus();
  }, [rows.length]);

  const showMore = () => { focusRank.current = rows.length; setShown(rows.length + PAGE_SIZE); };

  const onRowKey = useCallback((e: React.KeyboardEvent<HTMLElement>, id: string) => {
    if (e.target !== e.currentTarget) return;
    if (isRowActivation(e)) { e.preventDefault(); onSelect(id); return; }
    const all = listRef.current ? Array.from(listRef.current.querySelectorAll<HTMLElement>('[data-candidate-row]')) : [];
    const to = rovingIndex(e.key, all.indexOf(e.currentTarget), all.length);
    if (to === null) return;
    e.preventDefault();
    all[to]?.focus();
  }, [onSelect]);

  const more = rest > 0 && (
    <div className="px-3 py-2 border-t border-line">
      <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={showMore}>
        Afficher {Math.min(PAGE_SIZE, rest)} de plus <span className="text-ink-3 num">({rest} restant{rest > 1 ? 's' : ''})</span>
      </button>
    </div>
  );

  if (fit.layout === 'cards') {
    return (
      <div ref={listRef}>
        <p id="recruitment-candidates-keys" className="sr-only">{KEYBOARD_HINT}</p>
        <ul className="divide-y divide-line" aria-label="Candidats, dans l'ordre choisi" aria-describedby="recruitment-candidates-keys" data-recruit="candidate-cards">
          {rows.map(row => (
            <CardRow key={row.id} row={row} selected={row.getIsSelected()} tabbable={row.id === activeId} onSelect={onSelect} onFocusRow={setFocusedId} onRowKey={onRowKey}
              incumbentNext={incumbentNext} hasMarket={hasMarket} hasComplements={hasComplements} fewMinutes={fewMinutes} />
          ))}
        </ul>
        {more}
      </div>
    );
  }

  const shownColumns = new Set<string>(fit.columns);
  const headers = table.getHeaderGroups()[0]?.headers.filter(h => shownColumns.has(h.column.id)) ?? [];
  const droppedNotes = fit.dropped.map(id => DROPPED_NOTE[id]).filter(Boolean);

  return (
    <div ref={listRef}
      onFocus={e => setKeysShown((e.target as HTMLElement).matches('[data-candidate-row]:focus-visible'))}
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setKeysShown(false); }}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-3 py-1.5 border-b border-line">
        <p className="text-xs text-ink-3 leading-snug min-w-0" data-recruit="table-note">
          {keysShown && <span data-recruit="keyboard-hint">{KEYBOARD_HINT} </span>}
          {droppedNotes.length > 0 && <span data-recruit="dropped-columns">Faute de place : {droppedNotes.join(' ; ')}.</span>}
        </p>
        <ColumnMenu columns={table.getAllLeafColumns()} meta={meta} dropped={fit.dropped}
          allVisible={table.getIsAllColumnsVisible()} onReset={() => table.resetColumnVisibility(true)} />
      </div>
      <div className="overflow-x-auto">
        <table className="sv-table [&_th]:!px-2 [&_td]:!px-2 [&_th:first-child]:!pl-3 [&_td:first-child]:!pl-3 [&_th:last-child]:!pr-3 [&_td:last-child]:!pr-3"
          data-density={fit.compact ? 'compact' : 'comfortable'}>
          <caption className="sr-only">
            Candidats, dans l'ordre choisi. {KEYBOARD_HINT}{droppedNotes.length > 0 ? ` Faute de place : ${droppedNotes.join(' ; ')}.` : ''}
          </caption>
          <thead>
            <tr>
              {headers.map(header => {
                const column = header.column;
                const right = column.columnDef.meta?.align === 'right';
                const order = column.getCanSort() ? column.id as CandidateOrder : undefined;
                const direction = column.getIsSorted();
                return (
                  <th key={header.id} scope="col" className={right ? 'text-right' : undefined} data-column={column.id}
                    aria-sort={direction ? (direction === 'desc' ? 'descending' : 'ascending') : undefined}>
                    {order ? (
                      <button type="button" className="sv-th-sort" onClick={column.getToggleSortingHandler()} aria-pressed={!!direction}
                        title={`Ordonner par ${orderLabel(order)}`} aria-label={`${column.columnDef.meta!.label} : ordonner par ${orderLabel(order)}`}>
                        <FlexRender header={header} />
                        {direction
                          ? (direction === 'desc' ? <ArrowDown className="w-3 h-3 text-accent-strong" aria-hidden /> : <ArrowUp className="w-3 h-3 text-accent-strong" aria-hidden />)
                          : <ArrowUpDown className="w-3 h-3 text-ink-4" aria-hidden />}
                      </button>
                    ) : (
                      <>
                        <FlexRender header={header} />
                        {direction && (direction === 'desc' ? <ArrowDown className="inline w-3 h-3 ml-1 text-accent-strong" aria-hidden /> : <ArrowUp className="inline w-3 h-3 ml-1 text-accent-strong" aria-hidden />)}
                      </>
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <TableRow key={row.id} row={row} selected={row.getIsSelected()} tabbable={row.id === activeId} columns={fit.columns} meta={meta}
                onSelect={onSelect} onFocusRow={setFocusedId} onRowKey={onRowKey} />
            ))}
          </tbody>
        </table>
      </div>
      {more}
    </div>
  );
};

export default React.memo(CandidateTable);
