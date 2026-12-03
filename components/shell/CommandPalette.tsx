/**
 * Tessera - palette de commandes (Ctrl+K, ⌘K, ou le bouton « Aller à » de l'en-tête)
 *
 * Boîte de dialogue native (`showModal()`) : focus gardé à l'intérieur, arrière-plan inerte, Échap ferme ; le
 * contenu n'existe qu'ouvert, donc chaque ouverture repart d'une saisie vide. Le focus reste dans le champ
 * (combobox) ; les flèches et les touches de page déplacent l'option active (`aria-activedescendant`), Entrée
 * l'exécute (sauf pendant une composition de saisie, accents ou alphabets non latins), un clic sur une option ne
 * prend pas le focus. Contrat d'accessibilité repris de cmdk (dip/cmdk, MIT : `cmdk/src/index.tsx`) et du guide
 * « command palette » de ui-pattern-atlas (ydj515/ui-pattern-atlas, MIT), réécrit sans cmdk ni Radix : aucune
 * dépendance ajoutée. Les commandes viennent de `commands.ts` ; la palette ne cherche aucune donnée.
 */
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Lock, Search } from 'lucide-react';
import { activeCommand, Command, displayOrder, filterCommands, groupCommands } from './commands';

interface CommandPaletteProps {
  open: boolean;
  commands: readonly Command[];
  onRun: (command: Command) => void;
  onClose: () => void;
  id?: string;
}

const PAGE_STEP = 5;

export const CommandPaletteBody: React.FC<{ commands: readonly Command[]; onRun: (command: Command) => void; uid: string }> = ({ commands, onRun, uid }) => {
  const [query, setQuery] = useState('');
  const results = useMemo(() => displayOrder(filterCommands(commands, query)), [commands, query]);
  const groups = useMemo(() => groupCommands(results), [results]);
  // Option choisie au clavier ou au pointeur ; chaque saisie la remet à zéro (la première commande retenue)
  const [activeId, setActiveId] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const optionId = (c: Command) => `${uid}-${c.id.replace(/[^a-zA-Z0-9_-]/g, '-')}`;
  const active = activeCommand(results, activeId);

  useEffect(() => {
    if (!active) return;
    const el = listRef.current?.querySelector(`#${CSS.escape(optionId(active))}`);
    (el as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest' });
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const move = (delta: number) => {
    if (results.length === 0) return;
    const index = active ? results.indexOf(active) : -1;
    const next = index === -1 ? (delta > 0 ? 0 : results.length - 1) : Math.max(0, Math.min(results.length - 1, index + delta));
    setActiveId(results[next].id);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case 'ArrowDown': e.preventDefault(); move(1); break;
      case 'ArrowUp': e.preventDefault(); move(-1); break;
      case 'PageDown': e.preventDefault(); move(PAGE_STEP); break;
      case 'PageUp': e.preventDefault(); move(-PAGE_STEP); break;
      case 'Enter':
        // Entrée qui valide une composition (accent, alphabet non latin) n'exécute rien
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        if (active) onRun(active);
        break;
      default:
    }
  };

  const count = results.length;
  return (
    <div className="flex flex-col max-h-[min(32rem,calc(100dvh-6rem))]">
      <div className="shrink-0 flex items-center gap-2 px-3 border-b border-line-strong">
        <Search className="w-4 h-4 shrink-0 text-ink-3" aria-hidden />
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls={`${uid}-liste`}
          aria-autocomplete="list"
          aria-activedescendant={active ? optionId(active) : undefined}
          aria-label="Rechercher une page ou une commande"
          placeholder="Aller à une page, changer de thème…"
          value={query}
          onChange={e => { setQuery(e.target.value); setActiveId(null); }}
          onKeyDown={onKeyDown}
          autoComplete="off"
          spellCheck={false}
          className="flex-1 min-w-0 h-12 bg-transparent text-base sm:text-sm text-ink placeholder:text-ink-2 outline-none"
        />
      </div>

      <div ref={listRef} id={`${uid}-liste`} role="listbox" aria-label="Commandes" className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-1.5">
        {groups.map(group => {
          const headingId = `${uid}-${group.group.replace(/[^a-zA-Z0-9]/g, '')}`;
          return (
            <div key={group.group} role="group" aria-labelledby={headingId} className="py-1">
              <div id={headingId} className="px-2 pt-1 pb-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-ink-2">{group.group}</div>
              {group.commands.map(c => {
                const Icon = c.icon;
                const on = c.id === active?.id;
                return (
                  <div
                    key={c.id}
                    id={optionId(c)}
                    role="option"
                    aria-selected={on}
                    aria-current={c.current ? 'page' : undefined}
                    onPointerDown={e => e.preventDefault()}
                    onPointerMove={() => { if (!on) setActiveId(c.id); }}
                    onClick={() => onRun(c)}
                    className={`relative flex items-center gap-3 min-h-11 sm:min-h-10 px-2 rounded-md cursor-pointer text-sm ${on ? 'bg-raised text-ink' : 'text-ink-2'}`}
                  >
                    {on && <span className="absolute left-0 top-2 bottom-2 w-0.5 rounded-r bg-accent" aria-hidden />}
                    <Icon className={`w-[18px] h-[18px] shrink-0 ${on ? 'text-ink' : 'text-ink-3'}`} strokeWidth={1.75} aria-hidden />
                    <span className="flex-1 min-w-0 truncate">{c.label}</span>
                    {c.locked && <Lock className="w-3.5 h-3.5 shrink-0 text-ink-3" aria-hidden />}
                    {c.hint && <span className="shrink-0 max-w-[45%] truncate text-xs text-ink-2">{c.locked && <span className="sr-only">Verrouillée, </span>}{c.hint}</span>}
                  </div>
                );
              })}
            </div>
          );
        })}
        {count === 0 && (
          <p className="px-3 py-8 text-center text-sm text-ink-2">
            Aucune page ni commande ne correspond à « {query.trim()} ».
          </p>
        )}
      </div>

      <div className="shrink-0 hidden sm:flex items-center gap-4 px-3 h-9 border-t border-line-strong text-xs text-ink-2">
        <span className="inline-flex items-center gap-1.5"><kbd className="sv-kbd">↑</kbd><kbd className="sv-kbd">↓</kbd> parcourir</span>
        <span className="inline-flex items-center gap-1.5"><kbd className="sv-kbd"><CornerDownLeft className="w-3 h-3" aria-hidden /><span className="sr-only">Entrée</span></kbd> ouvrir</span>
        <span className="inline-flex items-center gap-1.5"><kbd className="sv-kbd">Échap</kbd> fermer</span>
      </div>
      <span role="status" aria-live="polite" className="sr-only">
        {query.trim() ? (count === 0 ? 'Aucun résultat.' : `${count} ${count > 1 ? 'résultats' : 'résultat'}.`) : ''}
      </span>
    </div>
  );
};

export const CommandPalette: React.FC<CommandPaletteProps> = ({ open, commands, onRun, onClose, id }) => {
  const ref = useRef<HTMLDialogElement>(null);
  const uid = useId().replace(/:/g, '');

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal?.();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      id={id}
      aria-label="Palette de commandes"
      onClose={onClose}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      className="sv-palette fixed inset-x-0 top-[10vh] bottom-auto mx-auto my-0 w-[min(36rem,calc(100vw-2rem))] max-w-none p-0 bg-overlay text-ink-2 border border-line-strong rounded-lg backdrop:bg-canvas/70"
    >
      {open && <CommandPaletteBody commands={commands} onRun={onRun} uid={uid} />}
    </dialog>
  );
};
