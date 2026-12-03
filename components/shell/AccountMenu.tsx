/**
 * Tessera - menu du compte (bas de la barre latérale et du tiroir)
 *
 * N'affiche que ce que la session vérifiée par le serveur dit : nom, puis « Propriétaire » ou l'offre (le propriétaire
 * n'est pas une offre). Entrées : page du compte (profil, offre et abonnement, compte Supabase seulement), thème,
 * déconnexion. Aucune route ni aucun appel ajoutés : la page du compte et la déconnexion existent déjà.
 *
 * Bouton de menu selon le modèle WAI-ARIA (repris du guide « dropdown menu » de ui-pattern-atlas, MIT, et du
 * comportement des menus Radix, MIT, réécrit sans dépendance) : Entrée, Espace ou flèche bas ouvrent sur la première
 * entrée, flèche haut sur la dernière ; flèches, Début et Fin parcourent ; Échap ferme et rend le focus au bouton ;
 * Tab ou un clic ailleurs ferment. En rail, le menu s'ouvre à droite du rail, hors de la barre latérale qui défile.
 */
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronsUpDown, CircleUserRound, LogOut, Moon, Sun } from 'lucide-react';
import { ACCOUNT_PATH, displayName, logout, SessionState } from '../../services/authService';
import { useTheme } from '../../hooks/useTheme';

/** Rôle ou offre du compte, d'après la session vérifiée par le serveur ; null si rien à afficher */
export function accountStatus(auth: Pick<SessionState, 'role' | 'entitlements'>): string | null {
  if (auth.role === 'owner') return 'Propriétaire';
  return auth.entitlements ? `Offre ${auth.entitlements.label}` : null;
}

/** Initiale affichée dans le carré du compte */
export const accountInitial = (user: string | null) => (user?.trim().charAt(0) || '?').toUpperCase();

type Placement = { kind: 'above' } | { kind: 'side'; left: number; bottom: number };

/** Gestionnaires de l'infobulle du rail (fournis par la navigation) */
export interface TipHandlers {
  onFocus: (e: React.FocusEvent<HTMLElement>) => void;
  onBlur: () => void;
  onPointerEnter: (e: React.PointerEvent<HTMLElement>) => void;
  onPointerLeave: () => void;
}

interface AccountMenuProps {
  auth: SessionState;
  /** Libellés visibles (barre développée, tiroir) ; `auto` : visibles à partir de 1 024 px seulement */
  labels: 'visible' | 'auto' | 'hidden';
  /** Infobulle du rail ; elle se retire dès que le menu s'ouvre */
  tip?: TipHandlers;
  /** Ouvert au premier rendu (tests de rendu statique) */
  defaultOpen?: boolean;
}

const LABEL = { visible: 'min-w-0 flex-1 text-left', auto: 'sr-only lg:not-sr-only lg:min-w-0 lg:flex-1 lg:text-left', hidden: 'sr-only' } as const;
const WIDE = { visible: '', auto: 'hidden lg:block', hidden: 'hidden' } as const;
const ITEM = 'w-full flex items-center gap-3 min-h-10 px-3 rounded-md text-sm text-left text-ink-2 hover:bg-line-strong/50 hover:text-ink focus-visible:bg-line-strong/50 focus-visible:text-ink outline-none';

