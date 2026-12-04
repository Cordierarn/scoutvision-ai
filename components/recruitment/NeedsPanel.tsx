/**
 * ScoutVision - Recrutement, étape 1 : besoins par poste du onze type (liste à choisir)
 */

import React from 'react';
import { Users } from 'lucide-react';
import { PositionDataCheck, SlotNeed, displayIndex } from '../../utils/recruitment';
import { FormationView, isExploitableFormation } from '../../utils/teamLineups';
import { positionLabel, positionName } from '../../utils/labels';
import { PlayerAvatar } from '../Media';
import { Panel } from '../ui';
import { HelpTip } from '../ui/Popover';
import { NEED_FLAGS, NEED_LABELS, NEED_LEGEND, NEED_STATUS, NeedChip, Note, SourceTag, ordinal } from './shared';

export const MANUAL_POSITIONS = ['GK', 'CB', 'FB', 'DM', 'CM', 'AM', 'W', 'ST'];

// Colonnes de la liste (à partir de 640 px) : niveau, poste, titulaire, indice actuel → projeté, rang
const ROW_GRID = 'grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[6.5rem_2.75rem_minmax(0,1fr)_5rem_4.25rem]';

const NeedRow: React.FC<{ need: SlotNeed; selected: boolean; onSelect: () => void }> = ({ need, selected, onSelect }) => {
  const name = need.starter?.Player ?? need.placed.starter?.name ?? '—';
  const flags = need.flags.filter(f => f !== 'noStarter');
  const detail = [need.presetName ?? positionName(need.position), ...(need.flags.includes('noStarter') ? ['aucun joueur régulier'] : []), ...flags.map(f => NEED_FLAGS[f].label)].join(' · ');
  return (
    <li>
      <button
        type="button"
        data-need-row
        onClick={onSelect}
        aria-pressed={selected}
        className={`relative w-full min-h-11 text-left grid ${ROW_GRID} items-center gap-x-3 gap-y-0.5 px-2 py-1.5 rounded-md transition-colors ${selected ? 'bg-raised' : 'hover:bg-raised/60'}`}
      >
        {selected && <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-accent" aria-hidden />}
        <span className="hidden sm:block"><NeedChip level={need.level} /></span>
        <span className="hidden sm:flex sv-tag justify-center" title={positionName(need.position)}>{positionLabel(need.position)}</span>
        <span className="flex items-center gap-2 min-w-0">
          <PlayerAvatar player={need.starter} name={name} size="xs" />
          <span className="min-w-0">
            <span className="sm:hidden flex items-center gap-1.5 mb-0.5"><NeedChip level={need.level} /><span className="sv-tag" title={positionName(need.position)}>{positionLabel(need.position)}</span></span>
            <span className="block text-[13px] leading-tight text-ink font-medium break-words" data-need-name>{name}</span>
            <span className="block text-xs leading-snug text-ink-3 break-words" data-need-detail>{detail}</span>
          </span>
        </span>
        {need.forecast ? (
          <span className="text-right whitespace-nowrap sm:contents">
            <span className="block text-[13px] leading-tight text-ink num sm:text-right"><span className="text-ink-3">{displayIndex(need.forecast.now)} →</span> <span className="font-semibold">{displayIndex(need.forecast.next)}</span></span>
            <span className="block text-xs leading-tight text-ink-3 num sm:text-right"><span className="sm:hidden">rang </span>{ordinal(need.rank ?? 50)} pct</span>
          </span>
        ) : <span className="text-xs text-ink-3 text-right sm:col-span-2">non mesurable</span>}
      </button>
    </li>
  );
};

export interface NeedsPanelProps {
  needs: SlotNeed[];
  order: number[];
  selectedIndex: number | undefined;
  onSelectNeed: (slot: number) => void;
  formations: FormationView[];
  formation?: FormationView;
  onChooseFormation: (name: string) => void;
  fallbackFrom?: FormationView;
  positionData: PositionDataCheck;
  leagueName: string;
  manualPosition: string;
  onManualPosition: (position: string) => void;
}

/**
 * Liste des besoins : niveau (avec icône), poste, titulaire de référence, indice actuel →
 * projeté et rang. Sans composition exploitable : choix manuel du poste.
 */
const NeedsPanel: React.FC<NeedsPanelProps> = ({
  needs, order, selectedIndex, onSelectNeed, formations, formation, onChooseFormation, fallbackFrom, positionData,
  leagueName, manualPosition, onManualPosition,
}) => (
  <Panel
    title={<span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">Besoins par poste <SourceTag kind="model" /></span>}
    icon={Users}
    subtitle={formation
      ? `Onze type en ${formation.formation} (${formation.matches} matchs). Chaque ligne : titulaire dans son meilleur rôle, indice du rôle actuel → projeté la saison prochaine, et rang de cette projection dans le championnat. Le niveau vient de ce rang.`
      : 'Aucune composition disponible pour cette équipe : choisissez le poste à pourvoir.'}
  >
    {formations.length > 1 && (
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 mb-3">
        <span className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-3">Formation analysée</span>
        <div className="sv-seg flex-wrap max-w-full" role="group" aria-label="Formation analysée">
          {formations.map(f => {
            const usable = isExploitableFormation(f);
            const on = f === formation;
            return (
              <button key={f.formation} type="button" onClick={() => onChooseFormation(f.formation)} disabled={!usable} aria-pressed={on}
                title={usable ? `${f.formation} · ${f.matches} matchs` : `Formation insuffisamment renseignée : ${f.slots.length} case${f.slots.length > 1 ? 's' : ''} placée${f.slots.length > 1 ? 's' : ''} sur 11`}
                className={`sv-seg-btn ${on ? 'sv-seg-on' : ''} ${usable ? '' : 'opacity-50 cursor-not-allowed'}`}>
                {f.formation} <span className="text-ink-3 num">{f.matches}</span>
              </button>
            );
          })}
        </div>
        <span className="text-xs text-ink-3">nombre de matchs par formation</span>
      </div>
    )}
    {(positionData.suspect || fallbackFrom) && (
      <div className="space-y-1.5 mb-2.5">
        {positionData.suspect && (
          <Note tone="warn">
            Postes probablement incohérents dans les données : {positionData.contradictions} titularisations sur {positionData.checked} contredisent le
            poste enregistré (gardien aligné en joueur de champ, ou l'inverse) dans {leagueName} cette saison. Les postes ne sont pas corrigés et
            les percentiles restent ceux du poste enregistré : ces besoins ne sont pas mesurables. Les candidats restent cherchés au poste
            de la formation.
          </Note>
        )}
        {fallbackFrom && formation && (
          <Note>
            <span className="inline-flex items-center gap-1 flex-wrap">
              Formation {fallbackFrom.formation} insuffisamment renseignée. Analyse des besoins basée sur {formation.formation}.
              <HelpTip label="formation retenue" text={`La formation la plus utilisée (${fallbackFrom.formation}, ${fallbackFrom.matches} matchs) n'a que ${fallbackFrom.slots.length} case${fallbackFrom.slots.length > 1 ? 's' : ''} placée${fallbackFrom.slots.length > 1 ? 's' : ''} sur 11 dans les compositions : aucun besoin n'y est mesurable. Le Recrutement retient la formation la plus utilisée qui donne un onze exploitable.`} />
            </span>
          </Note>
        )}
      </div>
    )}
    {needs.length > 0 ? (
      <>
        <div className="-mx-1.5">
          <div className={`hidden sm:grid ${ROW_GRID} gap-x-3 px-2 pb-1 text-xs font-semibold uppercase tracking-[0.06em] text-ink-3`} aria-hidden>
            <span>Niveau</span><span>Poste</span><span>Titulaire de référence · meilleur rôle, signaux</span><span className="text-right">Indice</span><span className="text-right">Rang</span>
          </div>
          <ul className="grid grid-cols-1 gap-y-px" aria-label="Besoins du onze type, du plus fort au plus faible">
            {order.map(i => (
              <NeedRow key={needs[i].placed.slot.slot} need={needs[i]} selected={i === selectedIndex} onSelect={() => onSelectNeed(needs[i].placed.slot.slot)} />
            ))}
          </ul>
        </div>
        {/* Lecture des niveaux, en clair : mêmes seuils que le calcul (slotNeeds), rien n'est recalculé */}
        <dl className="mt-3 pt-3 border-t border-line grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-1.5 text-xs text-ink-3 leading-snug" aria-label="Lecture des niveaux de besoin" data-recruit="need-legend">
          {NEED_LEGEND.map(({ level, text }) => {
            const { label, icon: Icon } = NEED_LABELS[level];
            return (
              <div key={level} className="flex items-start gap-1.5 min-w-0">
                <Icon className="w-3.5 h-3.5 mt-px shrink-0" style={{ color: NEED_STATUS[level] }} aria-hidden />
                <span className="min-w-0"><dt className="inline font-semibold text-ink-2">{label} : </dt><dd className="inline">{text}</dd></span>
              </div>
            );
          })}
        </dl>
        <p className="text-xs text-ink-3 mt-2 leading-snug">Un niveau classe une projection ; il ne garantit ni une faiblesse ni un résultat sportif. Recoupez avec la vidéo.</p>
      </>
    ) : (
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Poste à pourvoir">
        {MANUAL_POSITIONS.map(pos => (
          <button key={pos} type="button" onClick={() => onManualPosition(pos)} aria-pressed={manualPosition === pos}
            className={`sv-chip ${manualPosition === pos ? 'sv-chip-on' : ''}`}>
            {positionName(pos)}
          </button>
        ))}
      </div>
    )}
  </Panel>
);

export default React.memo(NeedsPanel);
