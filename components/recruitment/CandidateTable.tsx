/**
 * ScoutVision - Recrutement : liste des candidats (20 d'abord, plus à la demande)
 *
 * Trois présentations des mêmes lignes, dans le même ordre (phase 5C.5B), choisies par le panneau d'après la
 * largeur mesurée de la liste (`candidateLayout`) : tableau complet, tableau resserré (sans photo ni colonne
 * d'estimation, qui restent dans le dossier), cartes quand la liste est étroite. Les cartes écrivent en toutes lettres ce que le tableau montre en colonnes
 * et en icônes (valeur, estimation, complémentarité, signaux) : rien n'y est masqué faute de place.
 * Présentation seulement : la liste, son ordre, le gain et les signaux arrivent calculés (searchCandidates,
 * tri du panneau) ; la colonne qui porte l'ordre le dit (`aria-sort`, flèche), elle ne trie rien elle-même.
 */

import React, { useState } from 'react';
import { Scale } from 'lucide-react';
import { Candidate, displayIndex } from '../../utils/recruitment';
import { positionLabel, positionName } from '../../utils/labels';
import { isRowActivation } from '../../utils/rowKeys';
import { CompetitionBadge, PlayerAvatar, TeamLogo } from '../Media';
import { Delta, InfoTip } from '../ui';
import { CANDIDATE_FLAGS, COMPLEMENT_TIP, EFFICIENT_TIP, FlagChip, GAIN_TIP, SCOUTVISION_ESTIMATE_TIP, formatEuros } from './shared';

export const PAGE_SIZE = 20;

export const candidateKey = (c: Candidate) => c.player['Player ID'] ?? c.player.Player;

/** Colonne qui porte l'ordre affiché (aria-sort) ; l'ordre lui-même est fixé par le panneau */
export type SortedColumn = { column: 'projection' | 'age' | 'value' | 'complement'; direction: 'ascending' | 'descending' } | null;

export type CandidateLayout = 'table' | 'compact' | 'cards';

// Largeurs de liste (px) mesurées dans le navigateur : tableau complet, tableau resserré, sinon cartes.
// Les colonnes de valeur et d'estimation n'existent que si la saison porte les valeurs de marché.
const FULL_TABLE = 565;
const MARKET_COLUMNS = 120;
const COMPACT_TABLE = 550;

/** Présentation de la liste pour une largeur donnée (0 : pas encore mesurée, cartes) */
export function candidateLayout(width: number, hasMarket: boolean): CandidateLayout {
  if (width >= FULL_TABLE + (hasMarket ? MARKET_COLUMNS : 0)) return 'table';
  return hasMarket && width >= COMPACT_TABLE ? 'compact' : 'cards';
}

/** Libellé d'accessibilité d'un candidat (identique pour la ligne du tableau et la carte) */
export const candidateLabel = (c: Candidate) =>
  `${c.player.Player}, ${c.player.Age ?? '?'} ans, ${c.player.Team}, projection ${displayIndex(c.forecast.next)} : afficher le dossier`;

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
  /** Présentation, choisie par le panneau d'après la largeur de la liste */
  layout?: CandidateLayout;
}

const fewMinutesTip = (fewMinutes: number) => `Moins de ${fewMinutes.toLocaleString('fr-FR')} minutes cette saison : percentiles plus instables`;

