/**
 * Tessera - coque de l'application : barre latérale, en-tête, tiroir de navigation, zone de contenu
 *
 * - À partir de 1 024 px : barre latérale de 240 px, réductible en rail de 64 px (préférence gardée par compte).
 * - De 768 à 1 023 px : rail de 64 px ; le bouton de menu ouvre le tiroir, qui porte les libellés.
 * - Sous 768 px : pas de barre latérale, le tiroir est la navigation.
 * L'architecture (groupes, entrées, fil d'Ariane) vient de components/shell/navigation.ts. La coque n'accorde
 * aucun droit : rôle et offre viennent de la session vérifiée par le serveur (services/authService).
 */
import React, { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, Menu, X } from 'lucide-react';
import { ACCOUNT_PATH, useAuth } from '../services/authService';
import { getWatchlist } from '../services/storageService';
import { getSeasonLabel } from '../types';
import { TesseraLogo } from './brand/TesseraLogo';
import { NavDrawer } from './shell/NavDrawer';
import { breadcrumb, visibleGroups } from './shell/navigation';
import { DESKTOP_QUERY, readSidebarCollapsed, writeSidebarCollapsed } from './shell/shellState';
import { ShellNav } from './shell/ShellNav';

interface LayoutProps {
  children: ReactNode;
  onNavigate: (view: string) => void;
  currentView: string;
  globalSeason?: string;
  setGlobalSeason?: (season: string) => void;
  seasonOptions?: string[];
  hasData?: boolean;
}

const SIDEBAR_ID = 'tessera-sidebar';
const DRAWER_ID = 'tessera-drawer';
const CONTENT_ID = 'contenu';

