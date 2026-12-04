/**
 * ScoutVision - Recrutement : colonnes de la liste des candidats (TanStack Table v9, MIT)
 *
 * Une seule définition par colonne : en-tête, cellule, description lue dans le menu « Colonnes », largeur
 * minimale et, pour quatre d'entre elles, l'ordre existant qu'un clic sur l'en-tête demande au panneau.
 * La bibliothèque porte l'état du tableau (colonne qui porte l'ordre, colonnes choisies, ligne ouverte, lignes
 * affichées) ; elle ne trie ni ne filtre rien : `manualSorting`, l'ordre arrive fixé par le panneau.
 * Aucun calcul ici : chaque cellule affiche une valeur déjà calculée par `searchCandidates`.
 */

import React from 'react';
import {
  columnVisibilityFeature, createColumnHelper, createPaginatedRowModel, metaHelper, rowPaginationFeature,
  rowSelectionFeature, rowSortingFeature, tableFeatures,
} from '@tanstack/react-table';
import { Scale } from 'lucide-react';
import { Candidate, displayIndex } from '../../utils/recruitment';
import { positionLabel, positionName } from '../../utils/labels';
import { CompetitionBadge, PlayerAvatar, TeamLogo } from '../Media';
import { Delta } from '../ui';
import { CANDIDATE_FLAGS, COMPLEMENT_TIP, EFFICIENT_TIP, GAIN_TIP, SCOUTVISION_ESTIMATE_TIP, formatEuros } from './shared';

export type CandidateColumnId = 'player' | 'age' | 'club' | 'projection' | 'gain' | 'value' | 'estimate' | 'complement' | 'signals';

/** Colonnes dont l'en-tête demande un ordre : les quatre ordres que le panneau sait déjà produire, pas un de plus */
export type CandidateOrder = 'projection' | 'age' | 'value' | 'complement';

/** Sens unique de chaque ordre (celui du panneau) et sa formulation pour le bouton d'en-tête */
export const ORDER_DIRECTION: Record<CandidateOrder, 'ascending' | 'descending'> = {
  projection: 'descending', age: 'ascending', value: 'ascending', complement: 'descending',
};
const ORDER_LABEL: Record<CandidateOrder, string> = {
  projection: 'projection chez nous, de la plus haute à la plus basse',
  age: 'âge, du plus jeune au plus âgé',
  value: 'valeur Transfermarkt, de la plus basse à la plus haute',
  complement: 'complémentarité indicative, de la plus haute à la plus basse',
};
export const orderLabel = (order: CandidateOrder) => ORDER_LABEL[order];

/** Ce que les cellules lisent en plus de la ligne : rien de calculé ici */
export interface CandidateTableMeta {
  incumbentNext?: number;
  fewMinutes: number;
  partnerName?: string;
  /** Présentation resserrée : sans photo, signaux sur deux icônes de large */
  compact: boolean;
  /** Le club a sa colonne ; sinon il figure sous le nom */
  clubColumn: boolean;
}

export interface CandidateColumnMeta {
  /** Nom complet (menu des colonnes) */
  label: string;
  /** Ce que la colonne montre, en une phrase (menu des colonnes) */
  description?: (meta: CandidateTableMeta) => string;
  align?: 'right';
  /** Disponible seulement si la saison porte les valeurs de marché, ou si un partenaire de ligne a des points faibles */
  needs?: 'market' | 'complement';
}

export const candidateFeatures = tableFeatures({
  rowSortingFeature, columnVisibilityFeature, rowSelectionFeature, rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
  tableMeta: metaHelper<CandidateTableMeta>(),
  columnMeta: metaHelper<CandidateColumnMeta>(),
});

export const fewMinutesTip = (fewMinutes: number) => `Moins de ${fewMinutes.toLocaleString('fr-FR')} minutes cette saison : percentiles plus instables`;

const helper = createColumnHelper<typeof candidateFeatures, Candidate>();
const none = <span className="text-ink-3">–</span>;

const ClubLine: React.FC<{ c: Candidate; logo?: boolean; className?: string }> = ({ c, logo, className = '' }) => (
  <span className={`flex items-center gap-1 min-w-0 ${className}`}>
    {logo && <TeamLogo src={c.player['Team logo'] as string | undefined} name={c.player.Team} size="xs" />}
    <span className="min-w-0 [overflow-wrap:anywhere]">{c.player.Team}</span>
    <CompetitionBadge competition={c.player.Competition} showName={false} className="shrink-0 opacity-80" />
  </span>
);

