/**
 * Tessera - coque de l'application : barre latérale, en-tête, tiroir de navigation, zone de contenu
 *
 * - À partir de 1 024 px : barre latérale de 240 px, réductible en rail de 64 px (préférence gardée par compte).
 * - De 768 à 1 023 px : rail de 64 px ; le bouton de menu ouvre le tiroir, qui porte les libellés.
 * - Sous 768 px : pas de barre latérale, le tiroir est la navigation.
 * L'architecture (groupes, entrées, fil d'Ariane) vient de components/shell/navigation.ts. La coque n'accorde
 * aucun droit : rôle et offre viennent de la session vérifiée par le serveur (services/authService).
 *
 * Palette de commandes (Ctrl+K, ⌘K, ou le bouton « Aller à ») : pages visibles pour le rôle, compte, thème, barre
 * latérale, déconnexion ; aucune recherche de données. Après une navigation par le tiroir, la palette ou le fil
 * d'Ariane, le focus passe au contenu ; chaque changement de page met à jour le titre de l'onglet et est annoncé.
 */
import React, { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Menu, Search, X } from 'lucide-react';
import { ACCOUNT_PATH, logout, useAuth } from '../services/authService';
import { can } from '../services/entitlements';
import { getWatchlist, WATCHLIST_EVENT } from '../services/storageService';
import { getSeasonLabel } from '../types';
import { useTheme } from '../hooks/useTheme';
import { TesseraLogo } from './brand/TesseraLogo';
import { CommandPalette } from './shell/CommandPalette';
import { buildCommands, Command, isPaletteShortcut, pushRecent, shortcutLabel } from './shell/commands';
import { NavDrawer } from './shell/NavDrawer';
import { breadcrumb, documentTitle, pageTitle, visibleGroups } from './shell/navigation';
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
const PALETTE_ID = 'tessera-palette';

/** Pages consultées dans cet onglet (mémoire seulement, rien n'est écrit) : groupe « Récentes » de la palette */
let recentViews: string[] = [];