const Layout: React.FC<LayoutProps> = ({ children, onNavigate, currentView, globalSeason, setGlobalSeason, seasonOptions = [], hasData }) => {
  const auth = useAuth();
  const [watchlistCount, setWatchlistCount] = useState(0);
  const [collapsed, setCollapsed] = useState(() => readSidebarCollapsed());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  // Update watchlist count when view changes or periodically
  useEffect(() => {
    const updateCount = () => {
      setWatchlistCount(getWatchlist().length);
    };
    updateCount();

    // Listen for storage events to update count
    const handleStorage = () => updateCount();
    window.addEventListener('storage', handleStorage);

    // Also check when switching views
    const interval = setInterval(updateCount, 2000);

    return () => {
      window.removeEventListener('storage', handleStorage);
      clearInterval(interval);
    };
  }, [currentView]);

  // Le tiroir n'existe que sous 1 024 px : il se ferme si la fenêtre s'élargit
  useEffect(() => {
    if (!drawerOpen || typeof window.matchMedia !== 'function') return;
    const wide = window.matchMedia(DESKTOP_QUERY);
    const close = () => { if (wide.matches) setDrawerOpen(false); };
    wide.addEventListener('change', close);
    return () => wide.removeEventListener('change', close);
  }, [drawerOpen]);

  const toggleCollapsed = useCallback(() => {
    setCollapsed(value => { writeSidebarCollapsed(!value); return !value; });
  }, []);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const navigateFromDrawer = useCallback((view: string) => { setDrawerOpen(false); onNavigate(view); }, [onNavigate]);

  const groups = visibleGroups(auth.role);
  const crumbs = breadcrumb(auth.role, currentView);
  // Offre du compte client (jamais pour le propriétaire, qui n'est pas une offre) : lue dans la session du serveur
  const plan = auth.user && !auth.open && auth.role !== 'owner' && auth.entitlements ? auth.entitlements.label : null;

  return (
    <div className="flex h-screen h-dvh bg-canvas text-ink-2 overflow-hidden">
      <a href={`#${CONTENT_ID}`} className="sr-only focus:not-sr-only focus:fixed focus:z-50 focus:top-2 focus:left-2 focus:px-3 focus:py-2 focus:rounded-md focus:bg-overlay focus:text-ink focus:text-sm">Aller au contenu</a>

      {/* Barre latérale : absente sous 768 px, rail d'icônes de 768 à 1 023 px ou quand elle est réduite */}
      <aside id={SIDEBAR_ID} data-collapsed={collapsed ? 'true' : 'false'}
        className={`hidden md:flex shrink-0 flex-col overflow-y-auto overscroll-contain bg-surface border-r border-line w-16 ${collapsed ? '' : 'lg:w-60'}`}>
        <ShellNav
          mode={collapsed ? 'rail' : 'auto'}
          idPrefix="nav"
          groups={groups}
          currentView={currentView}
          onNavigate={onNavigate}
          watchlistCount={watchlistCount}
          auth={auth}
          collapse={{ collapsed, onToggle: toggleCollapsed, controls: SIDEBAR_ID }}
        />
      </aside>

      <NavDrawer id={DRAWER_ID} open={drawerOpen} onClose={closeDrawer} triggerRef={menuButton}>
        <ShellNav
          mode="drawer"
          idPrefix="tiroir"
          groups={groups}
          currentView={currentView}
          onNavigate={navigateFromDrawer}
          watchlistCount={watchlistCount}
          auth={auth}
          headerAction={(
            <button type="button" onClick={closeDrawer} className="inline-flex items-center justify-center w-11 h-11 rounded-md text-ink-2 hover:text-ink hover:bg-raised/60 transition-colors duration-fast" aria-label="Fermer le menu">
              <X className="w-5 h-5" aria-hidden />
            </button>
          )}
        />
      </NavDrawer>

      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden relative">
        <header className="h-12 shrink-0 bg-canvas border-b border-line flex items-center gap-2 sm:gap-3 pl-1 pr-3 lg:px-5 z-10">
          <button ref={menuButton} type="button" onClick={() => setDrawerOpen(true)}
            aria-haspopup="dialog" aria-expanded={drawerOpen} aria-controls={DRAWER_ID} aria-label="Ouvrir le menu"
            className="lg:hidden inline-flex items-center justify-center w-11 h-11 shrink-0 rounded-md text-ink-2 hover:text-ink hover:bg-raised/60 transition-colors duration-fast">
            <Menu className="w-5 h-5" aria-hidden />
          </button>
          {/* Sans barre latérale (sous 768 px), la marque reste dans l'en-tête ; sous 360 px elle laisse la place au titre */}
          <TesseraLogo variant="symbol" size={20} className="hidden min-[360px]:block md:hidden shrink-0" />

          <nav className="flex-1 min-w-0 text-sm" aria-label="Fil d'Ariane">
            <ol className="flex items-center gap-1.5 min-w-0">
              {crumbs.map((crumb, index) => {
                const last = index === crumbs.length - 1;
                return (
                  <li key={crumb.label} className={`items-center gap-1.5 min-w-0 ${last ? 'flex' : 'hidden sm:flex shrink-0'}`}>
                    {index > 0 && <ChevronRight className="hidden sm:block w-3.5 h-3.5 text-ink-3 shrink-0" aria-hidden />}
                    {last ? (
                      <span className="text-ink font-medium truncate" aria-current="page">{crumb.label}</span>
                    ) : crumb.view ? (
                      <button type="button" onClick={() => onNavigate(crumb.view!)} className="text-ink-3 hover:text-ink rounded-sm transition-colors duration-fast">{crumb.label}</button>
                    ) : (
                      <span className="text-ink-3">{crumb.label}</span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>

          {/* Saison analysée, partagée par toutes les vues */}
          {hasData && setGlobalSeason && (
            <label className="flex items-center gap-2 shrink-0">
              <span className="hidden sm:inline text-xs font-semibold uppercase tracking-[0.08em] text-ink-3">Saison</span>
              <select
                value={globalSeason}
                onChange={(e) => setGlobalSeason(e.target.value)}
                className="sv-select sv-select-sm font-medium"
                aria-label="Saison analysée"
              >
                {seasonOptions.map(season => (
                  <option key={season} value={season}>
                    {season === 'All' ? 'Toutes les saisons' : getSeasonLabel(season)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {plan && (
            auth.provider === 'supabase'
              ? <a href={ACCOUNT_PATH} title="Mon compte" className="hidden sm:inline-flex items-center h-7 px-2 shrink-0 rounded-md border border-line-strong text-xs font-medium text-ink-2 hover:text-ink hover:border-line-control transition-colors duration-fast" data-shell="plan">Offre {plan}</a>
              : <span className="hidden sm:inline-flex items-center h-7 px-2 shrink-0 rounded-md border border-line-strong text-xs font-medium text-ink-2" data-shell="plan">Offre {plan}</span>
          )}
        </header>

        <main id={CONTENT_ID} tabIndex={-1} className="flex-1 min-h-0 flex flex-col outline-none">
          <div className="flex-1 overflow-y-auto">
            {children}
          </div>
        </main>
      </div>
    </div>
  );
};

export default Layout;
