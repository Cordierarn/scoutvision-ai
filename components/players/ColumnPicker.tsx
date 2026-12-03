/**
 * Tessera - sélecteur de colonnes de la Base joueurs
 *
 * Motif repris de tablecn (sadmann7/tablecn, MIT : `data-table-view-options.tsx` et `ui/faceted.tsx`), réécrit sans
 * Radix ni cmdk : le focus reste dans le champ de recherche, les flèches déplacent l'option active
 * (`aria-activedescendant`), Entrée la coche ou la décoche, Échap ferme et rend le focus au bouton, un clic sur une
 * option ne prend pas le focus, chaque changement est annoncé. Ajouts propres à Tessera : familles de métriques,
 * nombre de colonnes choisies, maximum expliqué, retour aux colonnes par défaut.
 *
 * La préférence enregistrée garde sa forme (utils/playerTable.ts) : ce composant ne fait que la présenter.
 */
import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Columns3, Lock, RotateCcw, Search } from 'lucide-react';
import { ColumnGroup, columnGroups, moveActive } from '../../utils/playerTable';

interface ColumnPickerProps {
  /** Métriques disponibles dans les données chargées */
  metricKeys: string[];
  /** Colonnes choisies (hors colonnes toujours affichées), dans l'ordre d'ajout */
  selected: string[];
  /** Nombre de colonnes toujours affichées, compté dans le total du bouton */
  lockedCount: number;
  max: number;
  isDefault: boolean;
  label: (key: string) => string;
  onToggle: (key: string) => void;
  onReset: () => void;
  /** Ouvert au premier rendu (tests de rendu statique) */
  defaultOpen?: boolean;
}

export type PanelPlacement = 'end' | 'start' | 'full';
// Classes écrites en entier : Tailwind ne compose pas un nom de classe à l'exécution
const PLACEMENT: Record<PanelPlacement, string> = {
  end: 'absolute right-0 w-80 max-w-[calc(100vw-2rem)]',
  start: 'absolute left-0 w-80 max-w-[calc(100vw-2rem)]',
  full: 'fixed inset-x-4',
};
const PANEL_WIDTH = 320, GUTTER = 16;

/** Côté d'ouverture du panneau pour qu'il reste dans l'écran : aligné à droite du bouton, sinon à gauche, sinon sur toute la largeur */
export function panelPlacement(button: { left: number; right: number }, viewportWidth: number): PanelPlacement {
  if (button.right - PANEL_WIDTH >= GUTTER) return 'end';
  if (button.left + PANEL_WIDTH <= viewportWidth - GUTTER) return 'start';
  return 'full';
}

