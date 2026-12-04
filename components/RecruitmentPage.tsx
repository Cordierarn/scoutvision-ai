/**
 * ScoutVision - page Recrutement : choix de l'équipe, puis besoins par poste et candidats
 * (RecruitmentPanel). État propre, distinct de l'Analyse d'équipe ; l'Analyse d'équipe l'ouvre
 * sur son équipe par openRecruitment.
 *
 * En-tête (phase 5C.5B) : identité de l'équipe en titre de page, comme l'Analyse d'équipe
 * (RecruitmentHeader) ; sans équipe, le titre est « Recrutement » et la recherche est seule.
 */

import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, UserSearch } from 'lucide-react';
import { PlayerData, TeamStats, ViewState, getPlayerSeason, getSeasonLabel } from '../types';
import { queryService } from '../services/queryService';
import { resolveTeamLeague } from '../utils/teamContext';
import { EmptyState, Skeleton } from './ui';
import TeamSearch from './TeamSearch';
import RecruitmentHeader from './recruitment/RecruitmentHeader';
import { openTeamAnalysis } from './team/teamMemory';

// Panneau chargé à la demande (phase 5C.5B.1) : son code, TanStack Table et Radix Popover ne pèsent pas sur le
// lot principal, que reçoivent aussi les comptes pour qui le Recrutement reste retenu.
const RecruitmentPanel = lazy(() => import('./RecruitmentPanel'));

const recruitmentMemory = { team: '' };

/** Ouvre le Recrutement sur une équipe (clé « équipe · compétition saison ») */
export function openRecruitment(teamKey: string): void {
  recruitmentMemory.team = teamKey;
}

const RecruitmentPage: React.FC<{
  playerData: PlayerData[];
  teamStats: TeamStats[];
  onSelectPlayer?: (player: PlayerData) => void;
  onNavigate?: (view: string) => void;
}> = ({ playerData, teamStats, onSelectPlayer, onNavigate }) => {
  const [team, setTeam] = useState(() => (queryService.getTeamPlayers(recruitmentMemory.team).length ? recruitmentMemory.team : ''));
  useEffect(() => { recruitmentMemory.team = team; }, [team]);
  const info = team ? queryService.getTeamInfo(team) : null;
  const first = team ? queryService.getTeamPlayers(team)[0] : undefined;
  const seasonLabel = first ? (/^\d{4}$/.test(String(first.Season ?? '')) ? String(first.Season) : getSeasonLabel(getPlayerSeason(first))) : '';
  // Même lecture que le panneau (coupe d'Europe, saison en cours) : étiquettes de l'en-tête seulement
  const league = useMemo(() => {
    const resolved = team ? resolveTeamLeague(team, playerData) : null;
    return resolved && resolved.missingLeague === false ? resolved : null;
  }, [team, playerData]);
  const search = <TeamSearch className="w-full sm:w-64" selected={team} onPick={setTeam} label={info ? 'Changer d\'équipe' : 'Rechercher une équipe'} />;

  return (
    <div className="sv-analysis animate-fade-in">
      <div className="bg-surface border-b border-line px-4 sm:px-5 py-3">
        {info ? (
          <RecruitmentHeader name={info.name} logo={info.logo} competition={info.competition} seasonLabel={seasonLabel}
            fromCup={league?.fromCup} inProgress={league?.inProgress}
            actions={(
              <>
                {search}
                {onNavigate && (
                  <button type="button" className="sv-btn sv-btn-secondary sv-btn-sm justify-center shrink-0" onClick={() => { openTeamAnalysis(team); onNavigate(ViewState.TEAM_ANALYSIS); }}>
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden /> Analyse de l'équipe
                  </button>
                )}
              </>
            )} />
        ) : (
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <h1 className="font-serif text-[22px] leading-7 font-medium text-ink tracking-[-0.01em]">Recrutement</h1>
              <p className="text-xs text-ink-3 mt-0.5">Besoins d'une équipe par poste, puis joueurs projetés chez elle la saison prochaine.</p>
            </div>
            {search}
          </div>
        )}
      </div>
      {!team ? (
        <EmptyState icon={UserSearch} className="py-20" title="Choisissez une équipe">
          Besoins par poste du onze type, profil de l'effectif et joueurs projetés dans l'équipe la saison prochaine.
        </EmptyState>
      ) : (
        <Suspense fallback={<div className="p-4 sm:p-5" role="status" aria-label="Chargement du recrutement"><Skeleton /></div>}>
          <RecruitmentPanel key={team} teamKey={team} playerData={playerData} teamStats={teamStats} onSelectPlayer={onSelectPlayer} onNavigate={onNavigate} />
        </Suspense>
      )}
    </div>
  );
};

export default RecruitmentPage;
