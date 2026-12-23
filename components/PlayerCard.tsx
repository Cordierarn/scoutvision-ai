
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { PlayerData, ShotEvent, extractSeason, getPlayerSeason, getPlayerSeasonId, getSeasonShortLabel, getSeasonLabel } from '../types';
import { useShots } from '../hooks/useShots';
import { useAsyncData } from '../hooks/useAsyncData';
import PlayerHeatmap from './PlayerHeatmap';
import { metricLabel, positionName } from '../utils/labels';
import { ImpactPanel, DevelopmentPanel, buildReportInsights } from './PlayerInsights';
import { dataLoader } from '../services/dataLoader';
import { ArrowLeft, Sparkles, FileText, Download, Settings2, X, Check, Search, Award, Crosshair, TrendingUp, TrendingDown, Minus, Radar as RadarIcon, ChartBarBig, LayoutGrid, Lock } from 'lucide-react';
import { ResponsiveContainer, RadarChart, PolarGrid, PolarAngleAxis, PolarRadiusAxis, Radar, Tooltip } from 'recharts';
import { ScoutReportError } from '../services/scoutReportService';
import { findReportForPlayer, subscribeReports } from '../services/scoutReportStore';
import { ScoutReportRecord } from '../types/scoutReport';
import { draftDossier, generateAndStore } from './reports/generateReport';
import { downloadReportPdf } from '../utils/scoutReportExport';
import { rankPresets, ROLE_CORE_WEIGHT, MIDFIELD_PROFILE_BONUS } from '../utils/rolePresets';
import { formatTotal, metricValue } from '../utils/metricFormat';
import { getRadarMetricsForPosition, filterAvailableMetrics, getPositionCategory, getPositionCategoryLabel, getMetricKeys, isMetricKey } from '../utils/positionMetrics';
import ReactMarkdown from 'react-markdown';
import { Panel, Stat, PercentileRow, PercentileValue, PercentileLegend, LegendItem, EmptyState, Delta, PolarTick, InfoTip, LoadError, SkeletonBlock, IndexBar } from './ui';
import { groupMetrics } from '../utils/metricCategories';
import { isSeasonInProgress, MIN_NETWORK_MATCHES, MIN_RAPM_MINUTES, PIPELINE_PERCENTILE_HELP, RATING_HELP, roleIndexHelp } from '../utils/sampleContext';
import { REFERENCE, CONTEXT, INK, polarGridProps } from '../theme/charts';
import ShotPitch, { ShotLegend } from './ShotPitch';
import { formatEuro } from '../utils/format';
import ReliabilitySummary from './ReliabilitySummary';
import { playerMetricReliability, reliabilityText } from '../utils/reliability';
import { can, currentEntitlements, lockedMessage } from '../services/entitlements';
import { PlanLockNote } from './ui/PlanLock';
import { PlayerHero } from './player/PlayerHero';
import { goToSection, KeyFigure, ProfileSection, SectionNav, WatchButton } from './player/ProfileLayout';
import { ProfileTessellation } from './player/ProfileTessellation';
import { evolutionComparable, heroFacts } from './player/playerProfile';

// Libellé d'axe du radar : « par 90 » abrégé en « /90 » comme dans les tableaux, pour tenir sur deux lignes sans être coupé
const radarAxisLabel = (label: string) => label.replace(/ par 90$/, ' /90');

interface PlayerCardProps {
  player: PlayerData;
  onBack: () => void;
  allPlayers: PlayerData[];
}

/**
 * Même joueur (identifiant PitchAPI, repli sur le nom)
 */
const isSamePlayer = (a: PlayerData, b: PlayerData): boolean =>
  a['Player ID'] && b['Player ID'] ? a['Player ID'] === b['Player ID'] : a.Player === b.Player;

/**
 * Tir du joueur (identifiant PitchAPI, repli sur le nom)
 */
const isPlayerShot = (s: ShotEvent, player: PlayerData): boolean =>
  player['Player ID'] ? s.player_id === player['Player ID'] : s.player === player.Player;

const NO_ROWS: PlayerData[] = [];

/** Libellé court sur téléphone, complet à partir de la largeur sm */
const MobileLabel: React.FC<{ short: string; full: string }> = ({ short, full }) => (
  <><span className="sm:hidden">{short}</span><span className="hidden sm:inline">{full}</span></>
);

type ComparisonMode = 'all' | 'position' | 'league' | 'position_league';

// Les métriques par défaut seront maintenant calculées dynamiquement selon la position

// Labels for comparison modes
const COMPARISON_LABELS: Record<ComparisonMode, string> = {
  all: 'vs tous les joueurs',
  position: 'vs même poste',
  league: 'vs même compétition',
  position_league: 'vs même poste et compétition'
};

const COMPARISON_SHORT_LABELS: Record<ComparisonMode, string> = {
  all: 'Tous',
  position: 'Poste',
  league: 'Compét.',
  position_league: 'Poste+compét.'
};

