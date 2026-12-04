/**
 * Tessera - Liste de suivi
 *
 * Joueurs enregistrés depuis la Base joueurs, le Chasseur de pépites, une fiche ou une analyse, dans le stockage
 * du navigateur propre au compte (`services/storageService.ts`, clé et format inchangés). La page lit la liste,
 * dans l'ordre d'ajout, et ne calcule rien : les chiffres sont ceux de la ligne enregistrée le jour de l'ajout.
 * Tableau quand la zone de contenu fait au moins 1 180 px (toutes les colonnes tiennent sans défilement horizontal),
 * cartes en dessous (`components/watchlist/WatchlistRows.tsx`).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Filter, Search, Star, Trash2, X } from 'lucide-react';
import { PlayerData, getPlayerSeasonId } from '../types';
import { WATCHLIST_EVENT, WatchlistPlayer, clearWatchlist, getWatchlist, removeFromWatchlist, updateWatchlistNotes } from '../services/storageService';
import { byUpdatedDesc, loadReports, subscribeReports } from '../services/scoutReportStore';
import type { ReportStatus } from '../types/scoutReport';
import { can, currentEntitlements, lockedMessage } from '../services/entitlements';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useElementWidth } from './Pitch';
import { exportToCSV } from '../utils/exportUtils';
import { filterWatchlist, followedLabel, watchlistTags } from '../utils/watchlist';
import { EmptyState, PageHeader } from './ui';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { PlanLockNote } from './ui/PlanLock';
import { Note } from './recruitment/shared';
import { WatchlistCards, WatchlistTable } from './watchlist/WatchlistRows';

interface WatchlistProps {
  onSelectPlayer: (player: PlayerData) => void;
  /** Ouvre le dossier de scouting de la ligne (ou le crée) dans les Rapports */
  onOpenReport?: (player: PlayerData) => void;
  /** Ouvre la Base joueurs depuis la liste vide */
  onBrowsePlayers?: () => void;
}

