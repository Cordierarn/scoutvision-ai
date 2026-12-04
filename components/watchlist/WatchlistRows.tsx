/**
 * Tessera - Liste de suivi : lignes du tableau (écran large) et cartes (écran étroit)
 *
 * Les deux présentations lisent les mêmes cellules : identité, contexte (club, compétition, saison), poste, âge,
 * minutes, percentile de la note, valeur et contrat si le compte y a droit, note de scouting, dossier, date d'ajout.
 * Les chiffres sont ceux de la ligne enregistrée le jour de l'ajout ; une valeur absente s'affiche « – ».
 */
import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { ClipboardList, Eye, MessageSquare, Trash2 } from 'lucide-react';
import { PlayerData, getPlayerSeasonId, getPlayerSeasonTag } from '../../types';
import type { WatchlistPlayer } from '../../services/storageService';
import type { ReportStatus } from '../../types/scoutReport';
import { formatEuro } from '../../utils/format';
import { positionLabel, positionName } from '../../utils/labels';
import { MISSING, addedLabel, contractLabel, integerLabel, storedNumber } from '../../utils/watchlist';
import { CompetitionBadge, PlayerAvatar, TeamLogo } from '../Media';
import { PercentileValue } from '../ui';
import { STATUS_META, StatusChip } from '../reports/shared';

export interface WatchlistRowsProps {
  items: WatchlistPlayer[];
  /** Valeur de marché et contrat : colonnes absentes quand le compte n'y a pas droit */
  showMarket: boolean;
  /** Statut du dossier de scouting de la ligne joueur-saison, s'il existe */
  reportStatus: (playerSeasonId: string) => ReportStatus | undefined;
  onOpenPlayer: (player: PlayerData) => void;
  onRemove: (player: PlayerData) => void;
  onSaveNotes: (player: PlayerData, notes: string) => void;
  onOpenReport?: (player: PlayerData) => void;
  /** Ligne ouverte en saisie de note au premier rendu (tests) */
  defaultEditing?: string | null;
}

const name = (p: PlayerData) => String(p.Player ?? 'Joueur sans nom');
const Missing: React.FC = () => <span className="text-ink-4">{MISSING}</span>;

/** Cellules lues une fois par ligne, communes au tableau et aux cartes */
function cells(player: PlayerData) {
  const age = storedNumber(player, 'Age');
  const minutes = storedNumber(player, 'Minutes played');
  const rating = storedNumber(player, 'Rating pct');
  const value = storedNumber(player, 'Market value');
  return {
    age: age === null ? MISSING : integerLabel(age),
    minutes: integerLabel(minutes),
    rating,
    value: value === null ? MISSING : formatEuro(value),
    contract: contractLabel(player['Contract expires']),
  };
}

/** Nom (ouvre la fiche), saison, club et compétition */
const Identity: React.FC<{ player: PlayerData; id: string; onOpen: () => void }> = ({ player, id, onOpen }) => (
  <div className="flex items-center gap-2.5 min-w-0">
    <PlayerAvatar player={player} size="sm" />
    <div className="min-w-0">
      {/* Nom et club jamais coupés : un nom long passe à la ligne (une infobulle ne se lit pas au toucher) */}
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0">
        <button type="button" onClick={onOpen} data-watch-open={id} title={`Voir la fiche de ${name(player)}`}
          className="min-w-0 min-h-6 break-words text-left text-[13px] font-medium leading-snug text-ink hover:text-accent transition-colors rounded-sm">{name(player)}</button>
        <span className="sv-tag shrink-0" title="Saison de la ligne suivie">{getPlayerSeasonTag(player)}</span>
      </p>
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-ink-3 min-w-0 mt-0.5">
        <span className="inline-flex items-center gap-1.5 min-w-0 max-w-full">
          <TeamLogo src={player['Team logo'] as string | undefined} name={player.Team} size="xs" />
          <span className="min-w-0 break-words">{player.Team || 'Club inconnu'}</span>
        </span>
        {player.Competition && <CompetitionBadge competition={player.Competition} className="min-w-0 max-w-full" />}
      </p>
    </div>
  </div>
);