const PlayerCard: React.FC<PlayerCardProps> = ({ player, onBack, allPlayers }) => {
  // Dossier de scouting enregistré pour cette ligne joueur-saison (synthèses IA versionnées, observations)
  const [record, setRecord] = useState<ScoutReportRecord | undefined>(() => findReportForPlayer(getPlayerSeasonId(player)));
  const [summaryId, setSummaryId] = useState<string | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [comparisonMode, setComparisonMode] = useState<ComparisonMode>('position');
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  // Boutons désactivés pendant l'action : le focus leur revient ensuite au lieu de retomber sur le document
  const generateRef = useRef<HTMLButtonElement>(null);
  const exportRef = useRef<HTMLButtonElement>(null);
  const refocus = (ref: React.RefObject<HTMLButtonElement | null>) => requestAnimationFrame(() => { if (document.activeElement === document.body) ref.current?.focus(); });
  
  // Get position-based default metrics
  const defaultMetrics = useMemo(() => {
    const positionMetrics = getRadarMetricsForPosition(player.Position);
    return filterAvailableMetrics(positionMetrics, player);
  }, [player]);
  
  // Custom Metric Config State
  const [activeMetrics, setActiveMetrics] = useState<string[]>([]);
  const [showMetricConfig, setShowMetricConfig] = useState(false);
  // Largeur du radar (téléphone) : sous 340 px rayon réduit ; sous 260 px (écran de 320 px, zoom 200 %)
  // libellés sur trois lignes plus étroites, coupés entre les mots, pour rester lisibles sans déborder
  const [radarWidth, setRadarWidth] = useState(0);
  const radarNarrow = radarWidth > 0 && radarWidth < 340;
  const radarCompact = radarWidth > 0 && radarWidth < 260;
  const [metricSearch, setMetricSearch] = useState('');
  
  // Dossier propre à la ligne joueur-saison affichée, suivi des modifications du stockage local
  useEffect(() => {
    const id = getPlayerSeasonId(player);
    const sync = () => setRecord(findReportForPlayer(id));
    sync();
    setSummaryId(null);
    setReportError(null);
    setExportError(null);
    return subscribeReports(sync);
  }, [player]);
  const summaries = record?.generatedSummaries ?? [];
  const summary = summaries.find(v => v.id === summaryId) ?? summaries[summaries.length - 1];
  const report = summary?.content ?? null;

  // Initialize metrics when player changes
  useEffect(() => {
    const positionMetrics = getRadarMetricsForPosition(player.Position);
    const available = filterAvailableMetrics(positionMetrics, player);
    setActiveMetrics(available.length > 0 ? available : ['xG', 'xA', 'Goals', 'Assists']);
  }, [player]);
  
  // Position category for display
  const positionCategory = useMemo(() => {
    const cat = getPositionCategory(player.Position);
    return getPositionCategoryLabel(cat);
  }, [player]);

  // US-05: Find same player in other seasons for evolution tracking
  // La saison précédente est chargée à la demande (une seule saison est en mémoire) :
  // idle s'il n'y a pas de saison précédente, puis loading, success (éventuellement sans le joueur) ou error
  const previousSeasonId = useMemo(() => {
    const seasons = dataLoader.getCachedIndex()?.seasons.map(s => s.id) ?? [];
    return seasons[seasons.indexOf(getPlayerSeason(player)) - 1];
  }, [player]);
  const previousRequest = useAsyncData(
    previousSeasonId
      ? () => dataLoader.loadSeason(previousSeasonId).then(data => data.players.filter(p => isSamePlayer(p, player)))
      : null,
    [previousSeasonId, player],
  );
  const previousSeasonRows = previousRequest.data ?? NO_ROWS;

  const playerSeasons = useMemo(() => {
    const currentSeason = getPlayerSeason(player);
    
    // Other seasons of the same player, one row per season (the one with most minutes)
    const bySeason = new Map<string, PlayerData>();
    [...allPlayers.filter(p => isSamePlayer(p, player)), ...previousSeasonRows].forEach(p => {
      const season = getPlayerSeason(p);
      if (season === currentSeason) return;
      const kept = bySeason.get(season);
      if (!kept || (Number(p["Minutes played"]) || 0) > (Number(kept["Minutes played"]) || 0)) {
        bySeason.set(season, p);
      }
    });
    
    // Return sorted by season (most recent first)
    return [player, ...bySeason.values()].sort((a, b) =>
      getPlayerSeason(b).localeCompare(getPlayerSeason(a))
    );
  }, [player, allPlayers, previousSeasonRows]);

  // Calculate evolution data if we have multiple seasons
  const evolutionData = useMemo(() => {
    if (playerSeasons.length < 2) return null;
    
    const currentSeason = playerSeasons[0];
    const previousSeason = playerSeasons[1];
    
    const metrics = activeMetrics.slice(0, 8); // Take first 8 for comparison
    
    return metrics.map(key => {
      const currentVal = Number(currentSeason[key]) || 0;
      const previousVal = Number(previousSeason[key]) || 0;
      const diff = currentVal - previousVal;
      const percentChange = previousVal !== 0 ? ((diff / previousVal) * 100) : (currentVal > 0 ? 100 : 0);
      
      return {
        metric: key,
        shortMetric: metricLabel(key),
        current: currentVal,
        previous: previousVal,
        diff,
        percentChange: Math.round(percentChange),
        trend: diff > 0.01 ? 'up' : diff < -0.01 ? 'down' : 'stable'
      };
    });
  }, [playerSeasons, activeMetrics]);

  // Available Numeric Keys
  const availableMetrics = useMemo(() => {
    if (!player) return [];
    return getMetricKeys([player]);
  }, [player]);

  // Calculate Best Roles (US-09)
  // Métriques clés du rôle pour la projection à un an
  const developmentMetrics = useMemo(() =>
    [...getRadarMetricsForPosition(player.Position), 'Rating'], [player.Position]);

  // Rôles officiels (utils/rolePresets.json) : même indice que le Chasseur de pépites
  const bestRoles = useMemo(() => rankPresets(player), [player]);

  // Shot Map Data : chargement, échec et « aucun tir » sont distincts
  const shotsRequest = useShots(getPlayerSeason(player), player.Competition);
  const competitionShots = shotsRequest.shots;
  const shotsReady = shotsRequest.status === 'success';
  const playerShots = useMemo(() => {
    return competitionShots.filter(s => isPlayerShot(s, player));
  }, [competitionShots, player]);

  const shotStats = useMemo(() => {
    const total = playerShots.length;
    const goals = playerShots.filter(s => s.result === 'Goal').length;
    const xG = playerShots.reduce((acc, curr) => acc + curr.xG, 0);
    return { total, goals, xG };
  }, [playerShots]);

  const toggleMetric = (key: string) => {
    if (activeMetrics.includes(key)) {
        setActiveMetrics(activeMetrics.filter(m => m !== key));
    } else {
        if (activeMetrics.length < 12) {
            setActiveMetrics([...activeMetrics, key]);
        }
    }
  };

  // Filter cohort based on selected mode
  const cohort = useMemo(() => {
    return allPlayers.filter(p => {
      if (comparisonMode === 'position') return p.Position === player.Position;
      if (comparisonMode === 'league') return p.League === player.League;
      if (comparisonMode === 'position_league') return p.Position === player.Position && p.League === player.League;
      return true; // 'all'
    });
  }, [allPlayers, player, comparisonMode]);

  // Cohort description for display
  const cohortDescription = useMemo(() => {
    const count = cohort.length;
    // Poste absent des données : pas de « postes inconnus » au pluriel
    const role = player.Position ? `${positionName(player.Position).toLowerCase()}s` : 'joueurs sans poste';
    switch (comparisonMode) {
      case 'position':
        return `${count} ${role}, toutes compétitions`;
      case 'league':
        const leagueName = player.League?.split(' ').slice(0, -1).join(' ') || 'la compétition';
        return `${count} joueurs en ${leagueName}`;
      case 'position_league':
        const league = player.League?.split(' ').slice(0, -1).join(' ') || 'la compétition';
        return `${count} ${role} en ${league}`;
      default:
        return `${count} joueurs au total`;
    }
  }, [cohort, comparisonMode, player]);

  // Fiabilité des métriques par 90 (modèle du pipeline) : facultative, la fiche s'en passe si le fichier manque
  const reliabilityModel = useAsyncData(() => dataLoader.loadReliability().catch(() => null), []).data;
  const playerMinutes = typeof player['Minutes played'] === 'number' ? player['Minutes played'] as number : undefined;

  const chartData = useMemo(() => {
    return activeMetrics.map(key => {
      const val = Number(player[key]) || 0;
      
      // Calculate Percentile Rank within Cohort
      const values = cohort.map(p => Number(p[key]) || 0).sort((a, b) => a - b);
      const countBelow = values.filter(v => v < val).length;
      const countEqual = values.filter(v => v === val).length;
      
      // Rank calculation: (Below + 0.5 * Equal) / Total * 100
      let percentile = 50;
      if (values.length > 1) {
          percentile = Math.round(((countBelow + (0.5 * countEqual)) / values.length) * 100);
      } else if (values.length === 1) {
          percentile = 100;
      }

      // Calculate actual rank position
      const rank = values.length - countBelow;

      // Dynamic label creation
      const label = metricLabel(key);

      return {
        subject: label,
        fullSubject: key,
        A: percentile,
        fullMark: 100,
        rawValue: val,
        cohortSize: values.length,
        rank: rank,
        topPercent: Math.max(1, Math.round((rank / values.length) * 100))
      };
    });
  }, [player, cohort, activeMetrics]);

  // Calculate average percentile for summary
  const averagePercentile = useMemo(() => {
    if (chartData.length === 0) return 0;
    return Math.round(chartData.reduce((sum, d) => sum + d.A, 0) / chartData.length);
  }, [chartData]);

  // Get top 3 metrics where player excels
  const topMetrics = useMemo(() => {
    return [...chartData]
      .sort((a, b) => b.A - a.A)
      .slice(0, 3)
      .filter(m => m.A >= 70);
  }, [chartData]);

  const handleGenerateReport = async () => {
    setLoadingReport(true);
    setReportError(null);
    try {
      const curves = await dataLoader.loadAgeCurves().catch(() => null);
      // Synthèse rédigée par le serveur puis enregistrée comme nouvelle version du dossier local
      const outcome = await generateAndStore(player, curves);
      setRecord(outcome.record);
      setSummaryId(outcome.summary.id);
    } catch (error) {
      setReportError(error instanceof ScoutReportError ? error.message : 'Le rapport n\'a pas pu être généré. Réessayez.');
    } finally {
      setLoadingReport(false);
      refocus(generateRef);
    }
  };

  // PDF structuré (texte sélectionnable) du dossier ; sans dossier enregistré, à partir d'un snapshot non enregistré
  const handleExportPDF = async () => {
    // Export absent de l'offre du compte : le bouton n'est pas proposé, et rien n'est produit
    if (!can('export.pdf')) { setExportError(lockedMessage('Export PDF')); return; }
    setIsExporting(true);
    setExportError(null);
    try {
      const source = record ?? await draftDossier(player, await dataLoader.loadAgeCurves().catch(() => null));
      await downloadReportPdf(source, { summaryId: summary?.id, dataGeneratedAt: dataIndex?.generatedAt });
    } catch (error) {
      console.error('Échec de l\'export PDF :', error);
      setExportError('Échec de l\'export PDF. Réessayez.');
    } finally {
      setIsExporting(false);
      refocus(exportRef);
    }
  };

  // Forces et faiblesses : métriques du radar les mieux et les moins bien classées dans le groupe de comparaison
  const strengths = useMemo(() => [...chartData].sort((a, b) => b.A - a.A).filter(m => m.A >= 70).slice(0, 4), [chartData]);
  const weaknesses = useMemo(() => [...chartData].sort((a, b) => a.A - b.A).filter(m => m.A <= 30).slice(0, 4), [chartData]);

  const formatRaw = (v: number) => (Number.isInteger(v) ? v.toLocaleString('fr-FR') : v.toLocaleString('fr-FR', { maximumFractionDigits: 2 }));
  const fixed = (v: number, digits: number) => v.toLocaleString('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const playerSeason = extractSeason(player.League);
  const market = typeof player['Market value'] === 'number' ? player['Market value'] : undefined;
  const estimate = typeof player['Estimated value'] === 'number' ? player['Estimated value'] : undefined;
  const contract = player['Contract expires'] ? String(player['Contract expires']) : undefined;
  const dataIndex = dataLoader.getCachedIndex();
  const loadedSeasons = dataIndex?.seasons ?? [];
  const isCurrentSeason = loadedSeasons[loadedSeasons.length - 1]?.id === playerSeason;
  const contractMonths = contract ? Math.round((new Date(contract).getTime() - Date.now()) / (30.44 * 86400000)) : undefined;
  const valuation = dataIndex?.models?.valuation;

  // Saison pas encore terminée à la date des données : échantillon partiel, signalé dans l'en-tête
  const seasonInProgress = isCurrentSeason && isSeasonInProgress(getPlayerSeason(player), player.Season, dataIndex?.generatedAt);
  const matches = Number(player['Matches played']) || 0;
  const minutes = Number(player['Minutes played']) || 0;
  const coverage = typeof player['Analytics coverage'] === 'number' ? player['Analytics coverage'] : undefined;
  // Deux notions distinctes : la taille de l'échantillon de la saison, et la fiabilité propre à chaque indicateur
  const sampleHelp = [
    `Échantillon limité : saison en cours, ${matches} matchs et ${minutes.toLocaleString('fr-FR')} minutes au ${dataIndex?.generatedAt ? new Date(dataIndex.generatedAt).toLocaleDateString('fr-FR') : '—'}.`,
    'Les valeurs par 90 et les percentiles peuvent encore varier sensiblement (les valeurs par 90 sont ramenées vers la moyenne du rôle quand les minutes sont faibles). Un petit échantillon rend la mesure moins stable ; il n\'indique pas une performance moins bonne.',
    ...(coverage !== undefined && coverage < 1 ? [`Statistiques avancées disponibles sur ${Math.round(coverage * 100)} % des minutes du joueur.`] : []),
    `Fiabilité propre à chaque indicateur, indépendante de la saison en cours : réseau de passes à partir de ${MIN_NETWORK_MATCHES} matchs, percentile RAPM à partir de ${MIN_RAPM_MINUTES} minutes sur deux saisons, finition mesurée sur la carrière. Voir chaque carte d'« Impact et valeur ».`,
  ].join('\n');

  // Radar : percentile du joueur et repère de la médiane du groupe (50)
  const radarData = useMemo(() => chartData.map(d => ({ ...d, median: 50 })), [chartData]);

  // Lien radar ↔ percentiles : métrique survolée dans l'un, mise en évidence dans l'autre
  const [focusMetric, setFocusMetric] = useState<string | null>(null);
  const focusBySubject = (subject: string | null) => setFocusMetric(subject ? chartData.find(d => d.subject === subject)?.fullSubject ?? null : null);
  const focusEvents = (key: string) => ({
    onMouseEnter: () => setFocusMetric(key),
    onMouseLeave: () => setFocusMetric(null),
    onFocus: () => setFocusMetric(key),
    onBlur: () => setFocusMetric(null),
    tabIndex: 0,
  });

  // Toutes les métriques : par catégorie, avec recherche locale
  const [metricQuery, setMetricQuery] = useState('');
  useEffect(() => { setMetricQuery(''); }, [player]);
  const allMetricKeys = useMemo(() => Object.entries(player).filter(([key, value]) => isMetricKey(key, value)).map(([key]) => key), [player]);
  const metricGroups = useMemo(() => {
    const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const q = norm(metricQuery.trim());
    const keys = q ? allMetricKeys.filter(k => norm(metricLabel(k)).includes(q) || norm(k).includes(q)) : allMetricKeys;
    return groupMetrics(keys);
  }, [allMetricKeys, metricQuery]);
  const shownMetricCount = metricGroups.reduce((n, g) => n + g.keys.length, 0);
  const metricSearchInput = (
    <div className="relative">
      <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-ink-4" aria-hidden />
      <input type="search" placeholder="Rechercher une métrique…" className="sv-input sv-input-sm pl-7"
        value={metricQuery} onChange={e => setMetricQuery(e.target.value)} aria-label="Rechercher une métrique" />
    </div>
  );

  const hasEvolution = evolutionData !== null && playerSeasons.length >= 2;
  // Lignes d'évolution comparables (valeur numérique dans les deux saisons) : une valeur absente n'est pas un 0
  const evolutionRows = hasEvolution
    ? evolutionData!.map(item => ({ ...item, comparable: evolutionComparable(playerSeasons[0], playerSeasons[1], item.metric) }))
    : [];
  const comparableRows = evolutionRows.filter(e => e.comparable);

  // Valeur, estimation et contrat (Transfermarkt) : seulement si le compte y a droit ; le serveur les remet déjà à
  // null sans ce droit, l'affichage ne protège rien. Taille, pied et date de naissance suivent `players.bio` (5F).
  const transfermarkt = can('market.values');
  const facts = heroFacts(player, bestRoles[0], can('players.bio'));
  const seasonText = getSeasonLabel(playerSeason);
  const competitionName = dataLoader.getCompetition(player.Competition)?.name ?? player.Competition ?? 'compétition inconnue';

  const actions = (
    <>
      <WatchButton player={player} />
      {!can('export.pdf') ? <PlanLockNote label="Export PDF" className="h-8 px-1" /> : (
        <button ref={exportRef} type="button" onClick={handleExportPDF} disabled={isExporting} className="sv-btn sv-btn-secondary" data-action="export">
          {isExporting
            ? <span className="w-3.5 h-3.5 border-2 border-ink-4 border-t-ink rounded-full animate-spin" aria-hidden />
            : <Download className="w-3.5 h-3.5" aria-hidden />}
          {isExporting ? 'Export en cours…' : 'Exporter en PDF'}
        </button>
      )}
      <a href="#fiche-rapport" onClick={e => { e.preventDefault(); goToSection('fiche-rapport'); }} className="sv-btn sv-btn-ghost" data-action="report">
        <FileText className="w-3.5 h-3.5" aria-hidden /> Rapport rédigé
      </a>
    </>
  );

  return (
    <div className="sv-profile p-4 sm:p-5 space-y-5 animate-fade-in">
      <button type="button" onClick={onBack} className="sv-btn sv-btn-ghost -ml-2">
        <ArrowLeft className="w-3.5 h-3.5" aria-hidden /> Retour
      </button>

      {/* ===== A. Identité ===== */}
      <PlayerHero player={player} facts={facts} actions={actions}
        inProgress={seasonInProgress ? { matches, help: sampleHelp } : null}
        alert={exportError ? <p role="alert" className="text-xs text-warn">{exportError}</p> : undefined} />

      <SectionNav />

      {/* ===== B. Vue d'ensemble ===== */}
      <ProfileSection id="fiche-apercu" title="Vue d'ensemble"
        description={`Saison ${seasonText} · ${competitionName} · ${minutes.toLocaleString('fr-FR')} minutes en ${matches} match${matches > 1 ? 's' : ''}`}>
        <div className="sv-panel overflow-hidden">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-line">
            <KeyFigure label="Matchs" value={player['Matches played'] ?? 'N/D'} muted={player['Matches played'] === undefined} sub={`${player.Starts ?? 0} titularisations`} />
            <KeyFigure label="Buts · xG" value={<>{formatTotal(metricValue(player, 'Goals'), 0)} <span className="text-ink-3 font-normal text-sm">· {formatTotal(metricValue(player, 'xG'), 1)}</span></>}
              help="Buts et expected goals cumulés sur la saison sélectionnée"
              sub={typeof player['Goals per 90'] === 'number' ? `${fixed(player['Goals per 90'] as number, 2)} but par 90` : undefined} />
            <KeyFigure label={<MobileLabel short="PD · xA" full="Passes déc. · xA" />} value={<>{formatTotal(metricValue(player, 'Assists'), 0)} <span className="text-ink-3 font-normal text-sm">· {formatTotal(metricValue(player, 'xA'), 1)}</span></>}
              help="Passes décisives et expected assists cumulées sur la saison sélectionnée"
              sub={typeof player['xA per 90'] === 'number' ? `${fixed(player['xA per 90'] as number, 2)} xA par 90` : undefined} />
            <KeyFigure label="Note" value={typeof player.Rating === 'number' ? fixed(player.Rating, 2) : 'N/D'} muted={typeof player.Rating !== 'number'}
              help={`${RATING_HELP}\n\nPxx : ${PIPELINE_PERCENTILE_HELP}`}
              sub={typeof player['Rating pct'] === 'number' ? <PercentileValue value={player['Rating pct'] as number} className="text-xs" /> : undefined} />
          </div>
        </div>

        {/* Valeur et contrat : un écart modèle / marché est une piste, pas une alerte */}
        {transfermarkt ? (
          <div className="sv-panel overflow-hidden" data-profile="market">
            <h3 className="px-4 pt-3 pb-2 text-xs font-semibold uppercase tracking-[0.06em] text-ink">Valeur et contrat</h3>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-px bg-line border-t border-line">
              <KeyFigure label="Valeur marché" value={market !== undefined ? formatEuro(market) : 'N/D'} muted={market === undefined}
                sub={market !== undefined ? 'Transfermarkt, valeur actuelle' : isCurrentSeason ? 'Hors Transfermarkt' : 'Saison en cours seulement'} />
              <KeyFigure label="Valeur estimée" value={estimate !== undefined ? formatEuro(estimate) : 'N/D'} muted={estimate === undefined}
                sub={market && estimate ? `${Math.round((estimate / market) * 100)} % de la valeur de marché` : estimate !== undefined ? 'Estimation statistique' : isCurrentSeason ? 'Sans valeur de marché' : 'Saison en cours seulement'}
                help={`Valeur estimée par le modèle statistique du pipeline : régression ridge sur le log de la valeur Transfermarkt (âge, minutes, rôle, compétition, note, percentiles du rôle, RAPM), chaque joueur étant prédit par un modèle entraîné sans lui. C'est une estimation statistique, ni un prix ni la valeur « réelle » du joueur.${valuation ? ` R² hors échantillon ${fixed(valuation.r2_cv, 2)}, erreur typique ×${fixed(valuation.median_error_factor, 2)}.` : ''} Un écart avec la valeur de marché est un élément à examiner, pas un verdict.`} />
              <KeyFigure className="col-span-2 sm:col-span-1" label="Contrat" value={contract ? contract.slice(0, 7).split('-').reverse().join('/') : 'N/D'} muted={!contract}
                tone={contractMonths !== undefined && contractMonths <= 12 ? 'warn' : 'default'}
                sub={contractMonths !== undefined ? (contractMonths <= 0 ? 'Échu' : `${contractMonths} mois restants`) : 'Inconnu'} />
            </div>
          </div>
        ) : (
          <p className="flex items-start gap-2 text-xs text-ink-3 leading-relaxed" data-profile="market-locked">
            <Lock className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden />
            {lockedMessage('Valeur marché, valeur estimée et contrat', currentEntitlements(), 'market.values')}
          </p>
        )}
      </ProfileSection>

      {/* ===== C. Analyse statistique ===== */}
      <ProfileSection id="fiche-analyse" title="Analyse statistique"
        description="Rang percentile dans le groupe de comparaison choisi, modèles d'impact du pipeline, tirs et zones d'action de la saison.">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <Panel
            className="xl:col-span-5 relative"
            icon={RadarIcon}
            title={<>Profil de performance <InfoTip text={`Percentile = (joueurs du groupe sous la valeur + moitié des égalités) / taille du groupe, calculé ici sur le groupe de comparaison choisi (valeur absente comptée 0). Ces percentiles diffèrent de ceux du pipeline affichés dans « Toutes les métriques ».\nSurvolez une métrique pour la retrouver dans les percentiles.`} /></>}
            subtitle={`Percentiles ${COMPARISON_LABELS[comparisonMode]} · ${cohortDescription} · saison ${seasonText}`}
            right={
              <button type="button" onClick={() => setShowMetricConfig(!showMetricConfig)} className="sv-icon-btn" data-tip="Choisir les métriques" data-tip-pos="left" aria-label="Choisir les métriques" aria-expanded={showMetricConfig}>
                <Settings2 className="w-3.5 h-3.5" aria-hidden />
              </button>
            }
          >
            {showMetricConfig && (
              <div className="absolute inset-0 z-30 bg-surface rounded-lg border border-line-strong p-4 flex flex-col animate-fade-in">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-ink">Choisir les métriques</h4>
                  <button type="button" onClick={() => setShowMetricConfig(false)} className="sv-icon-btn" aria-label="Fermer"><X className="w-4 h-4" aria-hidden /></button>
                </div>
                <div className="relative mb-2">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ink-4" aria-hidden />
                  <input type="text" placeholder="Rechercher une métrique" aria-label="Rechercher une métrique du radar" className="sv-input sv-input-sm pl-8" value={metricSearch} onChange={(e) => setMetricSearch(e.target.value)} />
                </div>
                <div className="flex-1 overflow-y-auto -mx-1 px-1 space-y-px">
                  {availableMetrics
                    .filter(k => k.toLowerCase().includes(metricSearch.toLowerCase()) || metricLabel(k).toLowerCase().includes(metricSearch.toLowerCase()))
                    .map(key => {
                      const on = activeMetrics.includes(key);
                      return (
                        <button key={key} type="button" onClick={() => toggleMetric(key)} aria-pressed={on}
                          className={`w-full text-left px-2 h-7 rounded text-xs flex items-center justify-between ${on ? 'bg-accent/10 text-accent' : 'text-ink-3 hover:bg-raised hover:text-ink'}`}>
                          <span className="truncate pr-2">{metricLabel(key)}</span>
                          {on && <Check className="w-3 h-3 shrink-0" aria-hidden />}
                        </button>
                      );
                    })}
                </div>
                <div className="mt-2 pt-2 border-t border-line text-xs text-ink-3 text-center">{activeMetrics.length} / 12 métriques choisies</div>
              </div>
            )}

            <div className="sv-seg w-full" role="group" aria-label="Groupe de comparaison">
              {(['position', 'position_league', 'league', 'all'] as ComparisonMode[]).map(mode => (
                <button key={mode} type="button" onClick={() => setComparisonMode(mode)} title={COMPARISON_LABELS[mode]}
                  className={`sv-seg-btn flex-1 px-1.5 sm:px-2.5 ${comparisonMode === mode ? 'sv-seg-on' : ''}`} aria-pressed={comparisonMode === mode}>
                  {COMPARISON_SHORT_LABELS[mode]}
                </button>
              ))}
            </div>

            {/* Un radar n'a de sens qu'à partir de trois axes */}
            {radarData.length < 3 ? (
              <EmptyState icon={Settings2} title="Pas assez de métriques pour un radar" className="!py-16">
                {radarData.length === 0 ? 'Aucune métrique disponible pour ce joueur.' : 'Les percentiles disponibles sont listés dans le panneau Percentiles ; ajoutez des métriques avec le bouton de réglage.'}
              </EmptyState>
            ) : (
            <div className="h-[300px] -mx-4 sm:-mx-2 mt-1" role="img" aria-label={`Radar des percentiles ${COMPARISON_LABELS[comparisonMode]} : ${chartData.map(d => `${d.subject} P${d.A}`).join(', ')}. Détail dans le tableau Percentiles.`}>
              <ResponsiveContainer width="100%" height="100%" onResize={w => setRadarWidth(Math.round(w))}>
                <RadarChart cx="50%" cy="50%" outerRadius={radarCompact ? '48%' : radarNarrow ? '52%' : '66%'} data={radarData} margin={{ top: 18, right: 30, bottom: 18, left: 30 }}
                  onMouseMove={(state: { activeTooltipIndex?: number | string | null }) => {
                    // Hors du disque (libellés) : pas d'axe actif, la mise en évidence vient du libellé survolé
                    const i = state?.activeTooltipIndex;
                    if (i !== undefined && i !== null) setFocusMetric(radarData[Number(i)]?.fullSubject ?? null);
                  }}
                  onMouseLeave={() => setFocusMetric(null)}>
                  <PolarGrid {...polarGridProps} />
                  <PolarAngleAxis dataKey="subject" tick={(tickProps: object) => {
                    const props = tickProps as React.ComponentProps<typeof PolarTick>;
                    return <PolarTick {...props} format={radarAxisLabel} {...(radarCompact ? { maxChars: 11, maxLines: radarData.length >= 9 ? 2 : 3 } : {})} active={!!focusMetric && radarData.find(d => d.fullSubject === focusMetric)?.subject === props.payload?.value} onHover={focusBySubject} />;
                  }} />
                  <PolarRadiusAxis angle={90} domain={[0, 100]} tickCount={5} tick={false} axisLine={false} />
                  <Radar name="Médiane du groupe" dataKey="median" stroke={CONTEXT} strokeDasharray="3 3" strokeWidth={1} fill="none" isAnimationActive={false} />
                  <Radar name={player.Player} dataKey="A" stroke={REFERENCE} strokeWidth={2} fill={REFERENCE} fillOpacity={0.14}
                    dot={(props: { cx?: number; cy?: number; index?: number }) => {
                      const on = props.index !== undefined && radarData[props.index]?.fullSubject === focusMetric;
                      return <circle key={`dot-${props.index}`} cx={props.cx} cy={props.cy} r={on ? 4.5 : 2.5} fill={REFERENCE} stroke={on ? INK.surface : 'none'} strokeWidth={on ? 2 : 0} />;
                    }}
                    activeDot={{ r: 4, fill: REFERENCE, stroke: INK.surface, strokeWidth: 2 }} isAnimationActive={false} />
                  <Tooltip
                    cursor={false}
                    content={({ payload }) => {
                      const d = payload?.[0]?.payload as (typeof chartData)[number] | undefined;
                      if (!d) return null;
                      return (
                        <div className="sv-tooltip">
                          <div className="text-ink-3 mb-0.5">{d.subject}</div>
                          <div className="flex items-center gap-2"><PercentileValue value={d.A} /><span className="text-ink-2">valeur {formatRaw(d.rawValue)}</span></div>
                          <div className="text-xs text-ink-3">rang {d.rank} sur {d.cohortSize}</div>
                        </div>
                      );
                    }}
                  />
                </RadarChart>
              </ResponsiveContainer>
            </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
              <div className="flex gap-3">
                <LegendItem color={REFERENCE} shape="line">{player.Player.split(' ').pop()}</LegendItem>
                <LegendItem color={CONTEXT} shape="line">Médiane du groupe</LegendItem>
              </div>
              <span className="text-xs text-ink-3" title="Moyenne des percentiles des métriques du radar">
                Moyenne <PercentileValue value={averagePercentile} className="text-xs" />
              </span>
            </div>
          </Panel>

          <Panel className="xl:col-span-7" title="Percentiles" icon={ChartBarBig} subtitle="Valeur brute et rang percentile dans le groupe de comparaison"
            right={<span className="text-xs text-ink-3 num">{cohort.length.toLocaleString('fr-FR')} joueurs</span>}>
            <div className="space-y-0.5 -mx-1.5">
              {chartData.map(d => (
                <PercentileRow key={d.fullSubject} label={d.subject} value={formatRaw(d.rawValue)} percentile={d.A}
                  className="px-1.5 outline-none" active={focusMetric === d.fullSubject} {...focusEvents(d.fullSubject)}
                  title={(() => {
                    const rel = playerMetricReliability(reliabilityModel, d.fullSubject, playerMinutes, player.Position, typeof d.rawValue === 'number' ? d.rawValue : undefined);
                    return `${metricLabel(d.fullSubject)} : ${formatRaw(d.rawValue)}, rang ${d.rank} sur ${d.cohortSize}${rel ? `\n${reliabilityText(rel)}` : ''}`;
                  })()} />
              ))}
            </div>
            <PercentileLegend className="mt-3 pt-3 border-t border-line" />
            <ReliabilitySummary className="mt-3 pt-3 border-t border-line" model={reliabilityModel} minutes={playerMinutes} role={player.Position}
              metrics={chartData.map(d => ({ key: d.fullSubject, label: d.subject, value: typeof d.rawValue === 'number' ? d.rawValue : undefined }))} />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 mt-3 pt-3 border-t border-line">
              {[{ title: 'Forces', icon: <TrendingUp className="w-3 h-3 text-pos" aria-hidden />, items: strengths, none: 'Aucune métrique au 70e percentile ou plus.' },
                { title: 'Faiblesses', icon: <TrendingDown className="w-3 h-3 text-neg" aria-hidden />, items: weaknesses, none: 'Aucune métrique au 30e percentile ou moins.' }].map(block => (
                <div key={block.title}>
                  <h3 className="flex items-center gap-1.5 mb-1.5 text-xs font-semibold uppercase tracking-[0.06em] text-ink-3">
                    {block.icon} {block.title}
                    {block.title === 'Forces' && (
                      <InfoTip text={`Tirées des percentiles ci-dessus (métriques du radar, groupe de comparaison actuel : ${cohortDescription}).\nForce : percentile ≥ 70. Faiblesse : percentile ≤ 30. Quatre au plus chacune, de la plus marquée à la moins marquée.\nElles changent avec le groupe de comparaison et les métriques choisies.`} />
                    )}
                  </h3>
                  {block.items.length > 0 ? block.items.map(m => (
                    <div key={m.fullSubject} className={`flex items-center justify-between gap-2 h-6 -mx-1.5 px-1.5 rounded-sm text-xs outline-none ${focusMetric === m.fullSubject ? 'bg-raised' : ''}`} {...focusEvents(m.fullSubject)}>
                      <span className={`truncate ${focusMetric === m.fullSubject ? 'text-ink font-medium' : 'text-ink-2'}`}>{m.subject}</span>
                      <PercentileValue value={m.A} className="text-xs shrink-0" />
                    </div>
                  )) : <p className="text-xs text-ink-3">{block.none}</p>}
                </div>
              ))}
            </div>
          </Panel>
        </div>

        <ImpactPanel player={player} valuation={transfermarkt} />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Panel className="h-full" title="Carte des tirs de la saison" icon={Crosshair}>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
              <Stat label="Tirs" value={shotsReady ? shotStats.total : '–'} />
              <Stat label="Buts" value={shotsReady ? shotStats.goals : '–'} />
              <Stat label="xG" value={shotsReady ? fixed(shotStats.xG, 2) : '–'} />
              <Stat label="Buts − xG" value={shotsReady ? <Delta value={shotStats.goals - shotStats.xG} digits={2} /> : '–'} />
            </div>
            <ShotPitch shots={playerShots} loading={shotsRequest.status === 'loading'}
              error={shotsRequest.status === 'error' ? shotsRequest.error : null} onRetry={shotsRequest.retry}
              emptyText={player.Competition ? 'Aucune donnée disponible : aucun tir de ce joueur dans les données de la compétition.' : 'Aucune donnée disponible : compétition inconnue.'} />
            <div className="mt-2"><ShotLegend /></div>
          </Panel>

          <PlayerHeatmap player={player} />
        </div>
      </ProfileSection>

      {/* ===== D. Profil tactique ===== */}
      <ProfileSection id="fiche-tactique" title="Profil tactique"
        description="Rôles du poste classés par leur indice ; la tessellation montre de quoi l'indice du rôle est fait.">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          <Panel className="xl:col-span-4" title={<>Meilleurs rôles <InfoTip text={roleIndexHelp(ROLE_CORE_WEIGHT, MIDFIELD_PROFILE_BONUS)} /></>} icon={Award}
            subtitle="Indice du rôle (0-100) parmi les rôles du poste : composite pondéré des percentiles, même calcul que le Chasseur de pépites.">
            <ol className="space-y-2">
              {bestRoles.map((role, idx) => (
                <li key={role.name}>
                  <div className="flex items-center justify-between gap-2 text-sm mb-1">
                    <span className="flex items-center gap-2 min-w-0">
                      <span className="w-3 text-ink-3 num text-xs" aria-hidden>{idx + 1}</span>
                      <span className={`truncate ${idx === 0 ? 'text-ink font-medium' : 'text-ink-2'}`}>{role.name}</span>
                    </span>
                    <span className="num font-semibold text-ink"><span className="sr-only">indice </span>{role.index}</span>
                  </div>
                  <IndexBar value={role.index} className="ml-5" />
                </li>
              ))}
            </ol>
            {bestRoles.length === 0 && <p className="text-xs text-ink-3">Aucun rôle évaluable pour ce poste.</p>}
          </Panel>

          <Panel className="xl:col-span-8" title="Tessellation du profil" icon={LayoutGrid}
            subtitle="Une tuile par métrique de l'indice : largeur selon son poids dans le rôle, couleur selon le palier du percentile.">
            <ProfileTessellation player={player} roles={bestRoles} seasonLabel={seasonText} />
          </Panel>
        </div>
      </ProfileSection>

      {/* ===== E. Développement et historique ===== */}
      <ProfileSection id="fiche-historique" title="Développement et historique"
        description={seasonInProgress
          ? `Saison ${seasonText} en cours : la comparaison porte sur un échantillon partiel.`
          : 'Comparaison avec la saison précédente du même joueur et projection statistique à un an.'}>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Panel title="Évolution sur un an" icon={TrendingUp}
            subtitle={hasEvolution
              ? `${getSeasonLabel(extractSeason(playerSeasons[1].League))} → ${getSeasonLabel(extractSeason(playerSeasons[0].League))}${seasonInProgress ? ' (en cours)' : ''}, métriques du radar`
              : undefined}
            right={hasEvolution
              ? <span className="text-xs text-ink-3">En progrès <span className="text-ink font-semibold num">{comparableRows.filter(e => e.trend === 'up').length}/{comparableRows.length}</span></span>
              : undefined}>
            {hasEvolution ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <caption className="sr-only">Métriques du radar, saison précédente et saison affichée, avec l'écart</caption>
                  <thead>
                    <tr className="text-left text-ink-3">
                      <th scope="col" className="font-semibold pb-1.5">Métrique</th>
                      <th scope="col" className="font-semibold pb-1.5 text-right">{getSeasonShortLabel(extractSeason(playerSeasons[1].League))}</th>
                      <th scope="col" className="font-semibold pb-1.5 text-right">{getSeasonShortLabel(extractSeason(playerSeasons[0].League))}</th>
                      <th scope="col" className="font-semibold pb-1.5 text-right">Écart</th>
                    </tr>
                  </thead>
                  <tbody>
                    {evolutionRows.map(item => (
                      <tr key={item.metric} className="border-t border-line/70 h-7">
                        <th scope="row" className="font-normal text-left text-ink-2 truncate max-w-[10rem]" title={item.metric}>{item.shortMetric}</th>
                        <td className="text-right text-ink-3 num">{typeof playerSeasons[1][item.metric] === 'number' ? formatRaw(Number(item.previous.toFixed(2))) : 'N/D'}</td>
                        <td className="text-right text-ink num font-medium">{typeof playerSeasons[0][item.metric] === 'number' ? formatRaw(Number(item.current.toFixed(2))) : 'N/D'}</td>
                        <td className="text-right w-20">
                          {item.comparable ? (
                            <span className="inline-flex items-center gap-1 justify-end">
                              {item.trend === 'up' ? <TrendingUp className="w-3 h-3 text-pos" aria-label="hausse" /> : item.trend === 'down' ? <TrendingDown className="w-3 h-3 text-neg" aria-label="baisse" /> : <Minus className="w-3 h-3 text-ink-4" aria-label="stable" />}
                              {/* Écart relatif peu parlant depuis une valeur nulle ou minuscule : écart absolu */}
                              {Math.abs(item.previous) < 0.05 || Math.abs(item.percentChange) > 300
                                ? <Delta value={item.diff} digits={2} className="whitespace-nowrap" />
                                : <Delta value={item.percentChange} suffix=" %" className="whitespace-nowrap" />}
                            </span>
                          ) : <span className="text-ink-3" title="Valeur absente dans l'une des deux saisons : pas d'écart calculable">–</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {comparableRows.length < evolutionRows.length && (
                  <p className="mt-2 text-xs text-ink-3">N/D : valeur absente de l'une des deux saisons, sans écart ni tendance.</p>
                )}
              </div>
            ) : previousRequest.status === 'loading' ? (
              <div role="status" aria-label="Chargement de la saison précédente" className="space-y-1.5">
                <SkeletonBlock className="h-4 w-2/3" />
                {Array.from({ length: Math.min(8, Math.max(activeMetrics.length, 4)) }, (_, i) => <SkeletonBlock key={i} className="h-5" />)}
              </div>
            ) : previousRequest.status === 'error' ? (
              <LoadError message="La saison précédente n'a pas pu être chargée." onRetry={previousRequest.retry} />
            ) : (
              <p className="text-xs text-ink-3 leading-relaxed">
                Aucune donnée disponible : {previousSeasonId
                  ? `${player.Player} n'apparaît pas dans la saison ${getSeasonLabel(previousSeasonId)} (seuls les joueurs ayant joué au moins 40 % des minutes de leur équipe y figurent).`
                  : 'pas de saison précédente dans les données.'}
              </p>
            )}
          </Panel>

          <DevelopmentPanel player={player} metrics={developmentMetrics} />
        </div>
      </ProfileSection>

      {/* ===== F. Rapport (action existante : synthèse rédigée par le serveur) ===== */}
      <ProfileSection id="fiche-rapport" title="Rapport"
        description="Synthèse textuelle générée par IA à partir des statistiques de cette fiche. À relire : elle ne remplace pas l'analyse.">
        <Panel className="flex flex-col" bodyClassName="flex-1 min-h-0 flex flex-col" title="Rapport rédigé" icon={FileText}
          right={(
            <button ref={generateRef} type="button" onClick={handleGenerateReport} disabled={loadingReport} className="sv-btn sv-btn-secondary sv-btn-sm" data-action="generate">
              {loadingReport ? <span className="w-3 h-3 border-2 border-ink-4 border-t-ink rounded-full animate-spin" aria-hidden /> : <Sparkles className="w-3.5 h-3.5" aria-hidden />}
              {loadingReport ? 'Rédaction…' : report ? 'Nouvelle version' : 'Générer'}
            </button>
          )}>
          {report ? (
            <div className="flex-1 min-h-0 max-h-[560px] overflow-y-auto pr-1 text-sm max-w-[80ch]">
              <ReactMarkdown
                components={{
                  h1: ({node, ...props}) => <h3 className="text-base font-semibold text-ink mb-3" {...props} />,
                  h2: ({node, ...props}) => <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-ink mt-5 mb-2" {...props} />,
                  h3: ({node, ...props}) => <div className="mt-4 mb-2 pb-1 border-b border-line text-xs font-semibold uppercase tracking-[0.06em] text-ink-3" {...props} />,
                  strong: ({node, ...props}) => <strong className="text-ink font-semibold" {...props} />,
                  ul: ({node, ...props}) => <ul className="space-y-1.5 my-2 pl-4 list-disc marker:text-ink-4" {...props} />,
                  li: ({node, ...props}) => <li className="text-ink-2 leading-relaxed" {...props} />,
                  p: ({node, ...props}) => <p className="leading-relaxed text-ink-2 mb-3" {...props} />
                }}
              >
                {report}
              </ReactMarkdown>
              {reportError && <p role="alert" className="mt-3 text-xs text-warn">{reportError}</p>}
              <div className="mt-4 pt-3 border-t border-line flex flex-wrap items-center justify-between gap-2 text-xs text-ink-3">
                <span>
                  Généré par {summary?.model ?? 'IA'} · {new Date(summary?.generatedAt ?? Date.now()).toLocaleDateString('fr-FR')} · prompt {summary?.promptVersion ?? 'inconnu'}
                  · enregistré dans le dossier de scouting
                </span>
                {summaries.length > 1 && (
                  <label className="flex items-center gap-1.5">
                    Version
                    <select value={summary?.id ?? ''} onChange={e => setSummaryId(e.target.value)} className="sv-select sv-select-sm" aria-label="Version de la synthèse">
                      {summaries.map((v, i) => <option key={v.id} value={v.id}>v{i + 1} · {new Date(v.generatedAt).toLocaleDateString('fr-FR')} · {v.model}</option>)}
                    </select>
                  </label>
                )}
              </div>
            </div>
          ) : loadingReport ? (
            <div role="status" aria-label="Rédaction du rapport" className="space-y-1.5">
              {[100, 92, 96, 70].map(w => <SkeletonBlock key={w} className="h-3.5" />)}
            </div>
          ) : reportError ? (
            <LoadError message={reportError} onRetry={handleGenerateReport} />
          ) : (
            <div className="flex-1 flex items-center justify-center rounded-md border border-dashed border-line px-4 py-6">
              <p className="text-xs text-ink-3 text-center max-w-md leading-relaxed">
                Aucun rapport généré. Contenu : rôle tactique, forces et faiblesses, projection, à partir des percentiles, du RAPM et des courbes d'âge.
              </p>
            </div>
          )}
        </Panel>
      </ProfileSection>

      {/* ===== Toutes les métriques, par catégorie ===== */}
      <ProfileSection id="fiche-metriques" title="Toutes les métriques"
        description={<>Valeurs de la saison, regroupées par famille ; percentile du rôle quand le pipeline le fournit. <InfoTip text={`Valeurs de la saison. Pxx : ${PIPELINE_PERCENTILE_HELP}\nTotaux de saison et indicateurs de modèle sans percentile quand le pipeline n'en fournit pas.`} /></>}
        aside={
          <div className="flex items-center gap-2 w-full sm:w-auto">
            <span className="text-xs text-ink-3 num shrink-0">{shownMetricCount}/{allMetricKeys.length}</span>
            <div className="flex-1 sm:w-56">{metricSearchInput}</div>
          </div>
        }>
        <div className="sv-panel p-4">
          {metricGroups.length > 0 ? (
            <div className="columns-1 md:columns-2 xl:columns-3 2xl:columns-4 gap-x-6">
              {metricGroups.map(({ category, keys }) => (
                <div key={category.id} className="break-inside-avoid mb-4">
                  <h3 className="flex items-center justify-between pb-1 border-b border-line-strong text-xs font-semibold uppercase tracking-[0.06em] text-ink-3">
                    <span>{category.label}</span>
                    <span className="num font-normal">{keys.length}</span>
                  </h3>
                  {keys.map(key => {
                    const value = player[key];
                    const pct = player[`${key} pct`];
                    return (
                      <div key={key} className="flex items-center gap-2 h-7 border-b border-line/60 text-xs min-w-0">
                        <span className="flex-1 text-ink-2 truncate" title={metricLabel(key)}>{metricLabel(key)}</span>
                        <span className="text-ink num font-medium">{typeof value === 'number' ? value.toLocaleString('fr-FR', { maximumFractionDigits: 2 }) : value}</span>
                        <span className="w-11 text-right">{typeof pct === 'number' ? <PercentileValue value={pct} className="text-xs" /> : null}</span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-ink-3 py-2">Aucune métrique ne correspond à « {metricQuery} ».</p>
          )}
        </div>
      </ProfileSection>
    </div>
  );
};

export default PlayerCard;