const CandidateTable: React.FC<CandidateTableProps> = ({
  candidates, selectedId, onSelect, incumbentNext, hasMarket, hasComplements, partnerName, fewMinutes, sorted = null, layout = 'table',
}) => {
  const [shown, setShown] = useState(PAGE_SIZE);
  const compact = layout === 'compact';
  // Un candidat choisi ailleurs (nuage) reste visible dans la liste
  const selectedRank = selectedId ? candidates.findIndex(c => candidateKey(c) === selectedId) : -1;
  const visible = candidates.slice(0, Math.max(shown, selectedRank + 1));
  const rest = candidates.length - visible.length;
  const gainOf = (c: Candidate) => (incumbentNext !== undefined ? displayIndex(c.forecast.next) - displayIndex(incumbentNext) : undefined);
  const ariaSort = (column: NonNullable<SortedColumn>['column']) => (sorted?.column === column ? sorted.direction : undefined);
  const mark = (column: NonNullable<SortedColumn>['column']) => (sorted?.column === column
    ? <span className="text-accent-strong" aria-hidden>{sorted.direction === 'descending' ? '↓' : '↑'}</span> : null);

  const more = rest > 0 && (
    <div className="px-3 py-2 border-t border-line">
      <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={() => setShown(visible.length + PAGE_SIZE)}>
        Afficher {Math.min(PAGE_SIZE, rest)} de plus <span className="text-ink-3 num">({rest} restant{rest > 1 ? 's' : ''})</span>
      </button>
    </div>
  );

  if (layout === 'cards') {
    return (
      <div>
        <ul className="divide-y divide-line" aria-label="Candidats, dans l'ordre choisi" data-recruit="candidate-cards">
          {visible.map(c => {
            const id = candidateKey(c);
            const selected = id === selectedId;
            const gain = gainOf(c);
            return (
              <li key={id}>
                <button type="button" data-candidate-row aria-current={selected ? 'true' : undefined} aria-label={candidateLabel(c)}
                  onClick={() => onSelect(id)}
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
          })}
        </ul>
        {more}
      </div>
    );
  }

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="sv-table [&_th]:!px-2 [&_td]:!px-2 [&_th:first-child]:!pl-3 [&_td:first-child]:!pl-3">
          <caption className="sr-only">Candidats, dans l'ordre choisi ; Entrée ouvre le dossier{compact && hasMarket ? ' ; l\'estimation statistique figure dans le dossier' : ''}</caption>
          <thead>
            <tr>
              <th scope="col" className="pl-3">Joueur</th>
              <th scope="col" className="text-right" aria-sort={ariaSort('age')}>Âge {mark('age')}</th>
              <th scope="col" className="hidden 2xl:table-cell">Club · championnat</th>
              <th scope="col" className="text-right" aria-sort={ariaSort('projection')}>
                <span className="inline-flex items-center gap-1">Proj. {mark('projection')}<InfoTip align="end" text="Projection : indice du rôle projeté chez nous la saison prochaine (projection centrale), précédé de l'indice actuel. Erreur historique : voir le dossier." /></span>
              </th>
              <th scope="col" className="text-right">
                <span className="inline-flex items-center gap-1">Gain <InfoTip align="end" text={`Gain projeté vs titulaire. ${GAIN_TIP}`} /></span>
              </th>
              {hasMarket && <th scope="col" className="text-right" aria-sort={ariaSort('value')}><span className="inline-flex items-center gap-1">Valeur {mark('value')}<InfoTip align="end" text="Valeur de marché Transfermarkt au relevé." /></span></th>}
              {hasMarket && !compact && (
                <th scope="col" className="text-right">
                  <span className="inline-flex items-center gap-1">Estim. <InfoTip text={`Estimation ScoutVision. ${SCOUTVISION_ESTIMATE_TIP}`} align="end" /></span>
                </th>
              )}
              {hasComplements && (
                <th scope="col" className="text-right" aria-sort={ariaSort('complement')}>
                  <span className="inline-flex items-center gap-1">Compl. {mark('complement')}<InfoTip align="end" text={`Complémentarité indicative : percentile projeté moyen du candidat sur les points faibles de ${partnerName ?? 'son partenaire'}. ${COMPLEMENT_TIP}`} /></span>
                </th>
              )}
              <th scope="col" className="pr-3">Signaux</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(c => {
              const id = candidateKey(c);
              const selected = id === selectedId;
              const gain = gainOf(c);
              return (
                <tr key={id} data-candidate-row tabIndex={0} aria-current={selected ? 'true' : undefined}
                  aria-label={candidateLabel(c)}
                  className={`cursor-pointer ${selected ? '[&>td]:!bg-raised' : ''}`}
                  onClick={() => onSelect(id)}
                  onKeyDown={e => { if (isRowActivation(e)) { e.preventDefault(); onSelect(id); } }}>
                  <td className="relative pl-3 !py-1">
                    {selected && <span className="absolute left-0 top-1 bottom-1 w-0.5 rounded-r bg-accent" aria-hidden />}
                    <div className="flex items-center gap-2 min-w-[7rem] max-w-[15rem]">
                      {!compact && <PlayerAvatar player={c.player} name={c.player.Player} size="xs" />}
                      <div className="min-w-0">
                        <div className="text-[13px] leading-tight text-ink font-medium break-words">
                          {c.player.Player} <span className="text-ink-3 font-normal text-xs" title={positionName(c.player.Position)}>{positionLabel(c.player.Position)}</span>
                        </div>
                        <div className="2xl:hidden flex items-center gap-1 text-xs leading-tight text-ink-3 min-w-0 mt-0.5">
                          <span className="min-w-0 break-words">{c.player.Team}</span>
                          <CompetitionBadge competition={c.player.Competition} showName={false} className="shrink-0 opacity-80" />
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="text-right text-ink-2 num">{c.player.Age ?? '–'}</td>
                  <td className="hidden 2xl:table-cell">
                    <span className="flex items-center gap-1.5 min-w-0 max-w-[11rem] text-xs text-ink-2">
                      <TeamLogo src={c.player['Team logo'] as string | undefined} name={c.player.Team} size="xs" />
                      <span className="min-w-0 break-words">{c.player.Team}</span>
                      <CompetitionBadge competition={c.player.Competition} showName={false} className="shrink-0 opacity-80" />
                    </span>
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <span className="text-xs text-ink-3 num">{displayIndex(c.forecast.now)} → </span>
                    <span className="text-[14px] font-semibold text-ink num">{displayIndex(c.forecast.next)}</span>
                  </td>
                  <td className="text-right">{gain !== undefined ? <Delta value={gain} /> : <span className="text-ink-3">–</span>}</td>
                  {hasMarket && <td className="text-right text-xs text-ink num whitespace-nowrap">{formatEuros(c.market?.value)}</td>}
                  {hasMarket && !compact && <td className="text-right text-xs text-ink-2 num whitespace-nowrap">{formatEuros(c.market?.estimated)}</td>}
                  {hasComplements && (
                    <td className="text-right text-xs text-ink-2 num">{c.complement?.mean !== undefined ? displayIndex(c.complement.mean) : '–'}</td>
                  )}
                  <td className="pr-3">
                    <span className={`flex flex-wrap items-center gap-1 ${compact ? 'w-9' : 'w-[4.5rem]'}`}>
                      {c.efficient && (
                        <span className="text-series-1" data-tip={`Efficient valeur-performance. ${EFFICIENT_TIP}`} data-tip-pos="left" role="img" aria-label="Efficient valeur-performance">
                          <Scale className="w-3.5 h-3.5" aria-hidden />
                        </span>
                      )}
                      {c.flags.map(f => {
                        const { icon: Icon, label, title } = CANDIDATE_FLAGS[f];
                        const tip = f === 'fewMinutes' ? fewMinutesTip(fewMinutes) : title;
                        return (
                          <span key={f} className={f === 'contract' ? 'text-warn' : 'text-ink-3'} data-tip={`${label}. ${tip}`} data-tip-pos="left" role="img" aria-label={label}>
                            <Icon className="w-3.5 h-3.5" aria-hidden />
                          </span>
                        );
                      })}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {more}
    </div>
  );
};

export default React.memo(CandidateTable);
