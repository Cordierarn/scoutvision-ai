/**
 * Tessera - structure de la fiche joueur : barre des sections, section titrée, chiffre clé, bouton de suivi
 *
 * Barre des sections : liens vers les sections de la page (pas de nouvelle route, l'adresse ne change pas). Elle
 * reste en haut de la zone de contenu ; sur téléphone elle défile dans son propre conteneur. La section visible est
 * marquée par `aria-current="location"` et un filet cuivre (indicateur de sélection). Un lien amène le focus au titre
 * de la section ; le défilement est immédiat quand l'utilisateur réduit les animations.
 */
import React, { useEffect, useState } from 'react';
import { Star } from 'lucide-react';
import { PlayerData, getPlayerSeasonId } from '../../types';
import { addToWatchlist, getWatchlist, removeFromWatchlist, WATCHLIST_EVENT } from '../../services/storageService';
import { InfoTip } from '../ui';
import { PROFILE_SECTIONS } from './playerProfile';

const reducedMotion = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Écart entre la barre des sections et le haut d'une section amenée à l'écran */
const SECTION_GAP = 12;

/**
 * Amène une section à l'écran et le focus sur son titre. Seule la zone de contenu défile : `scrollIntoView` ferait
 * aussi défiler la coque (conteneur `overflow-hidden`, défilable par programme) et sortirait l'en-tête de l'écran.
 */
export function goToSection(id: string): void {
  const section = document.getElementById(id);
  if (!section) return;
  const scroller = section.closest<HTMLElement>('.overflow-y-auto');
  const nav = document.querySelector<HTMLElement>('[data-profile="sections"]');
  if (scroller) {
    const offset = (nav?.getBoundingClientRect().height ?? 0) + SECTION_GAP;
    const top = scroller.scrollTop + section.getBoundingClientRect().top - scroller.getBoundingClientRect().top - offset;
    scroller.scrollTo({ top: Math.max(0, top), behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
  section.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
}

export const SectionNav: React.FC<{ sections?: readonly { id: string; label: string; short: string }[] }> = ({ sections = PROFILE_SECTIONS }) => {
  const [current, setCurrent] = useState<string>(sections[0]?.id ?? '');

  // Section visible : la dernière dont le haut a passé le bas de la barre
  useEffect(() => {
    const nav = document.querySelector<HTMLElement>('[data-profile="sections"]');
    const scroller = nav?.closest<HTMLElement>('.overflow-y-auto') ?? null;
    if (!nav || !scroller) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const limit = nav.getBoundingClientRect().bottom + SECTION_GAP * 2;
      let id = sections[0]?.id ?? '';
      for (const s of sections) {
        const el = document.getElementById(s.id);
        if (el && el.getBoundingClientRect().top <= limit) id = s.id;
      }
      setCurrent(id);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => { scroller.removeEventListener('scroll', onScroll); if (frame) cancelAnimationFrame(frame); };
  }, [sections]);

  return (
    <nav aria-label="Sections de la fiche" data-profile="sections"
      className="sticky top-0 z-20 -mx-4 sm:-mx-5 px-4 sm:px-5 bg-canvas border-b border-line">
      <ul className="flex gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:thin]">
        {sections.map(s => {
          const on = s.id === current;
          return (
            <li key={s.id} className="shrink-0">
              <a href={`#${s.id}`} aria-current={on ? 'location' : undefined}
                onClick={e => { e.preventDefault(); setCurrent(s.id); goToSection(s.id); }}
                className={`relative inline-flex items-center h-11 px-2.5 text-sm whitespace-nowrap rounded-md transition-colors duration-fast ${on ? 'text-ink font-medium' : 'text-ink-2 hover:text-ink'}`}>
                <span className="lg:hidden">{s.short}</span><span className="hidden lg:inline">{s.label}</span>
                {on && <span className="absolute left-2.5 right-2.5 bottom-0 h-0.5 rounded-t bg-accent" aria-hidden />}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
};

/** Section titrée de la fiche (h2 en Newsreader) ; le titre reçoit le focus quand on y va par la barre des sections */
export const ProfileSection: React.FC<{ id: string; title: string; description?: React.ReactNode; aside?: React.ReactNode; children: React.ReactNode }> = ({ id, title, description, aside, children }) => (
  <section id={id} aria-labelledby={`${id}-titre`} className="scroll-mt-14 space-y-3" data-profile-section={id}>
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 pt-2">
      <div className="min-w-0">
        <h2 id={`${id}-titre`} tabIndex={-1} className="font-serif text-xl leading-7 font-medium text-ink tracking-[-0.01em] outline-none focus-visible:outline-2">{title}</h2>
        {description && <p className="text-sm text-ink-3 leading-relaxed mt-0.5">{description}</p>}
      </div>
      {aside}
    </div>
    {children}
  </section>
);

/** Chiffre clé : libellé, valeur, précision ; textes d'au moins 12 px */
export const KeyFigure: React.FC<{ label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode; help?: string; tone?: 'default' | 'warn'; muted?: boolean; className?: string }> = ({ label, value, sub, help, tone = 'default', muted = false, className = '' }) => (
  <div className={`bg-surface px-4 py-3 min-w-0 ${className}`}>
    <div className="flex items-center gap-1 text-xs font-semibold uppercase tracking-[0.06em] text-ink-3">{label}{help && <InfoTip text={help} />}</div>
    <div className={`mt-1 text-lg font-semibold leading-tight num ${muted ? 'text-ink-3' : tone === 'warn' ? 'text-warn' : 'text-ink'}`}>{value}</div>
    {sub && <div className="mt-0.5 text-xs text-ink-3 leading-snug">{sub}</div>}
  </div>
);

/**
 * Ajout ou retrait de la liste de suivi (mêmes fonctions que Base joueurs : une ligne par joueur-saison).
 * Le libellé dit l'action ; le changement est annoncé. La liste est relue à chaque écriture, même depuis une autre vue.
 */
export const WatchButton: React.FC<{ player: PlayerData }> = ({ player }) => {
  const id = getPlayerSeasonId(player);
  const [watched, setWatched] = useState(() => getWatchlist().some(w => getPlayerSeasonId(w.player) === id));
  const [message, setMessage] = useState('');
  useEffect(() => {
    const sync = () => setWatched(getWatchlist().some(w => getPlayerSeasonId(w.player) === id));
    sync();
    setMessage('');
    window.addEventListener(WATCHLIST_EVENT, sync);
    return () => window.removeEventListener(WATCHLIST_EVENT, sync);
  }, [id]);
  const toggle = () => {
    if (watched) removeFromWatchlist(player); else addToWatchlist(player);
    const now = getWatchlist().some(w => getPlayerSeasonId(w.player) === id);
    setWatched(now);
    setMessage(now ? 'Joueur ajouté à la liste de suivi.' : 'Joueur retiré de la liste de suivi.');
  };
  return (
    <>
      <button type="button" onClick={toggle} className="sv-btn sv-btn-secondary" data-action="watch">
        <Star className={`w-3.5 h-3.5 ${watched ? 'fill-current' : ''}`} aria-hidden />
        {watched ? 'Retirer du suivi' : 'Ajouter au suivi'}
      </button>
      <span role="status" aria-live="polite" className="sr-only">{message}</span>
    </>
  );
};
