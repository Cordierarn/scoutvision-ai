/**
 * Tessera - contenu de la navigation (marque, groupes, compte), partagé par la barre latérale et le tiroir
 *
 * `mode` fixe la densité, toujours par des classes écrites en toutes lettres (Tailwind ne garde que celles-là) :
 * - `drawer` : tiroir des petits écrans, libellés visibles, cibles de 44 px ;
 * - `auto` : barre latérale développée, qui devient un rail d'icônes de 64 px entre 768 et 1 023 px ;
 * - `rail` : barre latérale réduite par l'utilisateur, rail d'icônes à toutes les largeurs.
 * En rail, le libellé reste dans le nom accessible du bouton ; une infobulle le montre au survol et au focus clavier.
 * Le conteneur (barre latérale ou tiroir) défile en entier : sur un écran bas ou à fort zoom, le compte ne prend pas
 * la place des entrées. La marque reste en haut.
 *
 * L'entrée active ne repose pas sur la seule couleur : fond, graisse du libellé, trait d'icône plus épais, filet à
 * gauche et `aria-current="page"`. Une entrée hors de l'offre porte un cadenas et le dit aux lecteurs d'écran ; elle
 * reste ouvrable (la page explique ce qui manque) et le serveur ne remet pas ses données.
 */
import React, { useState } from 'react';
import { Lock, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { SessionState } from '../../services/authService';
import { can } from '../../services/entitlements';
import { TesseraLogo } from '../brand/TesseraLogo';
import { DATA_SOURCE_SHORT } from '../../utils/dataAttribution';
import { ThemeToggle } from '../ui/ThemeToggle';
import { AccountMenu, TipHandlers } from './AccountMenu';
import { isActive, isLocked, lockedHint, NavGroup } from './navigation';

export { accountStatus } from './AccountMenu';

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
const MENU_LABELS = { drawer: 'visible', auto: 'auto', rail: 'hidden' } as const;
const ROW_BASE = 'relative w-full flex items-center gap-3 rounded-md transition-colors duration-fast';
const ROW_IDLE = 'text-ink-2 hover:bg-raised/60 hover:text-ink';
const ROW_ACTIVE = 'bg-raised text-ink font-medium';
/** Trait des icônes : plus épais pour l'entrée active (repère qui ne dépend pas de la couleur) */
const STROKE_IDLE = 1.75;
const STROKE_ACTIVE = 2.25;
/** Au-delà de cette largeur, le libellé est déjà visible : pas d'infobulle */
const RAIL_MAX_WIDTH = 96;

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
  // Libellé montré à droite du rail, au survol et au focus clavier (jamais quand le libellé est déjà visible)
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);
  const place = (el: HTMLElement, label: string) => {
    const r = el.getBoundingClientRect();
    if (r.width > RAIL_MAX_WIDTH) return;
    setTip({ label, top: r.top + r.height / 2, left: r.right + 8 });
  };
  const hideTip = () => setTip(null);
  const tipFor = (label: string): TipHandlers => ({
    onFocus: e => { if (e.currentTarget.matches(':focus-visible')) place(e.currentTarget, label); },
    onBlur: hideTip,
    onPointerEnter: e => { if (e.pointerType === 'mouse') place(e.currentTarget, label); },
    onPointerLeave: hideTip,
  });
  const signedIn = !!auth.user && !auth.open;
  const row = `${ROW_BASE} ${ROW[mode]}`;
  const upgrade = auth.entitlements?.upgrade.label;
  const pending = auth.entitlements?.pending;

  return (
    <>
      <div className={`sticky top-0 z-10 h-12 shrink-0 flex items-center gap-2 bg-surface border-b border-line ${mode === 'drawer' ? 'justify-between pl-4 pr-1.5' : mode === 'auto' ? 'justify-center lg:justify-start lg:px-4' : 'justify-center'}`}>
        <TesseraLogo variant="horizontal" size={22} className={WIDE_ONLY[mode]} />
        <TesseraLogo variant="symbol" size={22} className={RAIL_ONLY[mode]} />
        {headerAction}
      </div>

      <nav className="shrink-0 py-3 px-2" aria-label="Navigation principale" onScroll={hideTip}>
        {groups.map((group, index) => {
          const headingId = `${idPrefix}-${group.id}`;
          return (
            <div key={group.id} role="group" aria-labelledby={headingId} className={index > 0 ? 'mt-4' : ''}>
              <div id={headingId} className={`items-center gap-2 px-3 mb-1 text-xs font-semibold uppercase tracking-[0.08em] text-ink-3 ${WIDE_ONLY_FLEX[mode]}`}>
                {group.label}
                {group.ownerOnly && <span className="ml-auto px-1.5 rounded-sm border border-line-strong text-xs font-medium normal-case tracking-normal text-ink-2" data-shell="owner-tag">Propriétaire</span>}
              </div>
              {index > 0 && <div className={`mx-3 mb-3 border-t border-line ${RAIL_ONLY[mode]}`} aria-hidden />}
              <ul className="space-y-0.5">
                {group.items.map(item => {
                  const active = isActive(item, currentView);
                  const locked = isLocked(item, f => can(f, auth.entitlements));
                  const lockedText = lockedHint(item, upgrade, pending);
                  const Icon = item.icon;
                  const count = item.view === 'WATCHLIST' && watchlistCount > 0 ? watchlistCount : 0;
                  return (
                    <li key={item.view}>
                      <button
                        type="button"
                        data-view={item.view}
                        onClick={() => { hideTip(); onNavigate(item.view); }}
                        {...tipFor(locked ? `${item.label} · ${lockedText}` : item.label)}
                        aria-current={active ? 'page' : undefined}
                        className={`${row} ${active ? ROW_ACTIVE : ROW_IDLE}`}
                      >
                        {active && <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-r bg-accent" aria-hidden />}
                        <span className="relative shrink-0">
                          <Icon className={`w-[18px] h-[18px] ${active ? 'text-accent' : ''}`} strokeWidth={active ? STROKE_ACTIVE : STROKE_IDLE} aria-hidden />
                          {count > 0 && <span className={`absolute -top-1 -right-1 w-2 h-2 rounded-full bg-accent ring-2 ring-surface ${RAIL_ONLY[mode]}`} aria-hidden />}
                          {locked && <Lock className={`absolute -bottom-1 -right-1.5 w-3 h-3 p-px rounded-sm bg-surface text-ink-2 ${RAIL_ONLY[mode]}`} strokeWidth={2.25} aria-hidden data-shell="lock-rail" />}
                        </span>
                        <span className={LABEL[mode]} data-nav-label="">{item.label}</span>
                        {locked && (
                          <>
                            <span className="sr-only">, {lockedText}</span>
                            <Lock className={`ml-auto w-3.5 h-3.5 shrink-0 text-ink-3 ${WIDE_ONLY[mode]}`} strokeWidth={STROKE_IDLE} aria-hidden data-shell="lock" />
                          </>
                        )}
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
        <p className={`px-3 pb-1 text-xs text-ink-3 ${WIDE_ONLY[mode]}`} data-shell="attribution">{DATA_SOURCE_SHORT}</p>
        {/* Sans session (mode local ouvert), le thème reste ici ; avec une session, il est dans le menu du compte */}
        {!signedIn && <ThemeToggle className={`${row} ${ROW_IDLE}`} labelClassName={LABEL[mode]} iconClassName="w-[18px] h-[18px] shrink-0" />}
        {collapse && (
          <button type="button" onClick={() => { hideTip(); collapse.onToggle(); }} aria-expanded={!collapse.collapsed} aria-controls={collapse.controls}
            {...tipFor(collapse.collapsed ? 'Développer la navigation' : 'Réduire la navigation')}
            data-shell="collapse"
            className={`${ROW_BASE} h-9 justify-start px-3 text-sm ${ROW_IDLE} hidden lg:flex ${collapse.collapsed ? '!justify-center' : ''}`}>
            {collapse.collapsed ? <PanelLeftOpen className="w-[18px] h-[18px] shrink-0" strokeWidth={STROKE_IDLE} aria-hidden /> : <PanelLeftClose className="w-[18px] h-[18px] shrink-0" strokeWidth={STROKE_IDLE} aria-hidden />}
            <span className={collapse.collapsed ? 'sr-only' : 'truncate'}>{collapse.collapsed ? 'Développer la navigation' : 'Réduire la navigation'}</span>
          </button>
        )}

        {/* Session privée : menu du compte (absent en mode local ouvert) */}
        {signedIn && (
          <div className={collapse ? '!mt-2 pt-2 border-t border-line' : ''}>
            <AccountMenu auth={auth} labels={MENU_LABELS[mode]} tip={tipFor('Compte')} />
          </div>
        )}
      </div>

      {tip && <div className="sv-tooltip fixed z-50 -translate-y-1/2 pointer-events-none whitespace-nowrap" style={{ top: tip.top, left: tip.left }} aria-hidden>{tip.label}</div>}
    </>
  );
};
