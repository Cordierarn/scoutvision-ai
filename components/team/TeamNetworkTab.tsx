/**
 * ScoutVision - Analyse d'équipe, onglet « Réseau de passes »
 * Réseau de passes agrégé sur la saison (tables pass_network de PitchAPI : onze de départ de
 * chaque match jusqu'au premier remplacement). Chaque joueur est placé à sa position moyenne,
 * les traits relient les paires qui échangent le plus de passes par match de l'équipe. Les
 * filtres (présence du joueur, passes par match d'un lien) sont conservés au retour d'une fiche.
 * Un joueur choisi (clic, focus ou liste) met ses liens en avant et montre sa carte de chaleur.
 * Phase 5C.5A (présentation) : légende des traits et des points (valeurs extrêmes affichées), sens
 * d'attaque, vue « Liste » (liens et joueurs en tableaux : même réseau filtré, même ordre) et, sur
 * terrain étroit, seul le joueur choisi est nommé (ses partenaires sont cerclés et listés ; tous
 * restent nommés au survol, au focus et dans la liste). Aucun calcul du réseau n'a changé.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Lock, Share2, Users } from 'lucide-react';
import { PlayerData } from '../../types';
import { TeamNetwork } from '../../services/dataLoader';
import {
  DEFAULT_NETWORK_FILTERS, FilteredNetwork, NetworkFilters, NetworkLink, NetworkPlayer, PER_MATCH_OPTIONS, SHARE_OPTIONS, filterNetwork, linkScale, networkView, playerLinks,
  playerScale, shortName,
} from '../../utils/passNetwork';
import { positionLabel } from '../../utils/labels';
import { EmptyState, InfoTip, LoadError, Panel, Skeleton } from '../ui';
import { PlayerAvatar } from '../Media';
import PlayerHeatmap from '../PlayerHeatmap';
import { PITCH_LENGTH, PITCH_WIDTH, Pitch, pitchPoint, useElementWidth } from '../Pitch';
import { can, currentEntitlements, lockedMessage } from '../../services/entitlements';
import { PitchModeSwitch, attackLabel } from './TeamParts';
import { PitchMode, teamMemory } from './teamMemory';

const PCT = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const D1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/**
 * Extrêmes du réseau affiché, pour la légende : lus dans les listes déjà triées par networkView
 * (liens par passes décroissantes, joueurs par implication décroissante), jamais recalculés
 */
export function networkLegend(shown: FilteredNetwork): {
  thickest?: NetworkLink; thinnest?: NetworkLink; biggest?: NetworkPlayer; smallest?: NetworkPlayer;
} {
  return {
    thickest: shown.links[0], thinnest: shown.links[shown.links.length - 1],
    biggest: shown.players[0], smallest: shown.players[shown.players.length - 1],
  };
}

/** Épaisseur d'un trait du réseau, en unités du terrain (mètres) : même formule que le dessin */
export const linkWidth = (t: number) => 0.4 + 2.6 * t;

/** Légende : traits et points aux valeurs extrêmes affichées, couleur de sélection, sens d'attaque */
const NetworkLegend: React.FC<{
  shown: FilteredNetwork; scale: number; nodeSize: (p: NetworkPlayer) => number; ls: (l: NetworkLink) => number; orientation: 'vertical' | 'horizontal';
}> = ({ shown, scale, nodeSize, ls, orientation }) => {
  const { thickest, thinnest, biggest, smallest } = networkLegend(shown);
  const line = (l: NetworkLink) => {
    const w = Math.max(0.75, linkWidth(ls(l)) * scale);
    const h = Math.ceil(w) + 2;
    return (
      <svg width="32" height={h} aria-hidden className="shrink-0 text-ink-3">
        <line x1={w / 2 + 1} y1={h / 2} x2={31 - w / 2} y2={h / 2} stroke="currentColor" strokeOpacity={0.7} strokeLinecap="round" strokeWidth={w} />
      </svg>
    );
  };
  const dot = (p: NetworkPlayer) => {
    const d = nodeSize(p);
    return <span aria-hidden className="block rounded-full border-2 bg-surface border-line-strong shrink-0" style={{ width: d, height: d }} />;
  };
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-2 text-xs text-ink-3" data-team="network-legend">
      {thickest && thinnest && (
        <span className="inline-flex items-center gap-1.5">
          {thinnest !== thickest && line(thinnest)}{line(thickest)}
          <span>Trait : {thinnest !== thickest ? `${D1.format(thinnest.perMatch)} à ` : ''}{D1.format(thickest.perMatch)} passes / match entre deux joueurs</span>
        </span>
      )}
      {biggest && smallest && (
        <span className="inline-flex items-center gap-1.5">
          {smallest !== biggest && dot(smallest)}{dot(biggest)}
          <span>Point : {smallest !== biggest ? `${D1.format(smallest.perMatch)} à ` : ''}{D1.format(biggest.perMatch)} passes données et reçues / match</span>
        </span>
      )}
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="block w-3 h-3 rounded-full bg-accent" />Joueur choisi et ses liens
      </span>
      <span>{attackLabel(orientation)}</span>
    </div>
  );
};

