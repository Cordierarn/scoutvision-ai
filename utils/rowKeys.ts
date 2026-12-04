/**
 * ScoutVision - activation au clavier d'une ligne de tableau cliquable
 *
 * Entrée ou Espace ouvrent la ligne seulement quand la ligne elle-même a le focus :
 * une touche pressée sur un bouton de la ligne (étoile, voir la fiche, décomposition)
 * appartient à ce bouton et ne doit pas ouvrir la fiche.
 */

interface KeyLike {
  key: string;
  target: EventTarget | null;
  currentTarget: EventTarget | null;
}

export function isRowActivation(e: KeyLike): boolean {
  return e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ');
}

/**
 * Parcours d'une liste au clavier (un seul arrêt de tabulation pour la liste, motif « roving tabindex » des grilles
 * de données) : rang de la ligne à atteindre pour une touche, ou null si la touche ne déplace pas le focus.
 */
export function rovingIndex(key: string, index: number, count: number): number | null {
  if (count <= 0) return null;
  const next = key === 'ArrowDown' ? index + 1 : key === 'ArrowUp' ? index - 1 : key === 'Home' ? 0 : key === 'End' ? count - 1 : null;
  if (next === null) return null;
  return Math.max(0, Math.min(count - 1, next));
}