/** Largeur de contenu à partir de laquelle le tableau tient sans défilement horizontal (mesurée : 1 130 px de colonnes) */
export const TABLE_MIN_WIDTH = 1180;
// Avant la première mesure : navigation dépliée (240 px) à côté du contenu
const WIDE_GUESS = '(min-width: 1420px)';
type Pending = { kind: 'remove'; player: PlayerData } | { kind: 'clear' };
interface Status { tone: 'info' | 'warn'; text: string }

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('fr-FR')} ${n > 1 ? many : one}`;

const Watchlist: React.FC<WatchlistProps> = ({ onSelectPlayer, onOpenReport, onBrowsePlayers }) => {
  const [watchlist, setWatchlist] = useState<WatchlistPlayer[]>(getWatchlist);
  const [reports, setReports] = useState(() => loadReports().records);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterTag, setFilterTag] = useState('');
  const [pending, setPending] = useState<Pending | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const [contentRef, contentWidth] = useElementWidth<HTMLDivElement>();
  const guess = useMediaQuery(WIDE_GUESS);
  const wide = contentWidth > 0 ? contentWidth >= TABLE_MIN_WIDTH : guess;
  const showMarket = can('market.values');

  // Écritures faites ailleurs dans l'onglet (étoile d'une fiche ouverte depuis la liste, dossier créé ou supprimé)
  useEffect(() => {
    const sync = () => setWatchlist(getWatchlist());
    window.addEventListener(WATCHLIST_EVENT, sync);
    return () => window.removeEventListener(WATCHLIST_EVENT, sync);
  }, []);
  useEffect(() => subscribeReports(() => setReports(loadReports().records)), []);

  // Dossier de scouting d'une ligne joueur-saison : le plus récemment modifié
  const statusById = useMemo(() => {
    const map = new Map<string, ReportStatus>();
    for (const r of [...reports].sort(byUpdatedDesc)) if (!map.has(r.player.playerSeasonId)) map.set(r.player.playerSeasonId, r.status);
    return map;
  }, [reports]);

  const allTags = useMemo(() => watchlistTags(watchlist), [watchlist]);
  const shown = useMemo(() => filterWatchlist(watchlist, searchTerm, filterTag), [watchlist, searchTerm, filterTag]);
  const filtering = searchTerm.trim() !== '' || filterTag !== '';

  // Focus après une suppression confirmée : la ligne suivante (ou précédente), sinon la recherche ou l'action de la liste vide
  const rootRef = useRef<HTMLDivElement>(null);
  const focusAfter = useRef<{ confirmed: boolean; id: string | null }>({ confirmed: false, id: null });
  const restoreFocus = () => {
    const { confirmed, id } = focusAfter.current;
    const root = rootRef.current;
    if (!confirmed || !root) return null;   // annulation : Radix rend le focus au bouton qui a ouvert la boîte
    const row = id ? [...root.querySelectorAll<HTMLElement>('[data-watch-open]')].find(el => el.dataset.watchOpen === id) : undefined;
    return row ?? root.querySelector<HTMLElement>('[data-watch-fallback]');
  };

  const ask = useCallback((next: Pending) => { focusAfter.current = { confirmed: false, id: null }; setPending(next); }, []);
  const askRemove = useCallback((player: PlayerData) => ask({ kind: 'remove', player }), [ask]);

  const confirm = () => {
    if (!pending) return;
    if (pending.kind === 'remove') {
      const id = getPlayerSeasonId(pending.player);
      const index = shown.findIndex(w => getPlayerSeasonId(w.player) === id);
      const neighbour = shown[index + 1] ?? shown[index - 1];
      focusAfter.current = { confirmed: true, id: neighbour ? getPlayerSeasonId(neighbour.player) : null };
      const removed = removeFromWatchlist(pending.player);
      setStatus(removed
        ? { tone: 'info', text: `${pending.player.Player} retiré de la liste de suivi.` }
        : { tone: 'warn', text: `${pending.player.Player} n'était plus dans la liste de suivi.` });
    } else {
      focusAfter.current = { confirmed: true, id: null };
      const count = watchlist.length;
      clearWatchlist();
      setSearchTerm(''); setFilterTag('');
      setStatus({ tone: 'info', text: `Liste de suivi vidée : ${plural(count, 'joueur retiré', 'joueurs retirés')}.` });
    }
    setWatchlist(getWatchlist());
  };

  const saveNotes = useCallback((player: PlayerData, notes: string) => {
    const saved = updateWatchlistNotes(player, notes);
    setWatchlist(getWatchlist());
    setStatus(saved
      ? { tone: 'info', text: notes ? `Note enregistrée pour ${player.Player}.` : `Note effacée pour ${player.Player}.` }
      : { tone: 'warn', text: `La note n'a pas pu être enregistrée : ${player.Player} n'est plus dans la liste de suivi.` });
  }, []);

  // Le fichier contient les lignes affichées, dans l'ordre d'ajout, avec toutes les colonnes de la ligne enregistrée
  const handleExport = () => {
    const result = exportToCSV(shown.map(w => w.player), 'watchlist', undefined, () => {});
    if ('fileName' in result) setStatus({ tone: 'info', text: `${plural(result.rows, 'joueur exporté', 'joueurs exportés')} en CSV${filtering ? ' (lignes affichées seulement)' : ''} : ${result.fileName}` });
    else setStatus({ tone: 'warn', text: result.reason === 'empty' ? 'Aucun joueur à exporter : aucun joueur ne correspond à la recherche.' : result.message });
  };

  // Fonctions stables : une frappe dans la recherche ne redessine que les lignes qui entrent ou sortent
  const rows = {
    items: shown, showMarket, reportStatus: (id: string) => statusById.get(id),
    onOpenPlayer: onSelectPlayer, onRemove: askRemove, onSaveNotes: saveNotes, onOpenReport,
  };
  const count = watchlist.length;

  return (
    <div ref={rootRef} className="sv-analysis flex flex-col h-full animate-fade-in">
      <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-line space-y-3">
        <PageHeader
          title="Liste de suivi"
          icon={Star}
          description={count === 0
            ? 'Les joueurs que vous suivez, enregistrés dans ce navigateur pour ce compte.'
            : `${followedLabel(count)}, enregistrés dans ce navigateur pour ce compte. Les chiffres sont ceux de la ligne joueur-saison le jour de l'ajout.`}
          actions={
            <>
              {!can('export.csv') ? <PlanLockNote label="Export CSV" className="self-center" /> : (
                <button type="button" onClick={handleExport} disabled={count === 0} className="sv-btn sv-btn-secondary"
                  title={count === 0 ? 'Aucun joueur à exporter' : undefined}
                  aria-label={count === 0 ? 'Exporter en CSV' : `Exporter ${filtering ? plural(shown.length, 'joueur affiché', 'joueurs affichés') : plural(count, 'joueur suivi', 'joueurs suivis')} en CSV`}>
                  <Download className="w-3.5 h-3.5" aria-hidden /> Exporter en CSV
                </button>
              )}
              <button type="button" onClick={() => ask({ kind: 'clear' })} disabled={count === 0} className="sv-btn sv-btn-ghost hover:!text-neg">
                <Trash2 className="w-3.5 h-3.5" aria-hidden /> Tout vider
              </button>
            </>
          }
        />
        {count > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="relative w-full sm:w-80">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ink-4 pointer-events-none" aria-hidden />
              <input type="search" placeholder="Joueur ou club" className="sv-input pl-8" data-watch-fallback=""
                value={searchTerm} onChange={e => setSearchTerm(e.target.value)} aria-label="Rechercher un joueur ou un club dans la liste de suivi" />
            </div>
            {allTags.length > 0 && (
              <select className="sv-select" value={filterTag} onChange={e => setFilterTag(e.target.value)} aria-label="Filtrer par tag">
                <option value="">Tous les tags</option>
                {allTags.map(tag => <option key={tag} value={tag}>{tag}</option>)}
              </select>
            )}
            <p className="text-xs text-ink-3 num" aria-live="polite">
              {filtering ? `${plural(shown.length, 'joueur', 'joueurs')} sur ${count.toLocaleString('fr-FR')}` : plural(count, 'joueur', 'joueurs')} · ordre d'ajout
            </p>
          </div>
        )}
        {count > 0 && !showMarket && <Note>{lockedMessage('Valeur de marché et contrat', currentEntitlements(), 'market.values')}</Note>}
        <div role="status" aria-live="polite" data-watch-status="">
          {status && (
            <div className="flex items-start justify-between gap-2">
              <Note tone={status.tone}>{status.text}</Note>
              <button type="button" className="sv-icon-btn !w-6 !h-6 shrink-0" aria-label="Masquer le message" onClick={() => setStatus(null)}><X className="w-3.5 h-3.5" aria-hidden /></button>
            </div>
          )}
        </div>
      </div>

      <div ref={contentRef} className="flex-1 min-h-0 overflow-auto">
        {count === 0 ? (
          <EmptyState icon={Star} className="h-full" title="Aucun joueur suivi">
            <p>L'étoile d'un joueur, dans la Base joueurs, le Chasseur de pépites, une fiche ou l'effectif d'une équipe, l'ajoute à cette liste. Vous y retrouvez ensuite sa ligne, vos notes et son dossier de scouting.</p>
            {onBrowsePlayers && <p className="mt-3"><button type="button" className="sv-btn sv-btn-primary" data-watch-fallback="" onClick={onBrowsePlayers}>Ouvrir la Base joueurs</button></p>}
          </EmptyState>
        ) : shown.length === 0 ? (
          <EmptyState icon={Filter} title="Aucun joueur suivi ne correspond">
            <p>Aucun nom de joueur ou de club ne contient « {searchTerm.trim()} »{filterTag ? ` avec le tag ${filterTag}` : ''}.</p>
            <p className="mt-3"><button type="button" className="sv-btn sv-btn-secondary" onClick={() => { setSearchTerm(''); setFilterTag(''); }}>Afficher toute la liste</button></p>
          </EmptyState>
        ) : wide ? <WatchlistTable {...rows} /> : <WatchlistCards {...rows} />}
      </div>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={open => { if (!open) setPending(null); }}
        title={pending?.kind === 'clear' ? 'Vider la liste de suivi ?' : `Retirer ${pending?.kind === 'remove' ? pending.player.Player : 'ce joueur'} de la liste de suivi ?`}
        description={pending?.kind === 'clear'
          ? `${count > 1 ? `Les ${plural(count, 'joueur suivi', 'joueurs suivis')} et leurs notes de scouting seront retirés` : 'Le joueur suivi et sa note de scouting seront retirés'} de ce navigateur. Cette action ne peut pas être annulée ; les dossiers de scouting ne sont pas touchés.`
          : 'Sa note de scouting sera effacée avec lui. Cette action ne peut pas être annulée ; son dossier de scouting, s\'il existe, n\'est pas touché.'}
        confirmLabel={pending?.kind === 'clear' ? 'Vider la liste' : 'Retirer'}
        onConfirm={confirm}
        restoreFocus={restoreFocus}
      />
    </div>
  );
};

export default Watchlist;
