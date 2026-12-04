/**
 * Tessera - cadre des pages de connexion et de compte (bundle public login.html)
 *
 * Identité : logo horizontal Tessera (master, jamais redessiné), descripteur de la marque, titre de page en
 * Newsreader ; le titre de l'onglet suit la page. Champs, messages et boutons viennent de `components/ui`
 * (`Field`, `Notice`, `Button`) : ce fichier ne garde que le cadre, le bouton d'envoi et les liens.
 *
 * `size` : `form` (un formulaire centré, 24 rem) ou `page` (page du compte, sections empilées, 40 rem).
 */

import React, { useEffect, useId } from 'react';
import { TesseraLogo } from '../../brand/TesseraLogo';
import { Button } from '../../ui/Button';
import { documentTitle } from './accountView';

export const AuthShell: React.FC<{
  title: string;
  titleId: string;
  /** Phrase sous le titre : à quoi sert la page */
  intro?: React.ReactNode;
  size?: 'form' | 'page';
  /** Page du compte : action placée à droite du titre */
  action?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}> = ({ title, titleId, intro, size = 'form', action, children, footer }) => {
  useEffect(() => { document.title = documentTitle(title); }, [title]);
  const heading = (
    <>
      <h1 id={titleId} className="font-serif text-[22px] leading-7 font-medium text-ink tracking-[-0.01em]">{title}</h1>
      {intro && <p className="mt-1.5 text-[13px] leading-relaxed text-ink-3">{intro}</p>}
    </>
  );
  return (
    <div className="fixed inset-0 overflow-y-auto bg-canvas" data-auth-shell={size}>
      <main className={`min-h-full flex flex-col items-center px-4 py-10 ${size === 'form' ? 'justify-center' : ''}`}>
        <div className={`w-full ${size === 'form' ? 'max-w-[24rem]' : 'max-w-[40rem]'}`}>
          <div className="flex flex-col items-center text-center mb-8">
            <TesseraLogo variant="horizontal" size={32} />
            <p className="mt-2.5 text-xs text-ink-3">Football intelligence</p>
          </div>
          {size === 'form' ? (
            <section className="sv-panel p-5 sm:p-6" aria-labelledby={titleId}>
              <div className="mb-5">{heading}</div>
              {children}
            </section>
          ) : (
            <>
              <div className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
                <div className="min-w-0">{heading}</div>
                {action}
              </div>
              {children}
            </>
          )}
          {footer && <div className="mt-5 flex flex-col items-center gap-1 text-center text-[13px] text-ink-3">{footer}</div>}
        </div>
      </main>
    </div>
  );
};

/** Section titrée de la page du compte */
export const AccountSection: React.FC<{ title: string; aside?: React.ReactNode; children: React.ReactNode }> = ({ title, aside, children }) => {
  const id = useId();
  return (
    <section className="sv-panel p-5 sm:p-6" aria-labelledby={id}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h2 id={id} className="text-[15px] font-semibold text-ink">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
};

/** Bouton d'envoi d'un formulaire : reste focalisable pendant l'attente, qui est aussi annoncée */
export const Submit: React.FC<{ busy: boolean; label: string; busyLabel: string; variant?: 'primary' | 'secondary'; wide?: boolean }> = ({ busy, label, busyLabel, variant = 'primary', wide = true }) => (
  <>
    <Button type="submit" variant={variant} loading={busy} loadingLabel={busyLabel} className={`h-10 text-[14px] ${wide ? 'w-full' : 'w-full sm:w-auto'}`}>{label}</Button>
    <p role="status" className="sr-only">{busy ? busyLabel : ''}</p>
  </>
);

/**
 * Lien : toujours souligné (la couleur ne le distingue pas seule). `block` : lien seul sur sa ligne, cible d'au
 * moins 24 px de haut ; sans `block`, lien dans une phrase.
 */
export const Link: React.FC<{ href: string; block?: boolean; children: React.ReactNode }> = ({ href, block = false, children }) => (
  <a href={href} className={`text-accent hover:text-accent-strong underline underline-offset-2 rounded-sm ${block ? 'inline-flex items-center min-h-6 px-1' : ''}`}>{children}</a>
);
