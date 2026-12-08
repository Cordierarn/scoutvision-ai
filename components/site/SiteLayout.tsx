/**
 * Tessera - cadre des pages publiques : lien d'évitement, en-tête, navigation, pied de page
 *
 * Rendu par le serveur (renderToStaticMarkup) : aucun état React, aucun effet. Ce qui demande un script (bascule
 * de thème, recherche dans l'aide, mesure d'audience) est ajouté par site.ts sur des attributs `data-*` ; sans
 * script, la page reste complète et navigable (menu des petits écrans en <details>).
 * Phase 5D-R : MarketingShell = PublicHeader + contenu + PublicFooter. En-tête statique (jamais collé : il ne peut
 * pas masquer le focus) ; cibles principales de 44 px au moins.
 */
import React from 'react';
import { ArrowRight, Menu, Moon, Sun } from 'lucide-react';
import { TesseraLogo } from '../brand/TesseraLogo';
import { LOGO_HORIZONTAL } from '../brand/logo.generated';
import type { SiteContext } from './context';
import { SIGN_IN_PATH, SITE_DESCRIPTOR, SITE_SIGNATURE, legalRoutes, navRoutes, type SiteRoute } from './routes';
import { DATA_ATTRIBUTION } from '../../utils/dataAttribution';

const LOGO_ID = { 'on-dark': 'site-logo-on-dark', 'on-light': 'site-logo-on-light' } as const;

/** Copie du logo de l'en-tête par <use> : même géométrie, sans répéter les tracés (le mot-symbole pèse près de 3 Ko
 *  compressés par copie, et l'en-tête est trop loin du pied de page pour que la compression les partage) */
const LogoCopy: React.FC<{ tone: keyof typeof LOGO_ID; size: number }> = ({ tone, size }) => {
  const { width: w, height: h, minWidth } = LOGO_HORIZONTAL;
  const height = Math.max(size, minWidth * h / w);
  return (
    <svg xmlns="http://www.w3.org/2000/svg" data-logo="horizontal" focusable="false" role="img" aria-label="Tessera" viewBox={LOGO_HORIZONTAL.viewBox} width={height * w / h} height={height}>
      <use href={`#${LOGO_ID[tone]}`} width={w} height={h} />
    </svg>
  );
};

/** Logo dans les deux encres ; la feuille du site n'affiche que celle du thème courant. `copy` : reprend le logo de
 *  l'en-tête (rendu sur la même page) au lieu de répéter ses tracés */
export const SiteLogo: React.FC<{ size?: number; copy?: boolean }> = ({ size = 28, copy = false }) => (
  <>
    <span className="site-ink-dark inline-flex">
      {copy ? <LogoCopy tone="on-dark" size={size} /> : <TesseraLogo variant="horizontal" tone="on-dark" size={size} id={LOGO_ID['on-dark']} />}
    </span>
    <span className="site-ink-light">
      {copy ? <LogoCopy tone="on-light" size={size} /> : <TesseraLogo variant="horizontal" tone="on-light" size={size} id={LOGO_ID['on-light']} />}
    </span>
  </>
);

const NavLinks: React.FC<{ route: SiteRoute; ctx: SiteContext; className?: string }> = ({ route, ctx, className }) => (
  <ul className={className}>
    {navRoutes(ctx).map(r => (
      <li key={r.path}>
        <a href={r.path} aria-current={r.path === route.path ? 'page' : undefined} data-track="nav">{r.nav}</a>
      </li>
    ))}
  </ul>
);