export const AccountMenu: React.FC<AccountMenuProps> = ({ auth, labels, tip, defaultOpen = false }) => {
  const uid = useId().replace(/:/g, '');
  const [open, setOpen] = useState(defaultOpen);
  const [focusFirst, setFocusFirst] = useState<'first' | 'last' | null>(null);
  const [placement, setPlacement] = useState<Placement>({ kind: 'above' });
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const { theme, toggleTheme } = useTheme();
  const status = accountStatus(auth);
  const name = displayName(auth.user);
  const light = theme === 'light';

  const items = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
  const close = (returnFocus: boolean) => { setOpen(false); if (returnFocus) buttonRef.current?.focus(); };
  const openMenu = (focus: 'first' | 'last') => { tip?.onPointerLeave(); setOpen(true); setFocusFirst(focus); };

  // Rail : le menu sort de la barre latérale (qui défile et le couperait) et s'ouvre à droite du bouton
  useLayoutEffect(() => {
    if (!open) return;
    const button = buttonRef.current;
    const r = button?.getBoundingClientRect();
    if (!button || !r) return;
    // À 8 px du bord du rail (pas du bouton), aligné sur le bas du bouton
    const edge = button.closest('aside')?.getBoundingClientRect().right ?? r.right;
    setPlacement(r.width < 100 ? { kind: 'side', left: edge + 8, bottom: Math.max(8, window.innerHeight - r.bottom) } : { kind: 'above' });
  }, [open]);

  useEffect(() => {
    if (!open || !focusFirst) return;
    const list = items();
    (focusFirst === 'first' ? list[0] : list[list.length - 1])?.focus();
    setFocusFirst(null);
  }, [open, focusFirst]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const onButtonKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); openMenu('first'); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); openMenu('last'); }
  };

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const list = items();
    const index = list.indexOf(document.activeElement as HTMLElement);
    const focusAt = (i: number) => { e.preventDefault(); list[(i + list.length) % list.length]?.focus(); };
    switch (e.key) {
      case 'ArrowDown': focusAt(index + 1); break;
      case 'ArrowUp': focusAt(index - 1); break;
      case 'Home': focusAt(0); break;
      case 'End': focusAt(list.length - 1); break;
      case 'Escape': e.preventDefault(); e.stopPropagation(); close(true); break;
      case 'Tab': setOpen(false); break;
      default:
    }
  };

  const menuPosition = placement.kind === 'side'
    ? { className: 'fixed w-64', style: { left: placement.left, bottom: placement.bottom } as React.CSSProperties }
    : { className: 'absolute left-0 right-0 bottom-full mb-1', style: undefined };

  return (
    <div ref={rootRef} className="relative" data-shell="account">
      <button
        ref={buttonRef}
        type="button"
        id={`${uid}-bouton`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `${uid}-menu` : undefined}
        onClick={() => (open ? close(false) : openMenu('first'))}
        onKeyDown={onButtonKeyDown}
        onFocus={open ? undefined : tip?.onFocus}
        onBlur={tip?.onBlur}
        onPointerEnter={open ? undefined : tip?.onPointerEnter}
        onPointerLeave={tip?.onPointerLeave}
        className={`relative w-full flex items-center gap-3 min-h-11 px-2 py-1.5 rounded-md text-sm transition-colors duration-fast ${open ? 'bg-raised text-ink' : 'text-ink-2 hover:bg-raised/60 hover:text-ink'} ${labels === 'hidden' ? 'justify-center' : labels === 'auto' ? 'justify-center lg:justify-start' : ''}`}
      >
        <span className="w-7 h-7 shrink-0 inline-flex items-center justify-center rounded-md bg-raised border border-line-strong text-xs font-semibold text-ink" aria-hidden>{accountInitial(auth.user)}</span>
        <span className={LABEL[labels]}>
          <span className="sr-only">Compte : </span>
          <span className="block truncate text-ink">{name}</span>
          {status && <span className="block truncate text-xs text-ink-3">{status}</span>}
        </span>
        <ChevronsUpDown className={`w-4 h-4 shrink-0 text-ink-3 ${WIDE[labels]}`} strokeWidth={1.75} aria-hidden />
      </button>

      {open && (
        <div
          ref={menuRef}
          id={`${uid}-menu`}
          role="menu"
          aria-labelledby={`${uid}-bouton`}
          onKeyDown={onMenuKeyDown}
          className={`sv-menu z-50 p-1 animate-fade-in ${menuPosition.className}`}
          style={menuPosition.style}
        >
          <div className="px-3 pt-2 pb-2.5 mb-1 border-b border-line-strong" aria-hidden>
            <div className="text-sm font-medium text-ink truncate">{name}</div>
            {status && <div className="text-xs text-ink-2 truncate">{status}</div>}
          </div>
          {auth.provider === 'supabase' && (
            <a role="menuitem" tabIndex={-1} href={ACCOUNT_PATH} className={ITEM}>
              <CircleUserRound className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
              <span className="min-w-0">
                <span className="block">Mon compte</span>
                <span className="block text-xs text-ink-2">Profil, offre et abonnement</span>
              </span>
            </a>
          )}
          <button role="menuitem" tabIndex={-1} type="button" onClick={() => { toggleTheme(); close(true); }} className={ITEM}>
            {light ? <Moon className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} aria-hidden /> : <Sun className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} aria-hidden />}
            {light ? 'Passer au thème sombre' : 'Passer au thème clair'}
          </button>
          <div role="separator" className="my-1 border-t border-line-strong" />
          <button role="menuitem" tabIndex={-1} type="button" onClick={() => void logout()} className={ITEM}>
            <LogOut className="w-[18px] h-[18px] shrink-0" strokeWidth={1.75} aria-hidden />
            Se déconnecter
          </button>
        </div>
      )}
    </div>
  );
};
