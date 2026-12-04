/**
 * ScoutVision - Analyse d'équipe
 * Qui joue, comment l'équipe joue, ses forces et sa structure : style et forces, onze et
 * formations, effectif et profondeur, tirs. Le Recrutement (besoins, candidats) est une page
 * à part, ouverte sur la même équipe.
 *
 * Données : team_season (teams/<saison>.json), compositions (lineups/), tirs (shots/, chargés
 * à l'ouverture de l'onglet), percentiles des joueurs du pipeline. Rangs d'équipe : teamRank,
 * profil de l'effectif : squadProfile, profondeur : slotDepth (utils/recruitment.ts), comme le
 * Recrutement.
 */

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Activity, Lock, UserSearch } from 'lucide-react';
import { PlayerData, TeamStats, getPlayerSeason, getSeasonLabel, ViewState } from '../types';
import { dataLoader } from '../services/dataLoader';
import { queryService } from '../services/queryService';
import { useAsyncData } from '../hooks/useAsyncData';
import { squadProfile } from '../utils/recruitment';
import { resolveTeamLeague } from '../utils/teamContext';
import { orderFormations } from '../utils/teamLineups';
import { styleReliability, teamMetric, teamMetricRanks, teamValue, STYLE_METRICS } from '../utils/teamMetrics';
import { prepareComparison } from './PlayerComparison';
import { EmptyState } from './ui';
import { can, currentEntitlements, lockedMessage } from '../services/entitlements';
import TeamSearch from './TeamSearch';
import { openRecruitment } from './RecruitmentPage';
import TeamStyleTab from './team/TeamStyleTab';
import TeamHeader from './team/TeamHeader';
import { GroundedAiPanel } from './ai/GroundedAiPanel';
import { aiOpposition } from '../services/groundedAiService';
import { buildOppositionFacts } from '../utils/oppositionFacts';
import TeamLineupTab from './team/TeamLineupTab';
import TeamNetworkTab from './team/TeamNetworkTab';
import TeamSquadTab from './team/TeamSquadTab';
import TeamShotsTab from './team/TeamShotsTab';
import { TEAM_TABS, TeamTab, teamMemory } from './team/teamMemory';

interface TeamAnalysisProps {
  playerData: PlayerData[];
  teamStats: TeamStats[];
  onSelectPlayer?: (player: PlayerData) => void;
  onNavigate?: (view: string) => void;
}

const HEADER_METRICS = ['xG per 90', 'xGA per 90', 'Possession, %', 'PPDA', 'Field tilt'].map(k => teamMetric(k)!);