export const candidateColumns = helper.columns([
  helper.display({
    id: 'player', header: 'Joueur', enableHiding: false, enableSorting: false,
    meta: { label: 'Joueur' },
    cell: ({ row, table }) => {
      const c = row.original;
      const meta = table.options.meta!;
      return (
        <div className={`flex items-center gap-2 ${meta.compact ? 'min-w-[7rem]' : 'min-w-[9rem]'} max-w-[15rem]`}>
          {!meta.compact && <PlayerAvatar player={c.player} name={c.player.Player} size="xs" />}
          <div className="min-w-0">
            <div className="text-[13px] leading-tight text-ink font-medium [overflow-wrap:anywhere]">
              {c.player.Player} <span className="text-ink-3 font-normal text-xs" title={positionName(c.player.Position)}>{positionLabel(c.player.Position)}</span>
            </div>
            {!meta.clubColumn && <ClubLine c={c} className="text-xs leading-tight text-ink-3 mt-0.5" />}
          </div>
        </div>
      );
    },
  }),
  helper.accessor(c => c.player.Age ?? null, {
    id: 'age', header: 'Âge', sortDescFirst: false,
    meta: { label: 'Âge', align: 'right' },
    cell: ({ getValue }) => <span className="text-ink-2 num">{getValue() ?? '–'}</span>,
  }),
  helper.display({
    id: 'club', header: 'Club · championnat', enableSorting: false,
    meta: { label: 'Club et championnat', description: () => 'Club et championnat actuels. Sans cette colonne, ils figurent sous le nom du joueur.' },
    cell: ({ row }) => <ClubLine c={row.original} logo className="w-40 text-xs text-ink-2 gap-1.5" />,
  }),
  helper.accessor(c => c.forecast.next, {
    id: 'projection', header: 'Proj.', enableHiding: false, sortDescFirst: true,
    meta: {
      label: 'Projection', align: 'right',
      description: () => 'Indice du rôle projeté chez nous la saison prochaine (projection centrale), précédé de l\'indice actuel. Erreur historique : voir le dossier.',
    },
    cell: ({ row }) => (
      <span className="whitespace-nowrap">
        <span className="text-xs text-ink-3 num">{displayIndex(row.original.forecast.now)} → </span>
        <span className="text-[14px] font-semibold text-ink num">{displayIndex(row.original.forecast.next)}</span>
      </span>
    ),
  }),
  helper.display({
    id: 'gain', header: 'Gain', enableSorting: false,
    meta: { label: 'Gain vs titulaire', align: 'right', description: () => `Gain projeté vs titulaire. ${GAIN_TIP}` },
    cell: ({ row, table }) => {
      const incumbentNext = table.options.meta!.incumbentNext;
      return incumbentNext !== undefined ? <Delta value={displayIndex(row.original.forecast.next) - displayIndex(incumbentNext)} /> : none;
    },
  }),
  helper.accessor(c => c.market?.value ?? null, {
    id: 'value', header: 'Valeur', sortDescFirst: false,
    meta: { label: 'Valeur Transfermarkt', align: 'right', needs: 'market', description: () => 'Valeur de marché Transfermarkt au relevé.' },
    cell: ({ row }) => <span className="text-xs text-ink num whitespace-nowrap">{formatEuros(row.original.market?.value)}</span>,
  }),
  helper.display({
    id: 'estimate', header: 'Estim.', enableSorting: false,
    meta: { label: 'Estimation ScoutVision', align: 'right', needs: 'market', description: () => `${SCOUTVISION_ESTIMATE_TIP} Elle figure aussi dans le dossier.` },
    cell: ({ row }) => <span className="text-xs text-ink-2 num whitespace-nowrap">{formatEuros(row.original.market?.estimated)}</span>,
  }),
  helper.accessor(c => c.complement?.mean ?? null, {
    id: 'complement', header: 'Compl.', sortDescFirst: true,
    meta: {
      label: 'Complémentarité indicative', align: 'right', needs: 'complement',
      description: meta => `Percentile projeté moyen du candidat sur les points faibles de ${meta.partnerName ?? 'son partenaire'}. ${COMPLEMENT_TIP}`,
    },
    cell: ({ row }) => <span className="text-xs text-ink-2 num">{row.original.complement?.mean !== undefined ? displayIndex(row.original.complement.mean) : '–'}</span>,
  }),
  helper.display({
    id: 'signals', header: 'Signaux', enableSorting: false,
    meta: {
      label: 'Signaux',
      description: () => `Icônes : efficient valeur-performance, ${Object.values(CANDIDATE_FLAGS).map(f => f.label.toLowerCase()).join(', ')}. Le dossier les écrit en toutes lettres.`,
    },
    cell: ({ row, table }) => {
      const c = row.original;
      const meta = table.options.meta!;
      return (
        <span className={`flex flex-wrap items-center gap-1 ${meta.compact ? 'w-9' : 'w-[4.5rem]'}`}>
          {c.efficient && (
            <span className="text-series-1" data-tip={`Efficient valeur-performance. ${EFFICIENT_TIP}`} data-tip-pos="left" role="img" aria-label="Efficient valeur-performance">
              <Scale className="w-3.5 h-3.5" aria-hidden />
            </span>
          )}
          {c.flags.map(f => {
            const { icon: Icon, label, title } = CANDIDATE_FLAGS[f];
            const tip = f === 'fewMinutes' ? fewMinutesTip(meta.fewMinutes) : title;
            return (
              <span key={f} className={f === 'contract' ? 'text-warn' : 'text-ink-3'} data-tip={`${label}. ${tip}`} data-tip-pos="left" role="img" aria-label={label}>
                <Icon className="w-3.5 h-3.5" aria-hidden />
              </span>
            );
          })}
        </span>
      );
    },
  }),
]);

