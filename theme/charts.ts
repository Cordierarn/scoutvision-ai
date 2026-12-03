/**
 * Tessera - couche de présentation des graphiques (Recharts et visualisations maison)
 *
 * Aucune couleur n'est écrite ici : chaque constante est une référence à une variable CSS générée depuis les
 * jetons de marque (brand/tokens/build/tessera.css). Passée telle quelle à un attribut SVG ou à un style, elle
 * suit le thème (sombre, clair, papier) sans rendu React supplémentaire. Ce qui ne lit pas le CSS (canvas 2D)
 * prend les valeurs concrètes avec chartValues(thème).
 *
 * Chaque couleur a un seul rôle :
 * - REFERENCE, SERIES : identité (joueur 1, 2, 3, 4), ordre fixe, jamais réattribué selon le rang.
 *   La série 1 est le joueur de référence. Les séries restent distinguables sans la couleur : libellé direct,
 *   légende, forme du repère (SERIES_MARKS).
 * - CONTEXT : tout ce qui sert de comparaison (moyenne, autres candidats, témoins).
 * - DIVERGING : de part et d'autre d'une référence (médiane, zéro) ; ce sont les paliers « au-dessus » et
 *   « en dessous » de l'échelle de percentile, le milieu est neutre.
 * - SEQUENTIAL : intensité (cartes de chaleur), une seule teinte, sept pas.
 * - HEAT : les pas de SEQUENTIAL qui peuvent porter un nombre, chacun avec son encre (≥ 4,5:1).
 * - STATUS : états réservés (verdicts), toujours avec icône et libellé.
 * - SELECTION : élément sélectionné ou survolé. C'est le cuivre de la marque : il ne code jamais une performance.
 * - MISSING : valeur absente, contour pointillé et libellé « N/D », jamais une valeur nulle.
 */

import type React from 'react';
import { CHART_VALUES } from './tokens.generated';

const token = (name: string) => `var(--ts-${name})`;

export const SERIES = [token('data-series-1'), token('data-series-2'), token('data-series-3'), token('data-series-4')] as const;
/** Forme du repère de chaque série, pour ne pas dépendre de la couleur seule */
export const SERIES_MARKS = ['circle', 'square', 'triangle', 'diamond'] as const;

/** Série de référence (le joueur, l'équipe ou le modèle étudié) */
export const REFERENCE = SERIES[0];

export const CONTEXT = token('data-context');

export const DIVERGING = { above: token('data-pct-4'), below: token('data-pct-2'), mid: token('color-border-strong') } as const;

/** Paliers de percentile, du plus faible au plus fort (bornes : theme/percentile.ts) */
export const PERCENTILE = [token('data-pct-1'), token('data-pct-2'), token('data-pct-3'), token('data-pct-4'), token('data-pct-5')] as const;

export const SEQUENTIAL = [1, 2, 3, 4, 5, 6, 7].map(i => token(`data-seq-${i}`)) as readonly string[];

export const HEAT = [1, 2, 3, 4, 5, 6].map(i => ({ fill: token(`data-heat-${i}`), ink: token(`data-heat-${i}-on`) })) as readonly { fill: string; ink: string }[];

export const STATUS = { good: token('color-positive'), warning: token('color-warning'), serious: token('color-negative'), critical: token('color-negative'), neutral: token('color-neutral') } as const;

// Résultat d'un tir : but (série de référence), cadré arrêté, non cadré ou contré
export const SHOT = { goal: SERIES[0], saved: SERIES[2], missed: CONTEXT } as const;

export const SELECTION = token('color-selected');

/** Valeur absente : contour pointillé, jamais de remplissage ; opacité des intervalles de confiance */
export const MISSING = { stroke: token('color-border-control'), dash: '4 3', label: 'N/D' } as const;
export const INTERVAL_OPACITY = token('data-interval-alpha');

// Encre et structure des graphiques
export const INK = {
  primary: token('color-text-primary'),
  secondary: token('color-text-secondary'),
  muted: token('color-text-tertiary'),
  faint: token('color-text-tertiary'),
  grid: token('color-border-subtle'),
  axis: token('color-border-strong'),
  surface: token('color-bg-surface'),
  canvas: token('color-bg-canvas'),
} as const;

/** Valeurs concrètes d'un thème, pour un canvas 2D ou un export (le CSS n'y est pas lu) */
export const chartValues = (theme: keyof typeof CHART_VALUES) => CHART_VALUES[theme];

// Props communes des axes Recharts
export const axisProps = {
  stroke: INK.axis,
  tick: { fill: INK.muted, fontSize: 11 },
  tickLine: false,
} as const;

export const gridProps = { stroke: INK.grid, vertical: false } as const;

// Infobulle Recharts par défaut (contentStyle / labelStyle / itemStyle)
export const tooltipProps = {
  contentStyle: {
    backgroundColor: token('color-bg-overlay'),
    border: `1px solid ${token('color-border-strong')}`,
    borderRadius: 4,
    fontSize: 12,
    padding: '6px 10px',
    boxShadow: token('shadow-overlay'),
  } as React.CSSProperties,
  // Fond overlay : l'encre tertiaire y passe sous 4,5:1, le libellé prend l'encre secondaire
  labelStyle: { color: INK.secondary, fontSize: 11, marginBottom: 2 } as React.CSSProperties,
  itemStyle: { color: INK.primary, padding: 0 } as React.CSSProperties,
  cursor: { stroke: INK.axis, strokeWidth: 1 },
} as const;

// Grille polaire des radars : polygones discrets, rayon 50 marqué (médiane)
export const polarGridProps = { gridType: 'polygon' as const, stroke: INK.grid, strokeWidth: 1 };
export const polarAngleTick = { fill: INK.secondary, fontSize: 11, fontWeight: 500 };