const TeamAnalysis: React.FC<TeamAnalysisProps> = ({ playerData, teamStats, onSelectPlayer, onNavigate }) => {
  // Une équipe retenue n'est reprise que si elle existe dans les saisons chargées
  const [team, setTeam] = useState(() => (queryService.getTeamPlayers(teamMemory.team).length ? teamMemory.team : ''));
  const [tab, setTab] = useState<TeamTab>(teamMemory.tab);
  useEffect(() => { teamMemory.team = team; teamMemory.tab = tab; }, [team, tab]);

  const players = useMemo(() => (team ? queryService.getTeamPlayers(team) : []), [team]);
  const stats = useMemo(() => (team ? queryService.getTeamStats(team) : null), [team]);
  const info = team ? queryService.getTeamInfo(team) : null;
  const first = players[0];
  const ctx = useMemo(() => (first ? {
    teamId: first['Team ID'], name: first.Team, season: getPlayerSeason(first), competition: first.Competition,
    seasonLabel: /^\d{4}$/.test(String(first.Season ?? '')) ? String(first.Season) : getSeasonLabel(getPlayerSeason(first)),
  } : null), [first]);
  const allSeasons = useMemo(() => new Set(playerData.map(getPlayerSeason)).size > 1, [playerData]);
  const matches = teamValue(stats, 'Matches');

  // Compositions : partagées par l'en-tête (formation principale), le onze et la profondeur
  const lineupsData = useAsyncData(
    ctx?.teamId && ctx.season && ctx.competition ? () => dataLoader.loadLineups(ctx.season, ctx.competition!) : null,
    [ctx?.teamId, ctx?.season, ctx?.competition],
  );
  const lineups = lineupsData.status === 'success' ? lineupsData.data?.[ctx!.teamId!] ?? null
    : lineupsData.status === 'idle' ? null : undefined;
  const mainFormation = useMemo(() => orderFormations(lineups)[0], [lineups]);

  // Réseau de passes agrégé : chargé seulement quand son onglet est ouvert
  // Réseaux : fonction d'offre (teams.networks) ; sans elle, aucun fichier demandé (le serveur le refuserait)
  const networksAllowed = can('teams.networks');
  const networksData = useAsyncData(
    tab === 'NETWORK' && networksAllowed && ctx?.teamId && ctx.season && ctx.competition ? () => dataLoader.loadNetworks(ctx.season, ctx.competition!) : null,
    [tab === 'NETWORK', networksAllowed, ctx?.teamId, ctx?.season, ctx?.competition],
  );
  const network = networksData.status === 'success' ? networksData.data?.[ctx!.teamId!] ?? null
    : networksData.status === 'idle' ? null : undefined;

  // Profil de l'effectif : même championnat de référence et même fonction que le Recrutement
  const league = useMemo(() => (team ? resolveTeamLeague(team, playerData) : null), [team, playerData]);
  const profile = useMemo(() => {
    if (!league || league.missingLeague !== false) return null;
    return squadProfile(league.teamId, league.seasonRows.filter(p => p.Competition === league.competition));
  }, [league]);
  const profileLeague = league && league.missingLeague === false ? league.leagueName : undefined;
  const profileNote = league && league.missingLeague === false && league.fromCup
    ? <p className="text-xs text-ink-3 mb-2">Calculé sur le championnat de l'équipe ({league.leagueName}) : l'entrée choisie est une coupe d'Europe.</p>
    : undefined;
  const leagueName = dataLoader.getCompetition(ctx?.competition)?.name ?? ctx?.competition ?? '';

  const ranks = useMemo(() => (stats ? teamMetricRanks(stats, teamStats, HEADER_METRICS) : []), [stats, teamStats]);
  const style = stats?.Style as string | undefined;
  const reliability = styleReliability(matches, style);
  const inProgress = league && league.missingLeague === false ? league.inProgress : false;
  const isCup = ctx?.competition ? (dataLoader.getCompetition(ctx.competition)?.type ?? 'league') !== 'league' : false;

  // ===== Défilement : mémorisé par onglet, restauré au retour d'une fiche =====
  const rootRef = useRef<HTMLDivElement>(null);
  const restoring = useRef(true);
  useEffect(() => {
    const scroller = rootRef.current?.closest('.overflow-y-auto') as HTMLElement | null;
    if (!scroller) return;
    const onScroll = () => { if (!restoring.current) teamMemory.scroll[tab] = scroller.scrollTop; };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [tab]);
  const contentReady = tab === 'SHOTS' || tab === 'STYLE' || (tab === 'NETWORK' ? (!networksAllowed || network !== undefined) : lineups !== undefined);
  useLayoutEffect(() => {
    const scroller = rootRef.current?.closest('.overflow-y-auto') as HTMLElement | null;
    const target = teamMemory.scroll[tab] ?? 0;
    if (!scroller || !contentReady) return;
    restoring.current = true;
    let frames = 0;
    let raf = 0;
    // La hauteur finale arrive avec les images et les graphiques : quelques images au plus
    const step = () => {
      scroller.scrollTop = target;
      if (Math.abs(scroller.scrollTop - target) > 2 && frames++ < 30) raf = requestAnimationFrame(step);
      else restoring.current = false;
    };
    step();
    return () => { cancelAnimationFrame(raf); restoring.current = false; };
  }, [tab, contentReady, team]);

  const pickTeam = (key: string) => {
    if (key !== team) teamMemory.scroll = {};
    setTeam(key);
  };

  // ===== Onglets (ARIA : flèches, Début, Fin ; activation automatique) =====
  const tabRefs = useRef(new Map<TeamTab, HTMLButtonElement>());
  const onTabKey = (e: React.KeyboardEvent, index: number) => {
    const last = TEAM_TABS.length - 1;
    const next = e.key === 'ArrowRight' ? (index === last ? 0 : index + 1) : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : e.key === 'Home' ? 0 : e.key === 'End' ? last : null;
    if (next === null) return;
    e.preventDefault();
    const key = TEAM_TABS[next].key;
    setTab(key);
    tabRefs.current.get(key)?.focus();
  };

  const compare = onNavigate ? (p: PlayerData) => { prepareComparison([p]); onNavigate(ViewState.COMPARISON); } : undefined;

  const aiAllowed = can('ai.opposition');
  const tabLabel = TEAM_TABS.find(t => t.key === tab)?.label ?? '';

  return (
    <div ref={rootRef} className="sv-analysis animate-fade-in">
      {/* ===== En-tête : identité, contexte, repères, onglets ===== */}
      <div className="bg-surface border-b border-line px-4 sm:px-5 pt-4">
        {info && ctx ? (
          <TeamHeader name={info.name} logo={info.logo} competition={info.competition} leagueName={leagueName} seasonLabel={ctx.seasonLabel}
            matches={matches} isCup={isCup} inProgress={inProgress} mainFormation={mainFormation} lineupsLoading={lineups === undefined}
            lineupMatches={lineups?.matches} style={style} reliability={reliability} ranks={ranks}
            actions={<>
              <TeamSearch className="w-full sm:w-64" selected={team} onPick={pickTeam} label="Changer d'équipe" />
              {onNavigate && (can('recruitment.use')
                ? (
                  <button type="button" className="sv-btn sv-btn-secondary sv-btn-sm justify-center shrink-0" onClick={() => { openRecruitment(team); onNavigate(ViewState.RECRUITMENT); }}>
                    <UserSearch className="w-3.5 h-3.5" aria-hidden /> Voir les besoins de recrutement
                  </button>
                ) : (
                  <span className="inline-flex items-center justify-center gap-1.5 text-xs text-ink-3 sm:max-w-[16rem]" title={lockedMessage('Recrutement', currentEntitlements(), 'recruitment.use')}>
                    <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden />{lockedMessage('Recrutement', currentEntitlements(), 'recruitment.use')}
                  </span>
                ))}
            </>} />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <h1 className="font-serif text-[22px] leading-7 font-medium text-ink tracking-[-0.01em]">Analyse d'équipe</h1>
            <TeamSearch className="w-full sm:w-72" selected={team} onPick={pickTeam} label="Rechercher une équipe" />
          </div>
        )}

        <div role="tablist" aria-label="Sections de l'analyse d'équipe" className="grid grid-cols-2 sm:flex sm:items-end sm:gap-1 mt-3">
          {TEAM_TABS.map((t, i) => (
            <button key={t.key} ref={el => { if (el) tabRefs.current.set(t.key, el); }} type="button" role="tab" id={`team-tab-${t.key}`}
              aria-selected={tab === t.key} aria-controls={`team-panel-${t.key}`} tabIndex={tab === t.key ? 0 : -1}
              disabled={!team} onClick={() => setTab(t.key)} onKeyDown={e => onTabKey(e, i)}
              className={`sv-tab justify-center text-center !whitespace-normal !h-auto min-h-11 sm:min-h-9 py-1.5 leading-tight last:col-span-2 sm:justify-start sm:!whitespace-nowrap ${tab === t.key ? 'sv-tab-on' : ''}`}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* ===== Contenu ===== */}
      <div role="tabpanel" id={`team-panel-${tab}`} aria-labelledby={`team-tab-${tab}`} tabIndex={-1}>
        {!team || !ctx ? (
          <EmptyState icon={Activity} className="py-20" title="Choisissez une équipe">
            Recherchez un club : vue d'ensemble (attaque, défense, style), onze et formations, réseau de passes, effectif et profondeur, tirs.
          </EmptyState>
        ) : (
          <>
            <h2 className="sr-only">{tabLabel}</h2>
            {tab === 'STYLE' && (
              <>
                <TeamStyleTab team={stats} teams={teamStats} leagueName={leagueName} allSeasons={allSeasons} />
                {/* Briefing d'opposition IA ancré : faits déjà affichés (statistiques, rangs, formation, effectif), résultat non enregistré */}
                <div className="px-4 sm:px-5 pb-5">
                  <GroundedAiPanel title="Briefing d'opposition" resetKey={team}
                    help="L'IA rédige un briefing à partir des seuls faits d'équipe ScoutVision (statistiques de saison et leur rang dans la compétition, formation principale et titulaires, profil de l'effectif, joueurs les plus utilisés avec leur rôle). Le serveur rejette tout nombre absent des faits, tout sujet non mesuré et toute prédiction. Aucune donnée individuelle brute n'est transmise."
                    description="Quatre sections : identité et résultats, style et tendances, forces et vulnérabilités statistiques, points à préparer."
                    disabled={!stats || !aiAllowed}
                    disabledReason={!aiAllowed ? lockedMessage('Briefing d\'opposition', currentEntitlements(), 'ai.opposition') : 'Aucune statistique d\'équipe pour cette compétition : le briefing n\'a pas de faits.'}
                    request={() => aiOpposition(buildOppositionFacts({
                      name: ctx.name, competition: leagueName, season: ctx.seasonLabel, stats, isCup,
                      ranks: stats ? teamMetricRanks(stats, teamStats, [...HEADER_METRICS, ...STYLE_METRICS.filter(m => !HEADER_METRICS.includes(m))]) : [],
                      mainFormation, profile, players, seasonInProgress: inProgress,
                    }))} />
                </div>
              </>
            )}
            {tab === 'LINEUP' && (
              <TeamLineupTab key={team} teamKey={team} lineups={lineups} lineupsError={lineupsData.error} onRetry={lineupsData.retry}
                players={players} teamMatches={matches} onSelectPlayer={onSelectPlayer} />
            )}
            {tab === 'NETWORK' && (
              <TeamNetworkTab key={team} teamKey={team} network={network} networkError={networksData.error} onRetry={networksData.retry}
                players={players} teamMatches={matches} onSelectPlayer={onSelectPlayer} locked={!networksAllowed} />
            )}
            {tab === 'SQUAD' && (
              <TeamSquadTab key={team} teamKey={team} lineups={lineups} lineupsError={lineupsData.error} onRetryLineups={lineupsData.retry}
                players={players} teamMatches={matches} profile={profile} profileLeague={profileLeague} profileNote={profileNote}
                onSelectPlayer={onSelectPlayer} onCompare={compare} />
            )}
            {tab === 'SHOTS' && !can('players.shots') && (
              <div className="p-4 sm:p-5"><div className="sv-panel">
                <EmptyState icon={Lock} title={lockedMessage('Cartes de tirs', currentEntitlements(), 'players.shots')} />
              </div></div>
            )}
            {tab === 'SHOTS' && can('players.shots') && (
              <TeamShotsTab key={team} teamName={ctx.name} season={ctx.season} competition={ctx.competition} teamMatches={matches} players={players} />
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default TeamAnalysis;