/** Note de scouting en lecture : un bouton qui ouvre la saisie sur place */
const NoteButton: React.FC<{ player: PlayerData; id: string; notes: string; onEdit: (id: string) => void }> = ({ player, id, notes, onEdit }) => (
  <button type="button" onClick={() => onEdit(id)} data-watch-note={id}
    aria-label={notes ? `Modifier la note de scouting de ${name(player)} : ${notes}` : `Ajouter une note de scouting pour ${name(player)}`}
    className="group/note w-full text-left text-xs flex items-start gap-1.5 min-h-[1.75rem] py-1 rounded-sm text-ink-2 hover:text-ink">
    <MessageSquare className="w-3.5 h-3.5 mt-px shrink-0 text-ink-4 group-hover/note:text-ink-2" aria-hidden />
    {notes ? <span className="whitespace-pre-wrap break-words min-w-0">{notes}</span> : <span className="text-ink-3">Ajouter une note</span>}
  </button>
);

/** Saisie d'une note : Échap annule, Ctrl ou ⌘ + Entrée enregistre. Une seule ligne est en saisie à la fois. */
export const NoteForm: React.FC<{ player: PlayerData; notes: string; onSave: (notes: string) => void; onCancel: () => void }> = ({ player, notes, onSave, onCancel }) => {
  const uid = useId();
  const [draft, setDraft] = useState(notes);
  return (
    <form className="space-y-1.5" onSubmit={e => { e.preventDefault(); onSave(draft.trim()); }}>
      <label htmlFor={`${uid}-note`} className="sr-only">Note de scouting pour {name(player)}</label>
      <textarea id={`${uid}-note`} className="sv-input !h-auto py-1.5 resize-y min-h-[4.5rem]" rows={3} value={draft} autoFocus maxLength={2000}
        onChange={e => setDraft(e.target.value)} placeholder="Points forts, réserves, matchs à revoir…"
        onKeyDown={e => {
          if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSave(draft.trim()); }
        }} />
      <div className="flex flex-wrap gap-1.5">
        <button type="submit" className="sv-btn sv-btn-primary sv-btn-sm">Enregistrer</button>
        <button type="button" onClick={onCancel} className="sv-btn sv-btn-ghost sv-btn-sm">Annuler</button>
      </div>
    </form>
  );
};

/**
 * Ligne en cours de saisie, tenue par la liste (une saisie à la fois, aucun état par ligne : la liste reste légère
 * avec plusieurs centaines de joueurs). À la fermeture, le focus revient au bouton de la note.
 */
function useNoteEditing(defaultEditing: string | null = null) {
  const [editingId, setEditingId] = useState<string | null>(defaultEditing);
  const containerRef = useRef<HTMLElement | null>(null);
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    const id = refocus.current;
    if (editingId !== null || id === null) return;
    refocus.current = null;
    [...(containerRef.current?.querySelectorAll<HTMLElement>('[data-watch-note]') ?? [])].find(el => el.dataset.watchNote === id)?.focus();
  }, [editingId]);
  const open = useCallback((id: string) => setEditingId(id), []);
  const close = useCallback((id: string) => { refocus.current = id; setEditingId(null); }, []);
  return { editingId, open, close, containerRef };
}

interface RowProps {
  item: WatchlistPlayer;
  showMarket: boolean;
  status: ReportStatus | undefined;
  editing: boolean;
  onEdit: (id: string) => void;
  onClose: (id: string) => void;
  onOpenPlayer: (player: PlayerData) => void;
  onRemove: (player: PlayerData) => void;
  onSaveNotes: (player: PlayerData, notes: string) => void;
  onOpenReport?: (player: PlayerData) => void;
}

const NoteCell: React.FC<Pick<RowProps, 'item' | 'editing' | 'onEdit' | 'onClose' | 'onSaveNotes'> & { id: string }> = ({ item, id, editing, onEdit, onClose, onSaveNotes }) => (editing
  ? <NoteForm player={item.player} notes={item.notes || ''} onSave={notes => { onSaveNotes(item.player, notes); onClose(id); }} onCancel={() => onClose(id)} />
  : <NoteButton player={item.player} id={id} notes={item.notes || ''} onEdit={onEdit} />);

const Tags: React.FC<{ tags: string[] | undefined }> = ({ tags }) => (tags && tags.length
  ? <ul className="flex flex-wrap gap-1 mt-1" aria-label="Tags">{tags.map(t => <li key={t} className="sv-tag !font-normal">{t}</li>)}</ul>
  : null);

