/**
 * ScoutVision - Analyse d'équipe : en-tête (identité, contexte, repères chiffrés)
 *
 * Présentation seulement : les valeurs et les rangs arrivent calculés (teamMetricRanks, teamRank),
 * la formation principale vient des compositions (orderFormations), le style du pipeline.
 * Aucune information de club n'est déduite : sans logo, un écusson neutre ; sans valeur, « N/D ».
 */

import React from 'react';
import { Info } from 'lucide-react';
import { FormationView } from '../../utils/teamLineups';
import { StyleReliability, TeamMetricRank } from '../../utils/teamMetrics';
import { styleLabel } from '../../utils/labels';
import { CompetitionBadge, TeamLogo } from '../Media';
import { PercentileValue } from '../ui';
import { formatTeamValue } from './TeamStyleTab';

export const HEADER_LABELS: Record<string, string> = {
  'xG per 90': 'xG / 90', 'xGA per 90': 'xGA / 90', 'Possession, %': 'Possession', PPDA: 'PPDA', 'Field tilt': 'Field tilt',
};

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

/** Une case de repère : libellé, valeur, précision (dt / dd) */
// Sept repères : la dernière case comble la ligne en 2 et 4 colonnes (aucune case vide)
const HeaderFact: React.FC<{ label: string; title?: string; children: React.ReactNode; sub?: React.ReactNode; className?: string }> = ({ label, title, children, sub, className = '' }) => (
  <div className={`bg-surface px-3 py-2 min-w-0 last:col-span-2 xl:last:col-span-1 ${className}`} title={title}>
    <dt className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-3">{label}</dt>
    <dd className="mt-0.5 text-sm font-semibold text-ink num break-words">
      {children}
      {sub && <span className="block text-xs font-normal text-ink-3 leading-snug">{sub}</span>}
    </dd>
  </div>
);

export interface TeamHeaderProps {
  name: string;
  logo?: string;
  competition?: string;
  leagueName: string;
  seasonLabel: string;
  matches: number | null;
  isCup: boolean;
  inProgress: boolean;
  /** undefined : compositions en cours de chargement */
  mainFormation: FormationView | undefined;
  lineupsLoading: boolean;
  lineupMatches?: number;
  style?: string;
  reliability: StyleReliability;
  ranks: TeamMetricRank[];
  /** Recherche, bouton du Recrutement : rendus par la page */
  actions?: React.ReactNode;
}

/** Identité de l'équipe et repères de la saison ; le titre de page (h1) est le nom de l'équipe */
export const TeamHeader: React.FC<TeamHeaderProps> = ({
  name, logo, competition, leagueName, seasonLabel, matches, isCup, inProgress, mainFormation, lineupsLoading, lineupMatches,
  style, reliability, ranks, actions,
}) => {
  const cohort = Math.max(0, ...ranks.map(r => r.teams));
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex items-start gap-3 min-w-0 flex-1 basis-[16rem]" data-team="identity">
          <TeamLogo src={logo} name={name} size="lg" className="mt-1" />
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.08em] text-ink-3">Analyse d'équipe</p>
            <h1 className="font-serif text-[22px] leading-7 font-medium text-ink tracking-[-0.01em] break-words">{name}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
              <CompetitionBadge competition={competition} className="text-ink-2" />
              <span className="sv-tag">{seasonLabel}</span>
              <span className="num">{matches === null ? 'Matchs N/D' : plural(matches, 'match')}</span>
              {isCup && <span className="sv-tag">Coupe d'Europe</span>}
              {inProgress && !isCup && <span className="sv-tag">Saison en cours</span>}
            </p>
          </div>
        </div>
        {actions && <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">{actions}</div>}
      </div>

      <dl className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-px bg-line border border-line rounded-md overflow-hidden mt-3" aria-label="Repères de la saison">
        <HeaderFact label="Formation principale" className="col-span-2 sm:col-span-1"
          sub={!lineupsLoading && mainFormation ? `${mainFormation.matches} / ${matches ?? lineupMatches ?? '?'} matchs` : undefined}>
          {lineupsLoading ? '…' : mainFormation ? mainFormation.formation : <span className="text-ink-3 font-normal">N/D</span>}
        </HeaderFact>
        <HeaderFact label="Style observé" className="col-span-2 sm:col-span-1"
          sub={style && reliability === 'trend' ? <span className="text-warn">Tendance · {plural(matches ?? 0, 'match')}</span> : undefined}>
          {!style ? <span className="text-ink-3 font-normal">N/D</span>
            : reliability === 'insufficient' ? <span className="text-ink-3 font-normal">Non établi ({plural(matches ?? 0, 'match')})</span>
              : styleLabel(style)}
        </HeaderFact>
        {ranks.map(r => (
          <HeaderFact key={r.def.key} label={HEADER_LABELS[r.def.key] ?? r.def.label}
            title={`${r.def.sense} · rang parmi ${r.teams} équipes de ${leagueName}`}
            sub={r.rank !== undefined ? <PercentileValue value={Math.round(r.rank)} className="text-xs" /> : 'Sans rang'}>
            {formatTeamValue(r)}
          </HeaderFact>
        ))}
      </dl>

      <p className="flex items-start gap-1.5 text-xs text-ink-3 mt-2 leading-snug">
        <Info className="w-3.5 h-3.5 mt-px shrink-0" aria-hidden />
        <span>
          P = rang percentile parmi {cohort > 0 ? `les ${cohort} équipes` : 'les équipes'} de {leagueName || 'la compétition'} sur la saison, dans le sens de l'indicateur (PPDA bas = rang haut). Valeurs par 90 minutes ou en %.
          {isCup ? ` Coupe d'Europe : ${plural(matches ?? 0, 'match')} dans les données ; rangs parmi les équipes de la compétition, à lire avec prudence.`
            : inProgress ? ' Saison en cours : rangs et style reposent sur peu de matchs ; recoupez avec la saison précédente.' : ''}
        </span>
      </p>
    </>
  );
};

export default TeamHeader;