/** Alternative textuelle du réseau : mêmes liens et mêmes joueurs que le terrain, dans le même ordre */
export const NetworkList: React.FC<{
  shown: FilteredNetwork;
  networkMatches: number;
  selectedId?: string;
  onChoose: (id: string) => void;
}> = ({ shown, networkMatches, selectedId, onChoose }) => {
  const names = new Map(shown.players.map(p => [p.id, p.name]));
  return (
    <div className="space-y-4" data-team="network-list">
      <div className="sv-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="sv-table">
            <caption className="px-4 pt-3 pb-2 text-left text-xs font-semibold uppercase tracking-[0.08em] text-ink">Liens affichés, du plus fréquent au moins fréquent</caption>
            <thead>
              <tr>
                <th scope="col" className="pl-4">Joueurs</th>
                <th scope="col" className="text-right pr-4 sm:pr-3">Passes / match</th>
                <th scope="col" className="text-right pr-4 hidden sm:table-cell">Matchs</th>
              </tr>
            </thead>
            <tbody>
              {shown.links.length === 0 && <tr><td colSpan={3} className="pl-4 text-xs text-ink-3">Aucun lien au-dessus de ce seuil : abaissez « Liens ».</td></tr>}
              {shown.links.map(l => {
                const mine = selectedId !== undefined && (l.a === selectedId || l.b === selectedId);
                return (
                  <tr key={`${l.a}|${l.b}`} className={mine ? 'bg-raised' : ''}>
                    <td className="pl-4">
                      <span className="block text-[13px] text-ink break-words" data-link={`${l.a}|${l.b}`}>{names.get(l.a)} <span className="text-ink-3">↔</span> {names.get(l.b)}</span>
                      <span className="block text-xs text-ink-3 num">{l.ab} puis {l.ba} passes dans chaque sens (cumul)<span className="sm:hidden"> · {l.matches} match{l.matches > 1 ? 's' : ''}</span></span>
                    </td>
                    <td className="text-right text-ink num whitespace-nowrap pr-4 sm:pr-3">{D1.format(l.perMatch)}</td>
                    <td className="text-right text-ink-2 num pr-4 hidden sm:table-cell">{l.matches}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <div className="sv-panel overflow-hidden">
        <div className="overflow-x-auto">
          <table className="sv-table">
            <caption className="px-4 pt-3 pb-2 text-left text-xs font-semibold uppercase tracking-[0.08em] text-ink">Joueurs affichés, du plus impliqué au moins impliqué</caption>
            <thead>
              <tr>
                <th scope="col" className="pl-4">Joueur</th>
                <th scope="col" className="text-right" title="Passes données et reçues par match de l'équipe disposant d'un réseau">Passes / match</th>
                <th scope="col" className="text-right hidden sm:table-cell">Données</th>
                <th scope="col" className="text-right hidden sm:table-cell">Reçues</th>
                <th scope="col" className="text-right pr-4">Présence</th>
              </tr>
            </thead>
            <tbody>
              {shown.players.map(p => (
                <tr key={p.id} className={p.id === selectedId ? 'bg-raised' : ''}>
                  <td className="pl-4">
                    <button type="button" onClick={() => onChoose(p.id)} aria-pressed={p.id === selectedId}
                      className="text-left text-[13px] text-ink hover:text-accent break-words">{p.name}</button>
                  </td>
                  <td className="text-right text-ink num">{D1.format(p.perMatch)}</td>
                  <td className="text-right text-ink-2 num hidden sm:table-cell">{p.passes}</td>
                  <td className="text-right text-ink-2 num hidden sm:table-cell">{p.received}</td>
                  <td className="text-right text-ink-2 num pr-4 whitespace-nowrap">{PCT.format(p.share * 100)} % <span className="text-ink-3">({p.matches} / {networkMatches})</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

const TeamNetworkTab: React.FC<{
  teamKey: string;
  network: TeamNetwork | null | undefined;     // undefined : chargement
  networkError: string | null;
  onRetry: () => void;
  players: PlayerData[];
  teamMatches: number | null;
  onSelectPlayer?: (p: PlayerData) => void;
  locked?: boolean;                            // offre sans réseaux de passes : rien n'est demandé au serveur
}> = ({ teamKey, network, networkError, onRetry, players, teamMatches, onSelectPlayer, locked = false }) => {
  const [filters, setFilters] = useState<NetworkFilters>(teamMemory.network);
  useEffect(() => { teamMemory.network = filters; }, [filters]);
  const [mode, setMode] = useState<PitchMode>(teamMemory.networkMode);
  useEffect(() => { teamMemory.networkMode = mode; }, [mode]);
  const update = (patch: Partial<NetworkFilters>) => setFilters(f => ({ ...f, ...patch }));
  // « Réinitialiser » disparaît une fois les filtres par défaut : le focus passe au premier filtre
  const shareRef = useRef<HTMLSelectElement>(null);
  const reset = () => { setFilters(DEFAULT_NETWORK_FILTERS); requestAnimationFrame(() => shareRef.current?.focus()); };
  const view = useMemo(() => networkView(network), [network]);
  const shown = useMemo(() => (view ? filterNetwork(view, filters) : null), [view, filters]);
  const byId = useMemo(() => new Map(players.map(p => [p['Player ID'], p])), [players]);

  // Joueur choisi (mémoire par équipe) : parmi les joueurs affichés, sinon le plus impliqué
  const [playerId, setPlayerId] = useState<string | undefined>(teamMemory.networkPlayer[teamKey]);
  const selected = shown?.players.find(p => p.id === playerId) ?? shown?.players[0];
  const choose = (id: string) => { teamMemory.networkPlayer[teamKey] = id; setPlayerId(id); };
  const partners = useMemo(() => (view && selected ? playerLinks(view, selected.id) : []), [view, selected]);
  const [pitchRef, width] = useElementWidth<HTMLDivElement>();
  const orientation = width >= 600 ? 'horizontal' : 'vertical';
  const compact = orientation === 'vertical' ? width < 420 : width < 760;

  if (locked) {
    return (
      <div className="p-4 sm:p-5"><div className="sv-panel">
        <EmptyState icon={Lock} title={lockedMessage('Réseaux de passes', currentEntitlements(), 'teams.networks')} />
      </div></div>
    );
  }
  if (networkError) return <div className="p-5"><LoadError message="Le réseau de passes n'a pas pu être chargé." onRetry={onRetry} /></div>;
  if (network === undefined) return <div className="p-5" role="status" aria-label="Chargement du réseau de passes"><Skeleton className="h-[480px]" /></div>;
  if (!view || !shown) {
    return <div className="p-5"><div className="sv-panel"><EmptyState icon={Share2} title="Aucun réseau de passes pour cette équipe dans cette compétition.">Les réseaux n'existent que pour les compétitions et les saisons couvertes par les statistiques avancées de PitchAPI.</EmptyState></div></div>;
  }

  const ls = linkScale(shown.links);
  const ps = playerScale(shown.players);
  const vb = orientation === 'vertical' ? { w: PITCH_WIDTH, h: PITCH_LENGTH } : { w: PITCH_LENGTH, h: PITCH_WIDTH };
  const at = (x: number, y: number) => { const p = pitchPoint(x, y, orientation); return { x: (p.left / 100) * vb.w, y: (p.top / 100) * vb.h }; };
  const pos = new Map(shown.players.map(p => [p.id, at(p.x, p.y)]));
  const linked = new Set(partners.map(l => l.partner.id));
  const filtered = filters.minShare !== DEFAULT_NETWORK_FILTERS.minShare || filters.minPerMatch !== DEFAULT_NETWORK_FILTERS.minPerMatch;
  const selectedData = selected ? byId.get(selected.id) : undefined;
  const nodeSize = (p: NetworkPlayer) => (compact ? 14 : 18) + Math.round((compact ? 12 : 18) * ps(p));
  // Largeur réelle du terrain dessiné (vertical : au plus 520 px), pour une légende à l'échelle du dessin
  const pitchWidth = orientation === 'vertical' ? Math.min(width, 520) : width;

  return (
    <div className="p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <PitchModeSwitch mode={mode} onChange={setMode} label="Affichage du réseau de passes" />
        <label className="flex items-center gap-2 text-xs text-ink-2">
          <span>Joueurs présents</span>
          <select ref={shareRef} className="sv-select sv-select-sm" value={filters.minShare} onChange={e => update({ minShare: Number(e.target.value) })}>
            {SHARE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-xs text-ink-2">
          <span>Liens</span>
          <select className="sv-select sv-select-sm" value={filters.minPerMatch} onChange={e => update({ minPerMatch: Number(e.target.value) })}>
            {PER_MATCH_OPTIONS.map(v => <option key={v} value={v}>{v === 0 ? 'Tous' : `≥ ${v} passe${v > 1 ? 's' : ''} / match`}</option>)}
          </select>
        </label>
        {filtered && <button type="button" className="sv-btn sv-btn-ghost sv-btn-sm" onClick={reset}>Réinitialiser</button>}
        <InfoTip className="ml-auto" align="end" text="Réseau de l'onze de départ de chaque match, jusqu'au premier remplacement, agrégé sur la saison. Position = moyenne des positions moyennes de match. Trait = passes échangées dans les deux sens, par match de l'équipe disposant d'un réseau. Taille du point = passes données et reçues par match." />
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        <div ref={pitchRef} className="xl:col-span-8 min-w-0">
          {mode === 'list' ? (
            <NetworkList shown={shown} networkMatches={view.matches} selectedId={selected?.id} onChoose={choose} />
          ) : width > 0 && (
            <>
              <Pitch orientation={orientation} label={`Réseau de passes, ${attackLabel(orientation).toLowerCase()}`} className={orientation === 'vertical' ? 'max-w-[520px] mx-auto' : ''}>
                <svg viewBox={`0 0 ${vb.w} ${vb.h}`} className="absolute inset-0 w-full h-full" aria-hidden preserveAspectRatio="none">
                  {shown.links.map(l => {
                    const a = pos.get(l.a)!, b = pos.get(l.b)!;
                    const mine = selected && (l.a === selected.id || l.b === selected.id);
                    const dim = selected && !mine;
                    return (
                      <line key={`${l.a}|${l.b}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="currentColor"
                        className={mine ? 'text-accent' : 'text-ink-3'} strokeLinecap="round"
                        strokeWidth={linkWidth(ls(l))} strokeOpacity={dim ? 0.25 : mine ? 0.95 : 0.7} />
                    );
                  })}
                </svg>
                {shown.links.length === 0 && (
                  <div className="absolute inset-0 flex items-center justify-center px-8 text-center text-sm text-ink-3 pointer-events-none">
                    Aucun lien au-dessus de ce seuil : abaissez « Liens ».
                  </div>
                )}
                {shown.players.map(p => {
                  const { left, top } = pitchPoint(p.x, p.y, orientation);
                  const size = nodeSize(p);
                  const isSel = p.id === selected?.id;
                  const data = byId.get(p.id);
                  const label = `${p.name}, ${D1.format(p.perMatch)} passes par match, présent dans ${PCT.format(p.share * 100)} % des matchs${data ? `, ${positionLabel(data.Position)}` : ''}${isSel ? ', sélectionné' : ''}`;
                  // Terrain étroit : seul le joueur choisi est nommé ; ses partenaires sont cerclés et listés à côté (les autres au survol, au focus, dans la liste)
                  const named = !compact || isSel;
                  return (
                    <button key={p.id} type="button" onClick={() => choose(p.id)} onFocus={() => choose(p.id)} aria-pressed={isSel} aria-label={label} title={label}
                      className={`absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center focus-within:z-20 hover:z-20 ${isSel ? 'z-10' : ''}`}
                      style={{ left: `${left}%`, top: `${top}%` }}>
                      <span className={`block rounded-full border-2 transition-colors ${isSel ? 'bg-accent border-accent' : linked.has(p.id) ? 'bg-surface border-accent' : 'bg-surface border-line-strong'}`}
                        style={{ width: size, height: size, opacity: selected && !isSel && !linked.has(p.id) ? 0.55 : 1 }} aria-hidden />
                      {named && (
                        <span className={`block mt-0.5 px-1 rounded bg-canvas/80 text-ink text-xs leading-tight whitespace-nowrap ${isSel ? 'font-semibold' : ''}`} aria-hidden>
                          {compact ? shortName(p.name) : p.name}
                        </span>
                      )}
                    </button>
                  );
                })}
              </Pitch>
              <NetworkLegend shown={shown} scale={pitchWidth / vb.w} nodeSize={nodeSize} ls={ls} orientation={orientation} />
            </>
          )}
          <p className="text-xs text-ink-3 mt-2 leading-relaxed">
            {view.matches} match{view.matches > 1 ? 's' : ''} avec réseau{teamMatches !== null && view.matches < teamMatches ? ` sur ${teamMatches} matchs de l'équipe` : ''} · {shown.players.length} joueur{shown.players.length > 1 ? 's' : ''} affiché{shown.players.length > 1 ? 's' : ''}
            {shown.hiddenPlayers > 0 && `, ${shown.hiddenPlayers} masqué${shown.hiddenPlayers > 1 ? 's' : ''} par le filtre de présence`}
            {shown.hiddenLinks > 0 && ` · ${shown.hiddenLinks} lien${shown.hiddenLinks > 1 ? 's' : ''} sous le seuil`}.
            {' '}Onze de départ jusqu'au premier remplacement : les entrants n'y figurent pas.
            {mode === 'pitch' && (compact ? ' Terrain étroit : seul le joueur choisi est nommé, ses partenaires sont cerclés et détaillés ci-dessous ; activer un point choisit le joueur, la vue « Liste » nomme tout le monde.' : ' Activer un point choisit le joueur.')}
          </p>
        </div>

        <div className="xl:col-span-4 space-y-4 min-w-0">
          <Panel title="Joueur" icon={Users}
            right={
              <label className="flex items-center gap-2 text-xs text-ink-3">
                <span className="sr-only">Choisir un joueur</span>
                <select className="sv-select sv-select-sm max-w-[13rem]" value={selected?.id ?? ''} onChange={e => choose(e.target.value)}>
                  {shown.players.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              </label>
            }>
            {selected ? (
              <div>
                <div className="flex items-center gap-2.5 mb-2">
                  <PlayerAvatar player={selectedData} name={selected.name} size="sm" />
                  <span className="min-w-0 flex-1">
                    {selectedData && onSelectPlayer
                      ? <button type="button" onClick={() => onSelectPlayer(selectedData)} className="block text-left text-[13px] text-ink hover:text-accent break-words">{selected.name}</button>
                      : <span className="block text-[13px] text-ink-2 break-words">{selected.name}</span>}
                    <span className="block text-xs text-ink-3">
                      {selectedData ? `${selectedData.Age ?? '–'} ans · ${positionLabel(selectedData.Position)}` : 'Sous le seuil de minutes : pas de statistiques détaillées'}
                    </span>
                  </span>
                </div>
                <p className="text-xs text-ink-2 mb-2 num">
                  {D1.format(selected.perMatch)} passes par match ({selected.passes} données, {selected.received} reçues) · dans le onze de {selected.matches} match{selected.matches > 1 ? 's' : ''} sur {view.matches}
                </p>
                <p className="sv-label mb-1">Partenaires les plus fréquents</p>
                {partners.length === 0 ? <p className="text-xs text-ink-3">Aucun lien enregistré pour ce joueur.</p> : (
                  <ol className="space-y-1">
                    {partners.slice(0, 6).map(({ link, partner, given, got }) => {
                      const p = byId.get(partner.id);
                      return (
                        <li key={partner.id} className="flex items-center gap-2">
                          <span className="min-w-0 flex-1">
                            {p && onSelectPlayer
                              ? <button type="button" onClick={() => onSelectPlayer(p)} className="block text-left text-xs text-ink hover:text-accent break-words">{partner.name}</button>
                              : <span className="block text-xs text-ink-2 break-words">{partner.name}</span>}
                            <span className="block text-xs text-ink-3 num">{given} données · {got} reçues · {link.matches} match{link.matches > 1 ? 's' : ''}</span>
                          </span>
                          <span className="text-xs text-ink num shrink-0">{D1.format(link.perMatch)} / match</span>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>
            ) : <p className="text-xs text-ink-3">Aucun joueur ne passe le filtre de présence.</p>}
          </Panel>
          {selectedData && (can('players.heatmaps')
            ? <PlayerHeatmap player={selectedData} />
            : <p className="flex items-start gap-1.5 text-xs text-ink-3"><Lock className="w-3.5 h-3.5 shrink-0 mt-px" aria-hidden />{lockedMessage('Cartes de chaleur', currentEntitlements(), 'players.heatmaps')}</p>)}
        </div>
      </div>
    </div>
  );
};

export default TeamNetworkTab;