/** Dossier de scouting de la ligne : statut s'il existe (ouvre le dossier), sinon création */
const ReportLink: React.FC<{ player: PlayerData; status: ReportStatus | undefined; onOpen?: () => void }> = ({ player, status, onOpen }) => {
  if (status) {
    const label = STATUS_META[status].label;
    return onOpen
      ? <button type="button" onClick={onOpen} className="inline-flex items-center min-h-6 rounded" aria-label={`Ouvrir le dossier de scouting de ${name(player)} (${label.toLowerCase()})`} title="Ouvrir le dossier de scouting"><StatusChip status={status} /></button>
      : <StatusChip status={status} />;
  }
  if (!onOpen) return <Missing />;
  return (
    <button type="button" onClick={onOpen} className="sv-btn sv-btn-ghost sv-btn-sm !px-1.5" aria-label={`Ouvrir un dossier de scouting pour ${name(player)}`}>
      <ClipboardList className="w-3.5 h-3.5" aria-hidden /> Créer
    </button>
  );
};

const RowActions: React.FC<{ player: PlayerData; onOpen: () => void; onRemove: () => void; labelled?: boolean }> = ({ player, onOpen, onRemove, labelled = false }) => (labelled ? (
  <div className="flex flex-wrap gap-1.5">
    <button type="button" onClick={onOpen} className="sv-btn sv-btn-secondary sv-btn-sm" aria-label={`Voir la fiche de ${name(player)}`}><Eye className="w-3.5 h-3.5" aria-hidden /> Fiche</button>
    <button type="button" onClick={onRemove} className="sv-btn sv-btn-ghost sv-btn-sm" aria-label={`Retirer ${name(player)} de la liste de suivi`}><Trash2 className="w-3.5 h-3.5" aria-hidden /> Retirer</button>
  </div>
) : (
  <div className="flex justify-end gap-0.5">
    <button type="button" onClick={onOpen} className="sv-icon-btn" aria-label={`Voir la fiche de ${name(player)}`} data-tip="Voir la fiche" data-tip-pos="left"><Eye className="w-3.5 h-3.5" aria-hidden /></button>
    <button type="button" onClick={onRemove} className="sv-icon-btn hover:!text-neg" aria-label={`Retirer ${name(player)} de la liste de suivi`} data-tip="Retirer de la liste" data-tip-pos="left"><Trash2 className="w-3.5 h-3.5" aria-hidden /></button>
  </div>
));

const TableRow = React.memo<RowProps>(function TableRow({ item, showMarket, status, editing, onEdit, onClose, onOpenPlayer, onRemove, onSaveNotes, onOpenReport }) {
  const player = item.player;
  const id = getPlayerSeasonId(player);
  const c = cells(player);
  return (
    <tr data-watch-row={id}>
      {/* Largeur fixe : un nom long passe à la ligne sans resserrer la colonne ni élargir le tableau (TABLE_MIN_WIDTH) */}
      <td className="pl-5"><div className="w-64"><Identity player={player} id={id} onOpen={() => onOpenPlayer(player)} /></div></td>
      <td>{player.Position ? <span className="sv-tag">{positionLabel(player.Position)}</span> : <Missing />}</td>
      <td className="text-right text-ink-2 num">{c.age}</td>
      <td className="text-right text-ink-2 num">{c.minutes}</td>
      <td className="text-right">{c.rating === null ? <Missing /> : <PercentileValue value={c.rating} className="text-xs" />}</td>
      {showMarket && <td className="text-right text-ink num whitespace-nowrap">{c.value}</td>}
      {showMarket && <td className="text-right text-ink-2 num">{c.contract}</td>}
      <td className="align-top">
        <NoteCell item={item} id={id} editing={editing} onEdit={onEdit} onClose={onClose} onSaveNotes={onSaveNotes} />
        <Tags tags={item.tags} />
      </td>
      <td><ReportLink player={player} status={status} onOpen={onOpenReport && (() => onOpenReport(player))} /></td>
      <td className="text-right text-ink-3 num whitespace-nowrap">{addedLabel(item.addedAt)}</td>
      <td className="pr-5"><RowActions player={player} onOpen={() => onOpenPlayer(player)} onRemove={() => onRemove(player)} /></td>
    </tr>
  );
});

