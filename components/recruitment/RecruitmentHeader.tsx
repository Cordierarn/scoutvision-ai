/**
 * ScoutVision - Recrutement : en-tête (identité de l'équipe, contexte, actions) et repères de l'analyse
 *
 * Présentation seulement, sur le modèle de l'en-tête de l'Analyse d'équipe : le nom de l'équipe est le
 * titre de page (h1), sans logo un écusson neutre, les repères sont une liste de définitions. Chaque
 * valeur arrive déjà calculée (niveaux de slotNeeds, vivier de l'entonnoir, erreur historique de la
 * validation) : rien n'est compté autrement ici, une donnée absente s'écrit « N/D ».
 */

import React from 'react';
import { CompetitionBadge, TeamLogo } from '../Media';
import { NeedLevel, SlotNeed, projectionError } from '../../utils/recruitment';
import { INTEGER, NEED_LABELS, NEED_STATUS, formatDay } from './shared';

export interface RecruitmentHeaderProps {
  name: string;
  logo?: string;
  competition?: string;
  seasonLabel: string;
  /** L'entrée choisie est une coupe d'Europe : l'analyse porte sur le championnat de l'équipe */
  fromCup?: boolean;
  inProgress?: boolean;
  /** Recherche d'équipe, lien vers l'Analyse d'équipe : rendus par la page */
  actions?: React.ReactNode;
}

/** Identité de l'équipe analysée ; le titre de page (h1) est son nom */
export const RecruitmentHeader: React.FC<RecruitmentHeaderProps> = ({ name, logo, competition, seasonLabel, fromCup, inProgress, actions }) => (
  <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
    <div className="flex items-start gap-3 min-w-0 flex-1 basis-[16rem]" data-recruit="identity">
      <TeamLogo src={logo} name={name} size="lg" className="mt-1" />
      <div className="min-w-0">
        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-ink-3">Recrutement</p>
        <h1 className="font-serif text-[22px] leading-7 font-medium text-ink tracking-[-0.01em] break-words">{name}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
          <CompetitionBadge competition={competition} wrap className="text-ink-2" />
          <span className="sv-tag">{seasonLabel || 'Saison N/D'}</span>
          {fromCup && <span className="sv-tag">Coupe d'Europe</span>}
          {inProgress && <span className="sv-tag">Saison en cours</span>}
        </p>
      </div>
    </div>
    {actions && <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">{actions}</div>}
  </div>
);

const LEVELS: NeedLevel[] = ['high', 'unknown', 'medium', 'low'];
const LEVEL_PLURAL: Record<NeedLevel, [string, string]> = {
  high: ['prioritaire', 'prioritaires'], unknown: ['à évaluer', 'à évaluer'], medium: ['à renforcer', 'à renforcer'], low: ['solide', 'solides'],
};

/** Nombre de postes par niveau, dans l'ordre d'affichage des besoins (niveaux déjà fixés par slotNeeds) */
export const needCounts = (needs: SlotNeed[]): { level: NeedLevel; count: number }[] =>
  LEVELS.map(level => ({ level, count: needs.filter(n => n.level === level).length })).filter(l => l.count > 0);

const Fact: React.FC<{ label: string; children: React.ReactNode; sub?: React.ReactNode; className?: string }> = ({ label, children, sub, className = '' }) => (
  <div className={`bg-surface px-3 py-2 min-w-0 ${className}`}>
    <dt className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-3">{label}</dt>
    <dd className="mt-0.5 text-sm font-semibold text-ink num break-words">
      {children}
      {sub && <span className="block text-xs font-normal text-ink-3 leading-snug">{sub}</span>}
    </dd>
  </div>
);

const ND = <span className="text-ink-3 font-normal">N/D</span>;

export interface RecruitmentFactsProps {
  leagueName: string;
  fromCup: boolean;
  /** Formation des besoins ; undefined : aucune composition exploitable */
  formation?: { name: string; matches: number };
  needs: SlotNeed[];
  /** Joueurs du vivier (première étape de l'entonnoir) ; undefined : pas de recherche */
  pool?: number;
  /** Valeurs de marché de la saison : date du relevé, saison sans relevé, ou hors de l'offre du compte */
  market: { state: 'available'; scrapedAt?: string | null } | { state: 'pastSeason' } | { state: 'locked'; message: string };
  error: ReturnType<typeof projectionError>;
}

/** Repères de l'analyse : championnat, formation, besoins par niveau, vivier, marché, erreur historique du modèle */
export const RecruitmentFacts: React.FC<RecruitmentFactsProps> = ({ leagueName, fromCup, formation, needs, pool, market, error }) => {
  const counts = needCounts(needs);
  return (
    <dl className="grid grid-cols-2 sm:grid-cols-3 2xl:grid-cols-6 gap-px bg-line border border-line rounded-md overflow-hidden" aria-label="Repères de l'analyse" data-recruit="facts">
      <Fact label="Championnat analysé" sub={fromCup ? 'championnat de l\'équipe (entrée : coupe d\'Europe)' : 'rangs parmi ses joueurs'}>{leagueName || ND}</Fact>
      <Fact label="Formation des besoins" sub={formation ? `${formation.matches} match${formation.matches > 1 ? 's' : ''}` : 'poste choisi à la main'}>
        {formation ? formation.name : <span className="text-ink-3 font-normal">Sans composition</span>}
      </Fact>
      <Fact label="Besoins du onze type" className="col-span-2 sm:col-span-1"
        sub={needs.length > 0 ? `${needs.length} poste${needs.length > 1 ? 's' : ''} classés par le modèle` : 'aucun poste mesuré'}>
        {counts.length > 0 ? (
          <span className="flex flex-wrap gap-x-2.5 gap-y-0.5">
            {counts.map(({ level, count }) => {
              const Icon = NEED_LABELS[level].icon;
              return (
                <span key={level} className="inline-flex items-center gap-1 whitespace-nowrap" data-need-count={level}>
                  <Icon className="w-3 h-3" style={{ color: NEED_STATUS[level] }} aria-hidden />
                  {count} <span className="font-normal text-ink-2">{LEVEL_PLURAL[level][count > 1 ? 1 : 0]}</span>
                </span>
              );
            })}
          </span>
        ) : ND}
      </Fact>
      <Fact label="Vivier" sub="joueurs de championnat, hors effectif">{pool !== undefined ? INTEGER.format(pool) : ND}</Fact>
      <Fact label="Valeurs de marché"
        sub={market.state === 'available' ? 'Transfermarkt, saison en cours' : market.state === 'pastSeason' ? 'le relevé ne décrit que la saison en cours' : market.message}>
        {market.state === 'available' ? `Relevé du ${formatDay(market.scrapedAt)}` : <span className="text-ink-3 font-normal">{market.state === 'locked' ? 'Indisponibles' : 'Aucune cette saison'}</span>}
      </Fact>
      <Fact label="Erreur historique"
        sub={error ? `${INTEGER.format(error.moves)} changements de championnat, validation ${error.season}` : 'validation du modèle absente'}>
        {error ? `≈ ${INTEGER.format(error.mae)} points d'indice` : ND}
      </Fact>
    </dl>
  );
};

export default RecruitmentHeader;
