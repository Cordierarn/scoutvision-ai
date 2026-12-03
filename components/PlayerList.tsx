/**
 * Tessera - Base joueurs
 *
 * Hiérarchie de la page : contexte (titre, saison, périmètre), recherche et filtres, filtres actifs, tableau, légende.
 * Le moteur (recherche, filtres, tri, colonnes) est dans utils/playerTable.ts, inchangé dans ses règles ; cette page
 * ne fait que présenter. Motifs repris de dépôts ouverts, réécrits sans leurs dépendances : voir
 * components/players/ et docs/design-system.md (« Player database »).
 */
import React, { useState, useMemo, useEffect, useRef, useLayoutEffect, useDeferredValue, useCallback } from 'react';
import { PlayerData, extractSeason, getPlayerSeasonId, getSeasonLabel } from '../types';
import { Search, ChevronDown, ChevronUp, ChevronsUpDown, SlidersHorizontal, Plus, X, Download, Users } from 'lucide-react';
import { exportToCSV } from '../utils/exportUtils';
import { can, currentEntitlements, scopeSummary } from '../services/entitlements';
import { PlanLockNote } from './ui/PlanLock';
import { getWatchlist, addToWatchlist, removeFromWatchlist } from '../services/storageService';
import { getMetricKeys } from '../utils/positionMetrics';
import { EMPTY_PROFILE, ProfileFilters, profileChips } from '../utils/profileFilters';
import { ProfileFiltersPanel, useProfileOptions } from './filters/ProfileFiltersPanel';
import { FilterData, PlayersFilters, consumeSharedFilters } from '../utils/savedFilters';
import { SavedFiltersMenu } from './filters/SavedFiltersMenu';
import { metricLabel, positionName } from '../utils/labels';
import { EmptyState } from './ui';
import { CONTEXT_COLUMNS, DEFAULT_COLUMNS, LOCKED_STATS, MAX_EXTRA_STATS, SortOrder, conditionRange, filterAndSortPlayers, loadExtraStats, nextSort, positionCounts, saveExtraStats, toggleColumn } from '../utils/playerTable';
import { ActiveFilter, ActiveFilters } from './players/ActiveFilters';
import { ColumnPicker } from './players/ColumnPicker';
import { FilterSheet } from './players/FilterSheet';
import { PERCENTILE_TIP, PlayerRow } from './players/PlayerRow';

interface PlayerListProps {
  data: PlayerData[];
  onSelectPlayer: (player: PlayerData) => void;
  selectedId?: string;               // dernier joueur consulté, mis en évidence au retour
}

type SortField = keyof PlayerData;

interface FilterCondition {
  id: string;
  key: string;
  min: number | string;
  max: number | string;
}

// Recherche, filtres, tri et défilement retrouvés au retour d'une fiche joueur
const memory = {
  searchTerm: '',
  sortField: 'Minutes played' as SortField,
  sortOrder: 'desc' as SortOrder,
  positionFilter: 'All',
  activeFilters: [] as FilterCondition[],
  profile: EMPTY_PROFILE as ProfileFilters,
  showAdvancedFilters: false,
  visibleCount: 100,
  scrollTop: 0,
  signature: '',
};

// Infobulles d'en-tête, d'après le pipeline (scripts/prepare_data.py, README) : xG et xA sont des totaux de saison
const HEADER_TIPS: Record<string, string> = {
  xG: 'Expected goals cumulés sur la saison sélectionnée',
  xA: 'Expected assists cumulées sur la saison sélectionnée',
};

// Libellé court d'en-tête (« Actions défensives réussies par 90 » -> « Actions défensives réussies /90 »)
const SHORT_LABELS: Record<string, string> = { Goals: 'Buts', Assists: 'PD', Rating: 'Note', 'Minutes played': 'Min' };
const shortLabel = (key: string) => SHORT_LABELS[key] ?? metricLabel(key).replace(/ par 90$/, ' /90').replace(/, %$/, ' %');

// Métriques numériques d'une saison, calculées une fois par jeu de données (et non à chaque
// retour sur la liste)
const METRIC_KEYS = new WeakMap<PlayerData[], string[]>();
const metricKeysOf = (data: PlayerData[]) => {
  let keys = METRIC_KEYS.get(data);
  if (!keys) { keys = getMetricKeys(data); METRIC_KEYS.set(data, keys); }
  return keys;
};