/** Écran large : un tableau, une ligne par joueur suivi */
export const WatchlistTable: React.FC<WatchlistRowsProps> = ({ items, showMarket, reportStatus, onOpenPlayer, onRemove, onSaveNotes, onOpenReport, defaultEditing }) => {
  const { editingId, open, close, containerRef } = useNoteEditing(defaultEditing);
  return (
    <table className="sv-table" data-watchlist="table" ref={containerRef as React.Ref<HTMLTableElement>}>
      <caption className="sr-only">Joueurs suivis : chiffres de la ligne enregistrée le jour de l'ajout</caption>
      <thead>
        <tr>
          <th scope="col" className="pl-5">Joueur</th>
          <th scope="col">Poste</th>
          <th scope="col" className="text-right">Âge</th>
          <th scope="col" className="text-right"><abbr title="Minutes jouées" className="no-underline">Min</abbr></th>
          <th scope="col" className="text-right"><abbr title="Percentile de la note : même poste, même niveau de compétition, même saison" className="no-underline">Note</abbr></th>
          {showMarket && <th scope="col" className="text-right">Valeur</th>}
          {showMarket && <th scope="col" className="text-right">Contrat</th>}
          <th scope="col" className="w-[26%]">Note de scouting</th>
          <th scope="col">Dossier</th>
          <th scope="col" className="text-right">Ajouté le</th>
          <th scope="col" className="pr-5"><span className="sr-only">Actions</span></th>
        </tr>
      </thead>
      <tbody>
        {items.map(item => {
          const id = getPlayerSeasonId(item.player);
          return <TableRow key={id} item={item} showMarket={showMarket} status={reportStatus(id)} editing={editingId === id} onEdit={open} onClose={close}
            onOpenPlayer={onOpenPlayer} onRemove={onRemove} onSaveNotes={onSaveNotes} onOpenReport={onOpenReport} />;
        })}
      </tbody>
    </table>
  );
};

const Fact: React.FC<{ label: string; children: React.ReactNode }> = ({ label, children }) => (
  <div className="min-w-0">
    <dt className="sv-label">{label}</dt>
    <dd className="text-[13px] text-ink mt-0.5 num">{children}</dd>
  </div>
);

const CardRow = React.memo<RowProps>(function CardRow({ item, showMarket, status, editing, onEdit, onClose, onOpenPlayer, onRemove, onSaveNotes, onOpenReport }) {
  const player = item.player;
  const id = getPlayerSeasonId(player);
  const c = cells(player);
  return (
    <li data-watch-row={id} className="sv-watch-card sv-panel p-3 sm:p-4 flex flex-col gap-3 min-w-0">
      <Identity player={player} id={id} onOpen={() => onOpenPlayer(player)} />
      <dl className={`grid gap-x-3 gap-y-2 ${showMarket ? 'grid-cols-3' : 'grid-cols-4 max-[359px]:grid-cols-2'}`}>
        <Fact label="Poste">{player.Position ? positionName(player.Position) : <Missing />}</Fact>
        <Fact label="Âge">{c.age}</Fact>
        <Fact label="Minutes">{c.minutes}</Fact>
        <Fact label="Note">{c.rating === null ? <Missing /> : <PercentileValue value={c.rating} className="text-[13px]" />}</Fact>
        {showMarket && <Fact label="Valeur">{c.value}</Fact>}
        {showMarket && <Fact label="Contrat">{c.contract}</Fact>}
      </dl>
      <div className="border-t border-line pt-2">
        <p className="sv-label mb-0.5">Note de scouting</p>
        <NoteCell item={item} id={id} editing={editing} onEdit={onEdit} onClose={onClose} onSaveNotes={onSaveNotes} />
        <Tags tags={item.tags} />
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-t border-line pt-2.5">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-ink-3 min-w-0">
          <span className="inline-flex items-center gap-1.5">Dossier <ReportLink player={player} status={status} onOpen={onOpenReport && (() => onOpenReport(player))} /></span>
          <span className="num">Ajouté le {addedLabel(item.addedAt)}</span>
        </p>
        <RowActions player={player} onOpen={() => onOpenPlayer(player)} onRemove={() => onRemove(player)} labelled />
      </div>
    </li>
  );
});

/** Écran étroit : une carte par joueur suivi, mêmes informations que le tableau, sans défilement horizontal */
export const WatchlistCards: React.FC<WatchlistRowsProps> = ({ items, showMarket, reportStatus, onOpenPlayer, onRemove, onSaveNotes, onOpenReport, defaultEditing }) => {
  const { editingId, open, close, containerRef } = useNoteEditing(defaultEditing);
  return (
    <ul className="grid grid-cols-1 md:grid-cols-2 gap-3 p-4 sm:p-5" data-watchlist="cards" aria-label="Joueurs suivis" ref={containerRef as React.Ref<HTMLUListElement>}>
      {items.map(item => {
        const id = getPlayerSeasonId(item.player);
        return <CardRow key={id} item={item} showMarket={showMarket} status={reportStatus(id)} editing={editingId === id} onEdit={open} onClose={close}
          onOpenPlayer={onOpenPlayer} onRemove={onRemove} onSaveNotes={onSaveNotes} onOpenReport={onOpenReport} />;
      })}
    </ul>
  );
};
