/**
 * Tessera - amener un élément à l'écran dans la zone de contenu seulement
 *
 * `scrollIntoView` fait aussi défiler la coque (conteneur `overflow-hidden`, défilable par programme) et sort
 * l'en-tête de l'écran (constaté en 5C.3B sur la fiche, en 5C.4 sur Joueurs similaires). On fait défiler le
 * conteneur défilant le plus proche, avec un écart, puis on donne le focus sans nouveau défilement.
 */

const reducedMotion = () => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Position de défilement qui amène `top` (relatif à la zone visible du conteneur) à `gap` px sous son bord haut */
export function scrollTarget(scrollTop: number, elementTop: number, containerTop: number, gap: number): number {
  return Math.max(0, Math.round(scrollTop + elementTop - containerTop - gap));
}

export function scrollIntoContent(el: HTMLElement | null, options: { gap?: number; focus?: HTMLElement | null } = {}): void {
  if (!el) return;
  const gap = options.gap ?? 12;
  const scroller = el.parentElement?.closest<HTMLElement>('.overflow-y-auto, .overflow-auto') ?? null;
  if (scroller) {
    const top = scrollTarget(scroller.scrollTop, el.getBoundingClientRect().top, scroller.getBoundingClientRect().top, gap);
    scroller.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
  options.focus?.focus({ preventScroll: true });
}
