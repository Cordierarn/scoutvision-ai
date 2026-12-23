/**
 * Tessera - logo (symbole, mot-symbole, logo horizontal)
 *
 * La géométrie vient des masters validés (brand/assets/logo, coupes pixel de brand/assets/favicon) par le fichier
 * généré logo.generated.ts : rien n'est redessiné ici, et le mot-symbole est un tracé, jamais du texte.
 *
 * - variant : `horizontal` (symbole et mot-symbole), `symbol`, `wordmark`.
 * - tone : `auto` suit le thème de l'interface ; `on-dark` et `on-light` fixent le fond (panneau en thème papier,
 *   bandeau sombre) ; `black` et `white` pour une seule encre. Chaque ton a sa couture (2 unités en positif, 2,3 en
 *   négatif), comme dans les masters.
 * - size : hauteur en pixels. Sous 40 px de large, le symbole passe aux coupes dessinées au pixel (16, 24, 32) ;
 *   le logo horizontal ne descend pas sous 96 px de large (règle de la marque).
 * - title : nom accessible (« Tessera » par défaut) ; `decorative` le retire quand un texte voisin nomme déjà la
 *   marque.
 * - id : identifiant du <svg>, pour qu'une autre copie le reprenne par <use> au lieu de répéter les tracés (pages
 *   publiques : le pied de page reprend le logo de l'en-tête).
 */
import React from 'react';
import { useTheme } from '../../hooks/useTheme';
import { LOGO_HORIZONTAL, LOGO_INKS, LOGO_PIXEL, LOGO_SYMBOL, LOGO_WORDMARK, LogoInk } from './logo.generated';

export type LogoVariant = 'horizontal' | 'symbol' | 'wordmark';
export type LogoTone = 'auto' | 'on-dark' | 'on-light' | 'black' | 'white';

const INK_OF: Record<Exclude<LogoTone, 'auto'>, LogoInk> = { 'on-dark': 'onDark', 'on-light': 'onLight', black: 'black', white: 'white' };

/** Coupe pixel retenue pour un symbole de `size` px de large ; null : master */
export function pixelCut(size: number): 16 | 24 | 32 | null {
  if (size >= LOGO_SYMBOL.minSize) return null;
  return size < 24 ? 16 : size < 32 ? 24 : 32;
}

interface Mark { halves: readonly string[]; inlay: string }
const MarkPaths: React.FC<{ mark: Mark; ink: LogoInk }> = ({ mark, ink }) => {
  const { body, inlay } = LOGO_INKS[ink];
  // Une seule encre et un seul tracé (coupes 16 et 24) : la pièce devient un jour, comme dans les masters
  if (body === inlay && mark.halves.length === 1) return <path fill={body} fillRule="evenodd" d={`${mark.halves[0]} ${mark.inlay}`} />;
  return <>{mark.halves.map(d => <path key={d} fill={body} d={d} />)}<path fill={inlay} d={mark.inlay} /></>;
};

export interface TesseraLogoProps {
  variant?: LogoVariant;
  tone?: LogoTone;
  /** Hauteur en pixels (36 par défaut pour le logo horizontal et le symbole, 22 pour le mot-symbole) */
  size?: number;
  title?: string;
  decorative?: boolean;
  className?: string;
  id?: string;
}

export const TesseraLogo: React.FC<TesseraLogoProps> = ({ variant = 'horizontal', tone = 'auto', size, title = 'Tessera', decorative = false, className, id }) => {
  const { theme } = useTheme();
  const ink: LogoInk = tone === 'auto' ? (theme === 'light' ? 'onLight' : 'onDark') : INK_OF[tone];
  const master = LOGO_SYMBOL[LOGO_INKS[ink].polarity];
  const a11y = decorative ? { 'aria-hidden': true } as const : { role: 'img', 'aria-label': title } as const;
  const common = { xmlns: 'http://www.w3.org/2000/svg', id, className, 'data-logo': variant, 'data-ink': ink, focusable: false as const, ...a11y };

  if (variant === 'symbol') {
    const height = size ?? LOGO_SYMBOL.height;
    const width = height * LOGO_SYMBOL.width / LOGO_SYMBOL.height;
    const cut = pixelCut(width);
    if (cut) {
      // Coupe carrée, rendue à la taille demandée ; bords nets
      return <svg {...common} viewBox={`0 0 ${cut} ${cut}`} width={height} height={height} shapeRendering="crispEdges" data-cut={cut}><MarkPaths mark={LOGO_PIXEL[cut]} ink={ink} /></svg>;
    }
    return <svg {...common} viewBox={LOGO_SYMBOL.viewBox} width={width} height={height}><MarkPaths mark={master} ink={ink} /></svg>;
  }

  if (variant === 'wordmark') {
    const height = size ?? LOGO_WORDMARK.height;
    return (
      <svg {...common} viewBox={LOGO_WORDMARK.viewBox} width={height * LOGO_WORDMARK.width / LOGO_WORDMARK.height} height={height}>
        <path fill={LOGO_INKS[ink].body} transform={LOGO_WORDMARK.transform} d={LOGO_WORDMARK.d} />
      </svg>
    );
  }

  const minHeight = LOGO_HORIZONTAL.minWidth * LOGO_HORIZONTAL.height / LOGO_HORIZONTAL.width;
  const height = Math.max(size ?? LOGO_HORIZONTAL.height, minHeight);
  return (
    <svg {...common} viewBox={LOGO_HORIZONTAL.viewBox} width={height * LOGO_HORIZONTAL.width / LOGO_HORIZONTAL.height} height={height}>
      <g transform={LOGO_HORIZONTAL.symbolTransform}><MarkPaths mark={master} ink={ink} /></g>
      <path fill={LOGO_INKS[ink].body} transform={LOGO_HORIZONTAL.wordmarkTransform} d={LOGO_WORDMARK.d} />
    </svg>
  );
};

export default TesseraLogo;