const Layout: React.FC<LayoutProps> = ({ children, onNavigate, currentView, globalSeason, setGlobalSeason, seasonOptions = [], hasData }) => {
  const auth = useAuth();
  const [watchlistCount, setWatchlistCount] = useState(0);
  const [collapsed, setCollapsed] = useState(() => readSidebarCollapsed());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);

  const { theme, toggleTheme } = useTheme();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [shortcut, setShortcut] = useState('Ctrl K');
  const [announce, setAnnounce] = useState('');
  const paletteButton = useRef<HTMLButtonElement>(null);
  /** Élément qui avait le focus à l'ouverture de la palette : il le reprend si rien n'a été ouvert */
  const paletteReturn = useRef<HTMLElement | null>(null);
  /** Une navigation par le tiroir, la palette ou le fil d'Ariane envoie le focus au contenu */
  const focusContent = useRef(false);
  const firstView = useRef(true);

  // Compteur de la liste de suivi : relu à chaque écriture (cet onglet ou un autre) et au changement de compte
  useEffect(() => {
    const updateCount = () => setWatchlistCount(getWatchlist().length);
    updateCount();
    window.addEventListener(WATCHLIST_EVENT, updateCount);
    window.addEventListener('storage', updateCount);
    return () => {
      window.removeEventListener(WATCHLIST_EVENT, updateCount);
      window.removeEventListener('storage', updateCount);
    };
  }, [auth.storageNamespace]);

  // Raccourci affiché selon la plateforme (lu après le premier rendu : le rendu statique garde « Ctrl K »)
  useEffect(() => { if (typeof navigator !== 'undefined') setShortcut(shortcutLabel(navigator.platform || navigator.userAgent)); }, []);

  // Changement de page : titre de l'onglet, page récente, annonce (pas au premier affichage)
  useEffect(() => {
    document.title = documentTitle(auth.role, currentView);
    recentViews = pushRecent(recentViews, currentView);
    if (firstView.current) { firstView.current = false; return; }
    const title = pageTitle(auth.role, currentView);
    setAnnounce(title ? `Page : ${title}` : '');
  }, [currentView, auth.role]);

  // Focus au contenu après une navigation qui a fermé le tiroir ou la palette (après leur propre retour du focus)
  useEffect(() => {
    if (!focusContent.current || drawerOpen || paletteOpen) return;
    focusContent.current = false;
    document.getElementById(CONTENT_ID)?.focus({ preventScroll: true });
  }, [currentView, drawerOpen, paletteOpen]);

  const openPalette = useCallback(() => {
    paletteReturn.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setDrawerOpen(false);
    setPaletteOpen(true);
  }, []);
  const closePalette = useCallback(() => {
    setPaletteOpen(false);
    if (focusContent.current) return;
    const target = paletteReturn.current;
    // La boîte de dialogue rend déjà le focus ; ceci couvre un élément sorti de la page entre-temps
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      (target?.isConnected ? target : paletteButton.current)?.focus();
    });
  }, []);

  // Ctrl+K, ⌘K : ouvre (ou referme) la palette, de partout dans l'application
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isPaletteShortcut(e)) return;
      e.preventDefault();
      if (paletteOpen) closePalette(); else openPalette();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [paletteOpen, openPalette, closePalette]);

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
  const navigateFromDrawer = useCallback((view: string) => { focusContent.current = true; setDrawerOpen(false); onNavigate(view); }, [onNavigate]);
  const navigateFromCrumb = useCallback((view: string) => { focusContent.current = true; onNavigate(view); }, [onNavigate]);

  const signedIn = !!auth.user && !auth.open;
  const commands = useMemo(() => {
    if (!paletteOpen) return [];
    const desktop = typeof window.matchMedia === 'function' && window.matchMedia(DESKTOP_QUERY).matches;
    return buildCommands({
      groups: visibleGroups(auth.role),
      currentView,
      can: f => can(f, auth.entitlements),
      upgradeLabel: auth.entitlements?.upgrade.label,
      pending: auth.entitlements?.pending,
      accountHref: signedIn && auth.provider === 'supabase' ? ACCOUNT_PATH : null,
      signedIn,
      theme,
      sidebarCollapsed: desktop ? collapsed : null,
      recent: recentViews,
    });
  }, [paletteOpen, auth, signedIn, currentView, theme, collapsed]);

  const runCommand = useCallback((command: Command) => {
    const action = command.action;
    if (action.kind === 'view') focusContent.current = true;
    setPaletteOpen(false);
    switch (action.kind) {
      case 'view': onNavigate(action.view); break;
      case 'href': window.location.assign(action.href); break;
      case 'theme': toggleTheme(); closePalette(); break;
      case 'sidebar': toggleCollapsed(); closePalette(); break;
      case 'logout': void logout(); break;
      default:
    }
  }, [onNavigate, toggleTheme, toggleCollapsed, closePalette]);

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
                      <button type="button" onClick={() => navigateFromCrumb(crumb.view!)} className="text-ink-3 hover:text-ink rounded-sm transition-colors duration-fast">{crumb.label}</button>
                    ) : (
                      <span className="text-ink-3">{crumb.label}</span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>

          {/* Palette de commandes : bouton visible en plus du raccourci (le raccourci seul ne se découvre pas). Sous
              640 px, le tiroir porte déjà toutes les destinations et l'en-tête garde sa place pour le titre de la page ;
              le raccourci reste actif (clavier externe). */}
          <button ref={paletteButton} type="button" onClick={openPalette}
            aria-haspopup="dialog" aria-expanded={paletteOpen} aria-controls={PALETTE_ID} aria-keyshortcuts="Control+K Meta+K"
            aria-label="Aller à une page ou une commande" data-shell="palette"
            className="hidden sm:inline-flex items-center justify-center gap-2 h-8 px-2.5 shrink-0 rounded-md border border-line-strong text-sm text-ink-2 hover:text-ink hover:bg-raised/60 hover:border-line-control transition-colors duration-fast">
            <Search className="w-4 h-4 shrink-0" strokeWidth={1.75} aria-hidden />
            <span aria-hidden>Aller à…</span>
            <kbd className="sv-kbd hidden md:inline-flex" aria-hidden>{shortcut}</kbd>
          </button>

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

        <span role="status" aria-live="polite" className="sr-only" data-shell="announce">{announce}</span>
        <main id={CONTENT_ID} tabIndex={-1} className="flex-1 min-h-0 flex flex-col outline-none">
          <div className="flex-1 overflow-y-auto">
            {children}
          </div>
        </main>
      </div>

      <CommandPalette id={PALETTE_ID} open={paletteOpen} commands={commands} onRun={runCommand} onClose={closePalette} />
    </div>
  );
};

export default Layout;
