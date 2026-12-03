/**
 * Tessera - contenu de la navigation (marque, groupes, compte), partagé par la barre latérale et le tiroir
 *
 * `mode` fixe la densité, toujours par des classes écrites en toutes lettres (Tailwind ne garde que celles-là) :
 * - `drawer` : tiroir des petits écrans, libellés visibles, cibles de 44 px ;
 * - `auto` : barre latérale développée, qui devient un rail d'icônes de 64 px entre 768 et 1 023 px ;
 * - `rail` : barre latérale réduite par l'utilisateur, rail d'icônes à toutes les largeurs.
 * En rail, le libellé reste dans le nom accessible du bouton ; il apparaît au survol (title) et au focus clavier.
 * Le conteneur (barre latérale ou tiroir) défile en entier : sur un écran bas ou à fort zoom, le compte et le thème
 * ne prennent pas la place des entrées. La marque reste en haut.
 */
import React, { useState } from 'react';
import { CircleUserRound, LogOut, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { ACCOUNT_PATH, displayName, logout, SessionState } from '../../services/authService';
import { TesseraLogo } from '../brand/TesseraLogo';
import { ThemeToggle } from '../ui/ThemeToggle';
import { isActive, NavGroup } from './navigation';

export type NavMode = 'drawer' | 'auto' | 'rail';

/** Libellé à côté d'une icône : visible, ou gardé pour les lecteurs d'écran seulement */
const LABEL: Record<NavMode, string> = {
  drawer: 'truncate',
  auto: 'sr-only lg:not-sr-only lg:truncate',
  rail: 'sr-only',
};
/** Élément visible seulement quand les libellés le sont */
const WIDE_ONLY: Record<NavMode, string> = { drawer: '', auto: 'hidden lg:block', rail: 'hidden' };
const WIDE_ONLY_FLEX: Record<NavMode, string> = { drawer: 'flex', auto: 'hidden lg:flex', rail: 'hidden' };
/** Élément visible seulement en rail */
const RAIL_ONLY: Record<NavMode, string> = { drawer: 'hidden', auto: 'lg:hidden', rail: '' };
const ROW: Record<NavMode, string> = {
  drawer: 'h-11 justify-start px-3 text-sm',
  auto: 'h-10 lg:h-9 justify-center lg:justify-start px-3 text-sm',
  rail: 'h-10 justify-center px-3 text-sm',
};
const ROW_BASE = 'relative w-full flex items-center gap-3 rounded-md transition-colors duration-fast';
const ROW_IDLE = 'text-ink-2 hover:bg-raised/60 hover:text-ink';
const ROW_ACTIVE = 'bg-raised text-ink font-medium';

/** Rôle ou offre du compte, d'après la session vérifiée par le serveur ; null si rien à afficher */
export function accountStatus(auth: Pick<SessionState, 'role' | 'entitlements'>): string | null {
  if (auth.role === 'owner') return 'Propriétaire';
  return auth.entitlements ? `Offre ${auth.entitlements.label}` : null;
}

interface ShellNavProps {
  mode: NavMode;
  groups: readonly NavGroup[];
  currentView: string;
  onNavigate: (view: string) => void;
  watchlistCount: number;
  auth: SessionState;
  /** Bouton de réduction de la barre latérale (absent du tiroir) */
  collapse?: { collapsed: boolean; onToggle: () => void; controls: string };
  /** Emplacement d'en-tête à droite de la marque (bouton de fermeture du tiroir) */
  headerAction?: React.ReactNode;
  idPrefix: string;
}

export const ShellNav: React.FC<ShellNavProps> = ({ mode, groups, currentView, onNavigate, watchlistCount, auth, collapse, headerAction, idPrefix }) => {
  // Libellé montré à côté du rail au focus clavier (le survol a déjà l'infobulle du navigateur)
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const showTip = (e: React.FocusEvent<HTMLElement>, label: string) => {
    const el = e.currentTarget, r = el.getBoundingClientRect();
    if (r.width > 96 || !el.matches(':focus-visible')) return;
    setTip({ label, top: r.top + r.height / 2, left: r.right + 8 });
  };
  const hideTip = () => setTip(null);
  const signedIn = !!auth.user && !auth.open;
  const status = accountStatus(auth);
  const row = `${ROW_BASE} ${ROW[mode]}`;

  return (
    <>
      <div className={`sticky top-0 z-10 h-12 shrink-0 flex items-center gap-2 bg-surface border-b border-line ${mode === 'drawer' ? 'justify-between pl-4 pr-1.5' : mode === 'auto' ? 'justify-center lg:justify-start lg:px-4' : 'justify-center'}`}>
        <TesseraLogo variant="horizontal" size={22} className={WIDE_ONLY[mode]} />
        <TesseraLogo variant="symbol" size={22} className={RAIL_ONLY[mode]} />
        {headerAction}
      </div>

      <nav className="shrink-0 py-3 px-2" aria-label="Navigation principale">
        {groups.map((group, index) => {
          const headingId = `${idPrefix}-${group.id}`;
          return (
            <div key={group.id} role="group" aria-labelledby={headingId} className={index > 0 ? 'mt-4' : ''}>
              <div id={headingId} className={`px-3 mb-1 text-xs font-semibold uppercase tracking-[0.08em] text-ink-3 ${WIDE_ONLY[mode]}`}>{group.label}</div>
              {index > 0 && <div className={`mx-3 mb-3 border-t border-line ${RAIL_ONLY[mode]}`} aria-hidden />}
              <ul className="space-y-0.5">
                {group.items.map(item => {
                  const active = isActive(item, currentView);
                  const Icon = item.icon;
                  const count = item.view === 'WATCHLIST' && watchlistCount > 0 ? watchlistCount : 0;
                  return (
                    <li key={item.view}>
                      <button
                        type="button"
                        onClick={() => onNavigate(item.view)}
                        onFocus={e => showTip(e, item.label)}
                        onBlur={hideTip}
                        title={item.label}
                        aria-current={active ? 'page' : undefined}
                        className={`${row} ${active ? ROW_ACTIVE : ROW_IDLE}`}
                      >
                        {active && <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-accent" aria-hidden />}
                        <span className="relative shrink-0">
                          <Icon className={`w-[18px] h-[18px] ${active ? 'text-accent' : ''}`} aria-hidden />
                          {count > 0 && <span className={`absolute -top-1 -right-1 w-2 h-2 rounded-full bg-accent ring-2 ring-surface ${RAIL_ONLY[mode]}`} aria-hidden />}
                        </span>
                        <span className={LABEL[mode]}>{item.label}</span>
                        {count > 0 && (
                          <span className={`ml-auto text-xs num text-ink-2 ${WIDE_ONLY[mode]}`}>
                            {count}<span className="sr-only"> {count > 1 ? 'joueurs suivis' : 'joueur suivi'}</span>
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="mt-auto shrink-0 p-2 border-t border-line space-y-0.5">
        <ThemeToggle className={`${row} ${ROW_IDLE}`} labelClassName={LABEL[mode]} iconClassName="w-[18px] h-[18px] shrink-0" />
        {collapse && (
          <button type="button" onClick={collapse.onToggle} aria-expanded={!collapse.collapsed} aria-controls={collapse.controls}
            title={collapse.collapsed ? 'Développer la navigation' : 'Réduire la navigation'}
            className={`${ROW_BASE} h-9 justify-start px-3 text-sm ${ROW_IDLE} hidden lg:flex ${collapse.collapsed ? '!justify-center' : ''}`}>
            {collapse.collapsed ? <PanelLeftOpen className="w-[18px] h-[18px] shrink-0" aria-hidden /> : <PanelLeftClose className="w-[18px] h-[18px] shrink-0" aria-hidden />}
            <span className={collapse.collapsed ? 'sr-only' : 'truncate'}>{collapse.collapsed ? 'Développer la navigation' : 'Réduire la navigation'}</span>
          </button>
        )}

        {/* Session privée : compte et déconnexion (absents en mode local ouvert) */}
        {signedIn && (
          <div className="!mt-2 pt-2 border-t border-line space-y-0.5" data-shell="account">
            {auth.provider === 'supabase' ? (
              // Compte Supabase : le nom mène à la page du compte (profil, offre, mot de passe)
              <a href={ACCOUNT_PATH} title={status ? `Mon compte · ${status}` : 'Mon compte'} onFocus={e => showTip(e, 'Mon compte')} onBlur={hideTip}
                className={`${row} !h-auto min-h-10 py-1.5 ${ROW_IDLE}`}>
                <CircleUserRound className="w-[18px] h-[18px] shrink-0" aria-hidden />
                <span className={`min-w-0 text-left ${LABEL[mode]}`}>
                  <span className="sr-only">Mon compte : </span>
                  <span className="block truncate text-ink">{displayName(auth.user)}</span>
                  {status && <span className="block truncate text-xs text-ink-3">{status}</span>}
                </span>
              </a>
            ) : (
              <div className={`min-w-0 items-center gap-3 px-3 py-1.5 text-sm ${WIDE_ONLY_FLEX[mode]}`}>
                <CircleUserRound className="w-[18px] h-[18px] shrink-0 text-ink-3" aria-hidden />
                <span className="min-w-0">
                  <span className="block truncate text-ink">{displayName(auth.user)}</span>
                  {status && <span className="block truncate text-xs text-ink-3">{status}</span>}
                </span>
              </div>
            )}
            <button type="button" onClick={() => void logout()} title="Se déconnecter" onFocus={e => showTip(e, 'Se déconnecter')} onBlur={hideTip}
              className={`${row} ${ROW_IDLE}`}>
              <LogOut className="w-[18px] h-[18px] shrink-0" aria-hidden />
              <span className={LABEL[mode]}>Se déconnecter</span>
            </button>
          </div>
        )}
      </div>

      {tip && <div className="sv-tooltip fixed z-50 -translate-y-1/2 pointer-events-none whitespace-nowrap" style={{ top: tip.top, left: tip.left }} aria-hidden>{tip.label}</div>}
    </>
  );
};