const newFilterId = () => Math.random().toString(36).substr(2, 9);
const conditionsToFilters = (c: PlayersFilters['conditions']): FilterCondition[] => c.map(x => ({ id: newFilterId(), key: x.key, min: x.min, max: x.max }));

const PAGE_SIZE = 100;

const PlayerList: React.FC<PlayerListProps> = ({ data, onSelectPlayer, selectedId }) => {
  // Réglages reçus par un lien de partage : appliqués une fois, avant la mémoire de la page
  const [shared] = useState(() => consumeSharedFilters('players'));
  const [searchTerm, setSearchTerm] = useState(shared?.searchTerm ?? memory.searchTerm);
  const [sortField, setSortField] = useState<SortField>((shared?.sortField as SortField | undefined) ?? memory.sortField);
  const [sortOrder, setSortOrder] = useState<SortOrder>(shared?.sortOrder ?? memory.sortOrder);
  const [positionFilter, setPositionFilter] = useState<string>(shared?.positionFilter ?? memory.positionFilter);

  // Filtres avancés
  const [profile, setProfile] = useState<ProfileFilters>(shared?.profile ?? memory.profile);
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(shared ? shared.conditions.length > 0 || profileChips(shared.profile, { competition: k => k, team: k => k }).length > 0 : memory.showAdvancedFilters);
  const [activeFilters, setActiveFilters] = useState<FilterCondition[]>(shared ? conditionsToFilters(shared.conditions) : memory.activeFilters);
  const currentFilters: FilterData = { page: 'players', data: { searchTerm, positionFilter, sortField: String(sortField), sortOrder, conditions: activeFilters.map(f => ({ key: f.key, min: f.min === '' ? '' : Number(f.min), max: f.max === '' ? '' : Number(f.max) })), profile } };
  const applySavedFilters = (d: PlayersFilters) => {
    setSearchTerm(d.searchTerm); setSortField(d.sortField as SortField); setSortOrder(d.sortOrder); setPositionFilter(d.positionFilter);
    setActiveFilters(conditionsToFilters(d.conditions)); setProfile(d.profile);
    if (d.conditions.length || profileChips(d.profile, { competition: k => k, team: k => k }).length) setShowAdvancedFilters(true);
  };

  // Colonnes statistiques choisies
  const [extraStats, setExtraStats] = useState<string[]>(() => loadExtraStats());

  // Liste de suivi
  const [watchlistIds, setWatchlistIds] = useState<Set<string>>(new Set());
  const filtersButtonRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    Object.assign(memory, { searchTerm, sortField, sortOrder, positionFilter, activeFilters, profile, showAdvancedFilters });
  }, [searchTerm, sortField, sortOrder, positionFilter, activeFilters, profile, showAdvancedFilters]);

  useEffect(() => {
    // Une seule lecture du localStorage, au lieu d'une par joueur
    setWatchlistIds(new Set(getWatchlist().map(w => getPlayerSeasonId(w.player))));
  }, [data]);

  const toggleWatchlist = useCallback((player: PlayerData) => {
    const playerId = getPlayerSeasonId(player);
    setWatchlistIds(prev => {
      const next = new Set(prev);
      if (next.has(playerId)) { removeFromWatchlist(player); next.delete(playerId); }
      else { addToWatchlist(player); next.add(playerId); }
      return next;
    });
  }, []);

  const positions = useMemo(() => {
    const posSet = new Set(data.map(p => p.Position).filter(Boolean));
    return ['All', ...Array.from(posSet)];
  }, [data]);
  const perPosition = useMemo(() => positionCounts(data), [data]);

  // Saisons chargées : badge de saison seulement quand il y en a plusieurs
  const seasons = useMemo(() => Array.from(new Set(data.map(p => extractSeason(p.League)))), [data]);
  const multiSeason = seasons.length > 1;

  const numericKeys = useMemo(() => {
    if (data.length === 0) return [];
    return metricKeysOf(data);
  }, [data]);

  // Colonnes choisies encore valides : une colonne mémorisée absente des données est ignorée
  const validExtras = useMemo(() => {
    const available = new Set([...CONTEXT_COLUMNS, ...numericKeys]);
    return extraStats.filter(k => available.has(k));
  }, [numericKeys, extraStats]);
  const showContract = validExtras.includes('Contract expires');
  const showMinutes = validExtras.includes('Minutes played');
  const lockedStats = useMemo(() => LOCKED_STATS.filter(k => numericKeys.includes(k)), [numericKeys]);
  const statColumns = useMemo(() => [
    ...lockedStats,
    ...validExtras.filter(k => !CONTEXT_COLUMNS.includes(k)),
  ], [lockedStats, validExtras]);

  // Note : signification et plage observée dans les données chargées (l'échelle n'est pas documentée par la source)
  const ratingTip = useMemo(() => {
    let min = Infinity, max = -Infinity;
    for (const p of data) if (typeof p.Rating === 'number') { min = Math.min(min, p.Rating); max = Math.max(max, p.Rating); }
    const range = min <= max ? `\nÉchelle non précisée par la source ; valeurs observées : ${min.toFixed(2).replace('.', ',')} à ${max.toFixed(2).replace('.', ',')}.` : '';
    return `Note : moyenne des notes de match de la saison (PitchAPI), qui surpondère les actions offensives.${range}\n\nPxx : ${PERCENTILE_TIP}`;
  }, [data]);

  // Entiers (minutes, buts...) affichés sans décimale
  const integerColumns = useMemo(() => {
    const sample = data.slice(0, 400);
    return new Set(statColumns.filter(k => sample.every(p => p[k] === undefined || Number.isInteger(p[k]))));
  }, [data, statColumns]);

  const updateExtraStats = useCallback((keys: string[]) => { setExtraStats(keys); saveExtraStats(keys); }, []);
  const toggleExtraStat = useCallback((key: string) => updateExtraStats(toggleColumn(validExtras, key)), [updateExtraStats, validExtras]);
  const resetColumns = useCallback(() => updateExtraStats(DEFAULT_COLUMNS), [updateExtraStats]);
  const columnLabel = useCallback((k: string) => (k === 'Contract expires' ? 'Fin de contrat' : metricLabel(k)), []);
  const columnsAreDefault = validExtras.length === DEFAULT_COLUMNS.length && validExtras.every((k, i) => k === DEFAULT_COLUMNS[i]);

  const handleSort = (field: SortField) => {
    const next = nextSort({ field: String(sortField), order: sortOrder }, String(field));
    setSortField(next.field as SortField); setSortOrder(next.order);
  };

  const addFilter = () => {
    if (numericKeys.length === 0) return;
    setActiveFilters([...activeFilters, { id: newFilterId(), key: numericKeys[0], min: '', max: '' }]);
  };
  const updateFilter = (id: string, field: keyof FilterCondition, value: string) => {
    setActiveFilters(activeFilters.map(f => f.id === id ? { ...f, [field]: value } : f));
  };
  const removeFilter = (id: string) => setActiveFilters(activeFilters.filter(f => f.id !== id));

  // Rendu progressif : une saison compte plus de 6 000 joueurs
  const [visibleCount, setVisibleCount] = useState(memory.visibleCount);
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  // Recherche différée : le champ se met à jour à chaque frappe, le filtrage et le rendu du tableau
  // suivent en priorité basse (interruptibles) au lieu de bloquer la saisie
  const deferredSearch = useDeferredValue(searchTerm);

  const profileOptions = useProfileOptions(data);
  const chips = profileChips(profile, { competition: profileOptions.competitionName, team: profileOptions.teamName });

  const { list: filteredAndSortedData, missing: profileMissing } = useMemo(
    () => filterAndSortPlayers(data, { search: deferredSearch, position: positionFilter, conditions: activeFilters, profile, sortField: String(sortField), sortOrder }),
    [data, deferredSearch, positionFilter, sortField, sortOrder, activeFilters, profile],
  );

  // Revenir au début de la liste quand la recherche, les filtres, le tri ou la saison changent ;
  // au retour d'une fiche (mêmes critères), la position de lecture est conservée
  const signature = JSON.stringify([deferredSearch, positionFilter, sortField, sortOrder, activeFilters, profile, data.length]);
  useEffect(() => {
    if (memory.signature === signature) return;
    memory.signature = signature;
    memory.scrollTop = 0;
    setVisibleCount(PAGE_SIZE);
    scrollRef.current?.scrollTo({ top: 0 });
  }, [signature]);

  useEffect(() => { memory.visibleCount = visibleCount; }, [visibleCount]);

  useLayoutEffect(() => {
    if (scrollRef.current && memory.scrollTop) scrollRef.current.scrollTop = memory.scrollTop;
  }, []);

  // Afficher la page suivante quand le bas de la liste devient visible
  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting) setVisibleCount(count => count + PAGE_SIZE);
    }, { root: scrollRef.current, rootMargin: '400px' });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [visibleCount, filteredAndSortedData]);

  // Nombre de résultats annoncé aux lecteurs d'écran après une courte pause (pas à chaque frappe)
  const total = filteredAndSortedData.length;
  const [announcedCount, setAnnouncedCount] = useState(total);
  useEffect(() => {
    const timer = setTimeout(() => setAnnouncedCount(total), 600);
    return () => clearTimeout(timer);
  }, [total]);

  // Clavier : une seule ligne est atteinte par Tab ; flèches, Début, Fin et pages passent d'une ligne à l'autre
  const visibleRows = useMemo(() => filteredAndSortedData.slice(0, visibleCount), [filteredAndSortedData, visibleCount]);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const tabStopId = useMemo(() => {
    const ids = new Set(visibleRows.map(getPlayerSeasonId));
    if (focusedId && ids.has(focusedId)) return focusedId;
    if (selectedId && ids.has(selectedId)) return selectedId;
    return visibleRows.length ? getPlayerSeasonId(visibleRows[0]) : null;
  }, [visibleRows, focusedId, selectedId]);
  const onFocusRow = useCallback((player: PlayerData) => setFocusedId(getPlayerSeasonId(player)), []);
  const onBodyKeyDown = (e: React.KeyboardEvent<HTMLTableSectionElement>) => {
    const row = (e.target as HTMLElement).closest('tr');
    if (!row || e.target !== row || e.altKey || e.ctrlKey || e.metaKey) return;
    const rows = Array.from(e.currentTarget.rows);
    const index = rows.indexOf(row as HTMLTableRowElement);
    const target = e.key === 'ArrowDown' ? index + 1 : e.key === 'ArrowUp' ? index - 1 : e.key === 'PageDown' ? index + 10 : e.key === 'PageUp' ? index - 10
      : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null;
    if (target === null) return;
    e.preventDefault();
    rows[Math.max(0, Math.min(rows.length - 1, target))]?.focus();
  };

  // onSelectPlayer peut changer d'identité à chaque rendu du parent : référence stable pour les lignes mémorisées
  const openRef = useRef(onSelectPlayer);
  openRef.current = onSelectPlayer;
  const openPlayer = useCallback((player: PlayerData) => openRef.current(player), []);

  // En-tête de colonne triable : l'état est porté par aria-sort sur la cellule, l'icône de tri reste visible
  const SortHeader = ({ field, label, align = 'left', title, tip, className = '' }: { field: SortField; label: string; align?: 'left' | 'right'; title?: string; tip?: string; className?: string }) => {
    const active = sortField === field;
    const Icon = !active ? ChevronsUpDown : sortOrder === 'asc' ? ChevronUp : ChevronDown;
    const full = title ?? label;
    return (
      <th
        scope="col"
        aria-sort={active ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
        className={`${align === 'right' ? 'text-right' : ''} ${active ? '!text-ink' : ''} ${className}`}
        title={tip ? undefined : `${full} : trier`}
      >
        <button
          type="button"
          onClick={() => handleSort(field)}
          data-tip={tip}
          data-tip-pos={tip ? 'bottom' : undefined}
          data-tip-align={tip ? 'end' : undefined}
          data-tip-wide={tip && tip.length > 60 ? '' : undefined}
          className={`group/sort inline-flex items-center gap-1 max-w-[10rem] h-7 -my-1 uppercase tracking-[0.06em] hover:text-ink transition-colors ${align === 'right' ? 'flex-row-reverse' : ''}`}
        >
          <span className="truncate">{label}</span>
          <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-accent' : 'text-ink-4 group-hover/sort:text-ink-2'}`} aria-hidden />
        </button>
      </th>
    );
  };

  const seasonText = seasons.length === 1 ? getSeasonLabel(seasons[0]) : 'Toutes les saisons';
  const advancedCount = activeFilters.length + chips.length;
  const filterCount = advancedCount + (positionFilter !== 'All' ? 1 : 0) + (searchTerm ? 1 : 0);
  const resetFilters = () => { setSearchTerm(''); setActiveFilters([]); setPositionFilter('All'); setProfile(EMPTY_PROFILE); };
  const planScope = scopeSummary(currentEntitlements());

  const activeChips: ActiveFilter[] = [
    ...(searchTerm ? [{ id: 'search', label: <>Recherche : « {searchTerm} »</>, removeLabel: 'Effacer la recherche', onRemove: () => setSearchTerm('') }] : []),
    ...(positionFilter !== 'All' ? [{ id: 'position', label: positionName(positionFilter), removeLabel: `Retirer le filtre ${positionName(positionFilter)}`, onRemove: () => setPositionFilter('All') }] : []),
    ...activeFilters.map(f => ({ id: f.id, label: <>{shortLabel(f.key)} <span className="num">{conditionRange(f)}</span></>, removeLabel: `Retirer la condition ${metricLabel(f.key)}`, onRemove: () => removeFilter(f.id) })),
    ...chips.map(c => ({ id: `profil-${c.key}`, label: c.label, removeLabel: `Retirer le filtre ${c.label}`, onRemove: () => setProfile(c.next) })),
  ];

  const closeFilters = () => { setShowAdvancedFilters(false); filtersButtonRef.current?.focus(); };
  const advancedPanel = (
    <>
      {/* Profil : compétition, niveau, club, nationalité, pied fort, taille */}
      <div className="mb-3 pb-3 border-b border-line">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-3">Profil</span>
          {chips.length > 0 && <button type="button" onClick={() => setProfile(EMPTY_PROFILE)} className="sv-btn sv-btn-ghost sv-btn-sm">Effacer le profil</button>}
        </div>
        <ProfileFiltersPanel value={profile} onChange={setProfile} options={profileOptions} missing={profileMissing} />
      </div>
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-3">Conditions <span className="normal-case tracking-normal font-normal">(toutes requises)</span></span>
        <button type="button" onClick={addFilter} className="sv-btn sv-btn-ghost sv-btn-sm !text-accent-strong">
          <Plus className="w-3.5 h-3.5" aria-hidden /> Ajouter une condition
        </button>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
        {activeFilters.map(filter => (
          <div key={filter.id} className="flex items-center gap-1.5" role="group" aria-label={`Condition ${metricLabel(filter.key)}`}>
            <select value={filter.key} onChange={e => updateFilter(filter.id, 'key', e.target.value)} className="sv-select sv-select-sm flex-1 min-w-0" aria-label="Métrique">
              {numericKeys.map(k => <option key={k} value={k}>{metricLabel(k)}</option>)}
            </select>
            <input type="number" placeholder="Min" className="sv-input sv-input-sm !w-20" value={filter.min} onChange={e => updateFilter(filter.id, 'min', e.target.value)} aria-label="Minimum" />
            <span className="text-ink-3 text-xs" aria-hidden>–</span>
            <input type="number" placeholder="Max" className="sv-input sv-input-sm !w-20" value={filter.max} onChange={e => updateFilter(filter.id, 'max', e.target.value)} aria-label="Maximum" />
            <button type="button" onClick={() => removeFilter(filter.id)} className="sv-icon-btn hover:!text-neg" data-tip="Retirer la condition" data-tip-pos="left" aria-label="Retirer la condition">
              <X className="w-3.5 h-3.5" aria-hidden />
            </button>
          </div>
        ))}
        {activeFilters.length === 0 && (
          <p className="col-span-full text-xs text-ink-3 py-1">
            Aucune condition. « Ajouter une condition » filtre sur une statistique (par exemple xG supérieur à 0,5).
          </p>
        )}
      </div>
    </>
  );

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="px-4 sm:px-5 pt-3 pb-3 border-b border-line bg-surface/40 space-y-2.5">
        {/* A. Contexte de la page : titre, saison, périmètre des données */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
            <h1 className="flex items-center gap-2 font-serif text-xl leading-7 font-medium text-ink tracking-[-0.01em] whitespace-nowrap">
              <Users className="w-[18px] h-[18px] text-accent self-center" aria-hidden /> Base joueurs
            </h1>
            <p className="text-xs text-ink-3" data-db="scope">
              Saison <span className="text-ink-2">{seasonText}</span>
              {' · '}<span className="num text-ink-2">{data.length.toLocaleString('fr-FR')}</span> joueurs
              {profileOptions.competitions.length > 0 && <>{' · '}<span className="num text-ink-2">{profileOptions.competitions.length.toLocaleString('fr-FR')}</span> compétitions</>}
              {planScope && <>{' · '}périmètre de votre offre : {planScope}</>}
            </p>
          </div>
          <div className="sv-toolbar">
            <SavedFiltersMenu current={currentFilters} onApply={d => applySavedFilters(d as PlayersFilters)} />
            <ColumnPicker metricKeys={numericKeys} selected={validExtras} lockedCount={lockedStats.length} max={MAX_EXTRA_STATS} isDefault={columnsAreDefault}
              label={columnLabel} onToggle={toggleExtraStat} onReset={resetColumns} />
            {!can('export.csv') ? <PlanLockNote label="Export CSV" /> : (
              <button type="button" onClick={() => exportToCSV(filteredAndSortedData.slice(0, 500), 'players')} disabled={total === 0}
                className="sv-btn sv-btn-secondary" data-tip="500 premiers résultats, tri actuel" data-tip-pos="bottom" data-tip-align="end" aria-label="Exporter en CSV les 500 premiers résultats">
                <Download className="w-3.5 h-3.5" aria-hidden />
                <span className="hidden sm:inline">Exporter CSV</span>
              </button>
            )}
          </div>
        </div>

        {/* B. Recherche et filtres ; nombre de résultats */}
        <div className="sv-toolbar">
          <div className="relative w-full sm:w-80">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ink-3" aria-hidden />
            <input ref={searchRef} type="text" placeholder="Rechercher un joueur ou un club" className="sv-input pl-8 pr-8"
              value={searchTerm} onChange={e => setSearchTerm(e.target.value)} aria-label="Rechercher un joueur ou un club" autoComplete="off" />
            {searchTerm && (
              <button type="button" onClick={() => { setSearchTerm(''); searchRef.current?.focus(); }} className="absolute right-0.5 top-1/2 -translate-y-1/2 sv-icon-btn" aria-label="Effacer la recherche">
                <X className="w-3.5 h-3.5" aria-hidden />
              </button>
            )}
          </div>

          <select value={positionFilter} onChange={e => setPositionFilter(e.target.value)} aria-label="Poste"
            className={`sv-select flex-1 sm:flex-none min-w-[8rem] max-w-full ${positionFilter !== 'All' ? '!border-accent/60 !text-accent-strong' : ''}`}>
            {positions.map(p => <option key={p} value={p}>{p === 'All' ? 'Tous les postes' : `${positionName(p)} (${(perPosition.get(p) ?? 0).toLocaleString('fr-FR')})`}</option>)}
          </select>

          <button ref={filtersButtonRef} type="button" onClick={() => setShowAdvancedFilters(!showAdvancedFilters)} aria-expanded={showAdvancedFilters}
            className={`sv-btn sv-btn-secondary ${showAdvancedFilters || advancedCount > 0 ? '!border-accent/60 !text-accent-strong' : ''}`}>
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden />
            Filtres
            {advancedCount > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-sm bg-accent text-accent-ink text-xs font-bold flex items-center justify-center">
                <span aria-hidden>{advancedCount}</span><span className="sr-only">, {advancedCount} actifs</span>
              </span>
            )}
          </button>

          <p className="ml-auto text-sm text-ink-3 whitespace-nowrap" data-db="count">
            <span className="text-ink font-semibold num">{total.toLocaleString('fr-FR')}</span>
            {filterCount > 0 && <span> sur <span className="num">{data.length.toLocaleString('fr-FR')}</span></span>} joueurs
          </p>
          <span role="status" aria-live="polite" className="sr-only">
            {announcedCount.toLocaleString('fr-FR')} {announcedCount > 1 ? 'joueurs correspondent' : 'joueur correspond'} aux critères.
          </span>
        </div>

        {/* Filtres statistiques : panneau sous la barre, ou feuille en bas d'écran sous 640 px */}
        <FilterSheet open={showAdvancedFilters} onClose={closeFilters} resultCount={total}>{advancedPanel}</FilterSheet>

        {/* Filtres actifs : toujours visibles, panneau ouvert ou fermé */}
        <ActiveFilters filters={activeChips} onReset={resetFilters} />
      </div>

      {/* C. Tableau */}
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto" onScroll={e => { memory.scrollTop = e.currentTarget.scrollTop; }}>
        <table className="sv-table sv-table-db" aria-rowcount={total + 1} aria-describedby="base-joueurs-legende">
          <caption className="sr-only">Joueurs, saison {seasonText}. Les flèches haut et bas passent d'une ligne à l'autre, Entrée ouvre la fiche.</caption>
          <thead>
            <tr>
              <SortHeader field="Player" label="Joueur" className="!pl-4 sm:!pl-5 sticky left-0 !z-20 min-w-[11rem] sm:min-w-[13.5rem]" />
              <SortHeader field="Age" label="Âge" align="right" />
              <SortHeader field="Position" label="Poste" />
              <SortHeader field="Team" label="Club" title="Club et compétition" />
              <SortHeader field="Market value" label="Valeur" align="right" title="Valeur Transfermarkt" />
              {showContract && <SortHeader field="Contract expires" label="Contrat" align="right" title="Fin de contrat" />}
              {showMinutes && <SortHeader field="Minutes played" label="Min" align="right" title="Minutes jouées" />}
              {statColumns.map(k => (
                <SortHeader key={k} field={k} label={shortLabel(k)} align="right" title={metricLabel(k)} tip={k === 'Rating' ? ratingTip : HEADER_TIPS[k]} />
              ))}
              <th scope="col" className="w-[76px] !pr-4 sm:!pr-5"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody onKeyDown={onBodyKeyDown}>
            {visibleRows.map(player => {
              const id = getPlayerSeasonId(player);
              return (
                <PlayerRow key={id} player={player} watched={watchlistIds.has(id)} selected={id === selectedId} tabStop={id === tabStopId}
                  multiSeason={multiSeason} showContract={showContract} showMinutes={showMinutes} statColumns={statColumns} integerColumns={integerColumns}
                  sortField={String(sortField)} onOpen={openPlayer} onToggleWatch={toggleWatchlist} onFocusRow={onFocusRow} />
              );
            })}
          </tbody>
        </table>
        {total === 0 && (
          <EmptyState icon={Search} title="Aucun joueur ne correspond à ces critères.">
            {filterCount > 0 && (
              <>
                <p>Élargissez la recherche ou retirez un filtre.</p>
                <button type="button" onClick={() => { resetFilters(); searchRef.current?.focus(); }} className="sv-btn sv-btn-secondary sv-btn-sm mt-3">Tout effacer</button>
              </>
            )}
          </EmptyState>
        )}
        {visibleCount < total && <div ref={loadMoreRef} className="h-10" aria-hidden />}
      </div>

      {/* D. Légende : contexte statistique, donnée absente, lignes affichées (formulation courte sous 640 px) */}
      <div id="base-joueurs-legende" className="shrink-0 flex flex-wrap items-center gap-x-4 gap-y-0.5 px-4 sm:px-5 py-1.5 border-t border-line bg-surface/40 text-xs text-ink-3">
        {statColumns.includes('Rating') && (
          <span>
            <span className="font-semibold text-ink-2">Pxx</span> : percentile de la note<span className="hidden sm:inline"> parmi les joueurs du même rôle et du même niveau de compétition, même saison</span><span className="sm:hidden"> (rôle, niveau, saison)</span>
          </span>
        )}
        <span><span className="text-ink-2" aria-hidden>–</span><span className="sr-only">Tiret</span> : donnée absente<span className="hidden sm:inline"> (jamais comptée comme zéro)</span></span>
        {total > 0 && <span className="sm:ml-auto num whitespace-nowrap">{Math.min(visibleCount, total).toLocaleString('fr-FR')} sur {total.toLocaleString('fr-FR')} affichés<span className="hidden sm:inline">{visibleCount < total ? ', la suite au défilement' : ''}</span></span>}
      </div>
    </div>
  );
};

export default PlayerList;