export const PublicHeader: React.FC<{ route: SiteRoute; ctx: SiteContext }> = ({ route, ctx }) => (
  <header className="site-header">
    <div className="site-wrap site-header-row">
      <a href="/" className="site-home-link" aria-label="Tessera, accueil">
        <SiteLogo />
      </a>
      <nav aria-label="Navigation principale" className="site-nav hidden md:block">
        <NavLinks route={route} ctx={ctx} className="flex items-center gap-2" />
      </nav>
      <div className="flex items-center gap-2">
        {/* Pas d'attribut hidden : la feuille du site l'affiche dès le premier rendu quand theme/boot.js a posé
            data-theme, et le masque sans script ; le révéler depuis site.ts décalait l'en-tête */}
        <button type="button" data-theme-toggle="" className="sv-icon-btn site-icon-btn" aria-pressed="false" aria-label="Thème clair">
          <Sun className="site-ink-dark w-5 h-5" aria-hidden />
          <Moon className="site-ink-light w-5 h-5" aria-hidden />
        </button>
        {/* Enveloppe : la classe .site-cta fixe son propre display, qui l'emporterait sur `hidden` */}
        <span className="hidden sm:inline-flex"><a href={SIGN_IN_PATH} className="site-cta site-cta-secondary whitespace-nowrap" data-track="sign_in">Se connecter</a></span>
        <details className="site-menu md:hidden relative">
          <summary className="sv-icon-btn site-icon-btn" aria-label="Menu">
            <Menu className="w-5 h-5" aria-hidden />
          </summary>
          <nav aria-label="Navigation principale, petits écrans" className="site-nav site-nav-stack absolute right-0 top-14 z-20 w-64 rounded-lg border border-line bg-surface p-2 site-pop">
            <NavLinks route={route} ctx={ctx} className="flex flex-col" />
            <a href={SIGN_IN_PATH} className="site-nav-signin" data-track="sign_in">Se connecter</a>
          </nav>
        </details>
      </div>
    </div>
  </header>
);

export const PublicFooter: React.FC<{ ctx: SiteContext }> = ({ ctx }) => (
  <footer className="site-footer">
    <div className="site-wrap site-footer-grid">
      <div>
        {/* Logo centré sur la hauteur d'une cible de la navigation (44 px) : même axe que la première rangée de liens */}
        <div className="site-footer-brand"><SiteLogo size={24} copy /></div>
        <p className="site-note mt-1"><span lang="en">{SITE_DESCRIPTOR}</span> · <span lang="en">{SITE_SIGNATURE}</span></p>
        <p className="site-note mt-1" data-attribution>{DATA_ATTRIBUTION}</p>
      </div>
      <nav aria-label="Pages d'information" className="site-footer-nav">
        <ul>
          {navRoutes(ctx).map(r => <li key={r.path}><a className="site-link" href={r.path}>{r.nav}</a></li>)}
          {legalRoutes().map(r => <li key={r.path}><a className="site-link" href={r.path}>{r.title.replace(' · Tessera', '')}</a></li>)}
        </ul>
      </nav>
    </div>
  </footer>
);

export const MarketingShell: React.FC<{ route: SiteRoute; ctx: SiteContext; children: React.ReactNode }> = ({ route, ctx, children }) => (
  <div className="site min-h-screen flex flex-col bg-canvas text-ink-2">
    <a href="#contenu" className="site-skip site-cta site-cta-secondary bg-canvas">Aller au contenu</a>
    <PublicHeader route={route} ctx={ctx} />
    <main id="contenu" tabIndex={-1} className="flex-1 focus:outline-none">
      {route.draft && (
        <div className="site-wrap pt-8">
          <p className="site-draft rounded-lg px-4 py-3 text-[15px] text-ink" role="note">
            <strong className="font-semibold">Projet, non validé.</strong> Cette page donne la structure attendue ; son contenu doit être complété
            et validé par le responsable du service avant toute publication. Elle n'est pas indexée.
          </p>
        </div>
      )}
      {children}
    </main>
    <PublicFooter ctx={ctx} />
  </div>
);

/** Appel à l'action : un lien stylé en bouton ; `track` nomme l'événement de mesure (aucune donnée personnelle) */
export const Cta: React.FC<{ href: string; variant?: 'primary' | 'secondary'; track?: string; plan?: string; children: React.ReactNode }> = ({ href, variant = 'primary', track, plan, children }) => (
  <a href={href} className={`site-cta ${variant === 'primary' ? 'site-cta-primary' : 'site-cta-secondary'}`} data-track={track} data-plan={plan}>
    {children}{variant === 'primary' && <ArrowRight className="w-4 h-4" aria-hidden />}
  </a>
);