/** Colonnes qui existent pour cette saison et ce poste (valeurs de marché, partenaire de ligne), dans l'ordre d'affichage */
export function availableColumns(hasMarket: boolean, hasComplements: boolean) {
  return candidateColumns.filter(col => {
    const needs = col.meta?.needs;
    return needs === 'market' ? hasMarket : needs === 'complement' ? hasComplements : true;
  });
}

// ============================================
// AJUSTEMENT À LA LARGEUR
// ============================================

/**
 * Largeur minimale de chaque colonne (px), mesurée dans le navigateur sur les données réelles (six équipes, cent
 * candidats chacune), arrondie au-dessus. La colonne du joueur est bornée par le CSS (largeur minimale du nom,
 * césure libre), donc sa largeur ne dépend plus du nom le plus long.
 */
export const COLUMN_WIDTH: Record<CandidateColumnId, number> = {
  player: 165, age: 60, club: 177, projection: 73, gain: 52, value: 84, estimate: 63, complement: 83, signals: 93,
};
/** Présentation resserrée : photo retirée (nom à 7 rem au lieu de 9 avec la photo), signaux sur deux icônes (36 px) */
const COMPACT_SAVING: Partial<Record<CandidateColumnId, number>> = { player: 32, signals: 36 };
/** Colonnes qui cèdent leur place, dans cet ordre : le club passe sous le nom, l'estimation reste dans le dossier */
const GIVES_WAY: CandidateColumnId[] = ['club', 'estimate'];

export interface ColumnFit {
  layout: 'table' | 'cards';
  compact: boolean;
  /** Colonnes affichées, dans l'ordre */
  columns: CandidateColumnId[];
  /** Colonnes voulues mais retirées faute de place */
  dropped: CandidateColumnId[];
}

const needed = (ids: CandidateColumnId[], compact: boolean) =>
  ids.reduce((sum, id) => sum + COLUMN_WIDTH[id] - (compact ? COMPACT_SAVING[id] ?? 0 : 0), 0);

/**
 * Colonnes qui tiennent dans la largeur mesurée de la liste (0 : pas encore mesurée, cartes). Dans l'ordre :
 * tout ; sans la colonne du club ; présentation resserrée ; sans l'estimation ; sinon cartes (où tout est écrit).
 * Jamais de défilement horizontal : une colonne qui ne tient pas est retirée, et son contenu reste ailleurs.
 */
export function fitCandidateColumns(width: number, wanted: CandidateColumnId[]): ColumnFit {
  const attempts: { drop: CandidateColumnId[]; compact: boolean }[] = [
    { drop: [], compact: false },
    { drop: ['club'], compact: false },
    { drop: ['club'], compact: true },
    { drop: GIVES_WAY, compact: true },
  ];
  for (const { drop, compact } of attempts) {
    const columns = wanted.filter(id => !drop.includes(id));
    if (needed(columns, compact) <= width) return { layout: 'table', compact, columns, dropped: wanted.filter(id => drop.includes(id)) };
  }
  return { layout: 'cards', compact: false, columns: wanted, dropped: [] };
}