export const ColumnPickerPanel: React.FC<Omit<ColumnPickerProps, 'defaultOpen' | 'lockedCount'> & { uid: string; onClose: () => void; placement?: PanelPlacement }> = ({ metricKeys, selected, max, isDefault, label, onToggle, onReset, uid, onClose, placement = 'end' }) => {
  const [search, setSearch] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const groups: ColumnGroup[] = useMemo(() => columnGroups(metricKeys, search, label), [metricKeys, search, label]);
  const keys = useMemo(() => groups.flatMap(g => g.options.map(o => o.key)), [groups]);
  const full = selected.length >= max;
  const optionId = (key: string) => `${uid}-opt-${keys.indexOf(key)}`;
  const current = active !== null && keys.includes(active) ? active : null;

  useEffect(() => { inputRef.current?.focus(); }, []);
  useEffect(() => {
    if (current === null) return;
    listRef.current?.querySelector(`[id="${optionId(current)}"]`)?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  const toggle = (key: string) => {
    const option = groups.flatMap(g => g.options).find(o => o.key === key);
    if (!option) return;
    const on = selected.includes(key);
    if (option.locked) { setAnnounce(`${option.label} : colonne toujours affichée.`); return; }
    if (!on && full) { setAnnounce(`Maximum de ${max} colonnes atteint : retirez une colonne pour en ajouter une.`); return; }
    onToggle(key);
    setAnnounce(`${option.label} : colonne ${on ? 'masquée' : 'affichée'}. ${selected.length + (on ? -1 : 1)} sur ${max}.`);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setActive(moveActive(keys, current, e.key === 'ArrowDown' ? 1 : -1)); }
    else if (e.key === 'PageDown' || e.key === 'PageUp') { e.preventDefault(); setActive(moveActive(keys, current, e.key === 'PageDown' ? 8 : -8)); }
    else if (e.key === 'Enter' && current !== null) { e.preventDefault(); toggle(current); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
  };

  return (
    <div id={`${uid}-panel`} role="dialog" aria-label="Colonnes du tableau" className={`sv-menu ${PLACEMENT[placement]} z-40 mt-1 p-2 animate-fade-in`}>
      <div className="flex items-center justify-between gap-2 px-1 pb-2">
        <span className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-2">Colonnes <span className="num normal-case tracking-normal font-normal">{selected.length} sur {max}</span></span>
        <button type="button" onClick={() => { onReset(); setAnnounce('Colonnes par défaut rétablies.'); inputRef.current?.focus(); }} disabled={isDefault} className="sv-btn sv-btn-ghost sv-btn-sm !h-7 !px-1.5">
          <RotateCcw className="w-3.5 h-3.5" aria-hidden /> Par défaut
        </button>
      </div>
      <div className="relative mb-1.5">
        <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-ink-2" aria-hidden />
        <input ref={inputRef} type="text" role="combobox" aria-expanded="true" aria-controls={`${uid}-list`} aria-autocomplete="list"
          aria-activedescendant={current !== null ? optionId(current) : undefined} aria-label="Rechercher une colonne"
          placeholder="Rechercher une colonne" className="sv-input sv-input-sm pl-7" autoComplete="off"
          value={search} onChange={e => { setSearch(e.target.value); setActive(null); }} onKeyDown={onKeyDown} />
      </div>
      <div ref={listRef} id={`${uid}-list`} role="listbox" aria-multiselectable="true" aria-label="Colonnes disponibles" className="max-h-[min(22rem,50vh)] overflow-y-auto -mx-1 px-1">
        {groups.map(group => (
          <div key={group.id} role="group" aria-labelledby={`${uid}-g-${group.id}`} className="pb-1">
            <div id={`${uid}-g-${group.id}`} className="sticky top-0 z-[1] bg-overlay px-1.5 pt-1.5 pb-1 text-xs font-semibold uppercase tracking-[0.06em] text-ink-2">{group.label}</div>
            {group.options.map(option => {
              const on = option.locked || selected.includes(option.key);
              const blocked = option.locked || (!on && full);
              return (
                <div key={option.key} id={optionId(option.key)} role="option" aria-selected={on} aria-disabled={blocked || undefined}
                  onPointerDown={e => e.preventDefault()} onClick={() => { setActive(option.key); toggle(option.key); }}
                  className={`flex items-center gap-2 min-h-8 px-1.5 py-1 rounded text-sm cursor-pointer ${current === option.key ? 'bg-line-strong/60 text-ink' : on ? 'text-ink' : 'text-ink-2'} ${blocked && !option.locked ? 'opacity-50 cursor-not-allowed' : 'hover:bg-line-strong/40'}`}>
                  <span className={`flex items-center justify-center w-4 h-4 shrink-0 rounded-sm border ${on ? 'bg-accent border-accent text-accent-ink' : 'border-line-control'} ${option.locked ? 'opacity-60' : ''}`} aria-hidden>
                    {on && <Check className="w-3 h-3" strokeWidth={3} />}
                  </span>
                  <bdi className="truncate" title={option.label}>{option.label}</bdi>
                  {option.locked && <span className="ml-auto inline-flex items-center gap-1 text-xs text-ink-2 whitespace-nowrap"><Lock className="w-3 h-3" aria-hidden /> toujours</span>}
                </div>
              );
            })}
          </div>
        ))}
        {groups.length === 0 && <p className="px-1.5 py-3 text-sm text-ink-2">Aucune colonne ne correspond.</p>}
      </div>
      <p className="px-1 pt-2 mt-1 border-t border-line-strong text-xs text-ink-2">
        {full ? `Maximum atteint (${max}) : retirez une colonne pour en ajouter une.` : `Jusqu'à ${max} colonnes en plus de xG et xA.`} Choix gardé sur cet appareil.
      </p>
      <span role="status" aria-live="polite" className="sr-only">{announce}</span>
    </div>
  );
};

export const ColumnPicker: React.FC<ColumnPickerProps> = ({ defaultOpen = false, lockedCount, ...panel }) => {
  const uid = useId();
  const [open, setOpen] = useState(defaultOpen);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [placement, setPlacement] = useState<PanelPlacement>('end');

  // Le bouton change de place selon la largeur (barre d'outils à droite, ou revenue à gauche sur un petit écran)
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => { const r = buttonRef.current?.getBoundingClientRect(); if (r) setPlacement(panelPlacement(r, window.innerWidth)); };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [open]);

  // Fermeture au clic extérieur ; Échap (géré dans le champ, ou ici si le focus est ailleurs) rend le focus au bouton
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); buttonRef.current?.focus(); } };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [open]);

  return (
    <div className="relative" ref={rootRef}>
      <button ref={buttonRef} type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} aria-haspopup="dialog" aria-controls={open ? `${uid}-panel` : undefined}
        className={`sv-btn sv-btn-secondary ${open ? '!border-accent/60 !text-accent-strong' : ''}`}>
        <Columns3 className="w-3.5 h-3.5" aria-hidden /> Colonnes
        <span className="hidden min-[360px]:inline text-xs text-ink-3 num" aria-hidden>{panel.selected.length + lockedCount}</span>
        <span className="sr-only">, {panel.selected.length + lockedCount} affichées</span>
      </button>
      {open && <ColumnPickerPanel {...panel} uid={uid} placement={placement} onClose={() => { setOpen(false); buttonRef.current?.focus(); }} />}
    </div>
  );
};
