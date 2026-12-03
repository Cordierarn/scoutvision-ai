/**
 * Logo Tessera : le composant rend la géométrie des masters validés (brand/assets), sans la redessiner.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LogoTone, TesseraLogo, pixelCut } from './TesseraLogo';
import { LOGO_HORIZONTAL, LOGO_SYMBOL } from './logo.generated';

const asset = (rel: string) => readFileSync(join(__dirname, '../../brand/assets', rel), 'utf8');
const TONES: Exclude<LogoTone, 'auto'>[] = ['on-dark', 'on-light', 'black', 'white'];

/** Tracés d'un SVG : remplissage, règle, transformation propre, tracé */
function paths(svg: string) {
  return [...svg.matchAll(/<path\b([^>]*)\/?>/g)].map(m => {
    const attr = (name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(m[1])?.[1];
    return { fill: attr('fill'), rule: attr('fill-rule'), transform: attr('transform'), d: attr('d') };
  });
}
const attrOf = (svg: string, name: string) => new RegExp(`<svg\\b[^>]*\\b${name}="([^"]*)"`).exec(svg)?.[1];
const render = (props: React.ComponentProps<typeof TesseraLogo>) => renderToStaticMarkup(<TesseraLogo {...props} />);

describe('géométrie des masters', () => {
  it.each(TONES)('symbole %s : mêmes tracés et mêmes encres que le master', tone => {
    const master = asset(`logo/tessera-symbol-${tone}.svg`), out = render({ variant: 'symbol', tone });
    expect(paths(out)).toEqual(paths(master));
    // Le master recadre par translation (-4 -6) sur un cadre 40 × 36 ; le composant cadre directement la même zone
    expect(master).toContain('viewBox="0 0 40 36"');
    expect(master).toContain('<g transform="translate(-4 -6) scale(1)">');
    expect(attrOf(out, 'viewBox')).toBe('4 6 40 36');
    expect(attrOf(out, 'width')).toBe('40');
    expect(attrOf(out, 'height')).toBe('36');
  });

  it.each(TONES)('mot-symbole %s : le tracé vectorisé du master, jamais du texte', tone => {
    const master = asset(`logo/tessera-wordmark-${tone}.svg`), out = render({ variant: 'wordmark', tone });
    expect(paths(out)).toEqual(paths(master));
    expect(attrOf(out, 'viewBox')).toBe(attrOf(master, 'viewBox'));
    expect(out).not.toMatch(/<text|<tspan|font-family|<image|<use|href=/);
    expect(paths(out)[0].d!.length).toBeGreaterThan(2000);
  });

  it.each(TONES)('logo horizontal %s : symbole, écart et mot-symbole du master', tone => {
    const master = asset(`logo/tessera-horizontal-${tone}.svg`), out = render({ tone });
    expect(paths(out)).toEqual(paths(master));
    expect(attrOf(out, 'viewBox')).toBe(attrOf(master, 'viewBox'));
    expect(out).toContain(`<g transform="${/<g transform="([^"]+)"/.exec(master)![1]}">`);
    expect(out).not.toMatch(/<text|font-family/);
  });

  it.each([16, 24, 32] as const)('sous 40 px : coupe dessinée au pixel de %i px, identique au favicon, bords nets', cut => {
    for (const tone of TONES) {
      const master = asset(`favicon/favicon-${cut}-${tone}.svg`), out = render({ variant: 'symbol', tone, size: cut });
      expect(paths(out), `${cut} ${tone}`).toEqual(paths(master));
      expect(attrOf(out, 'viewBox')).toBe(`0 0 ${cut} ${cut}`);
      expect(attrOf(out, 'shape-rendering')).toBe('crispEdges');
      expect(attrOf(out, 'data-cut')).toBe(String(cut));
    }
  });
});

describe('tailles', () => {
  it('choix de la coupe selon la largeur rendue ; master à partir de 40 px', () => {
    expect([12, 16, 23].map(pixelCut)).toEqual([16, 16, 16]);
    expect([24, 31].map(pixelCut)).toEqual([24, 24]);
    expect([32, 39.9].map(pixelCut)).toEqual([32, 32]);
    expect([40, 64, 200].map(pixelCut)).toEqual([null, null, null]);
    expect(LOGO_SYMBOL.minSize).toBe(40);
  });

  it('la taille est une hauteur ; les proportions du master sont gardées', () => {
    const big = render({ variant: 'symbol', size: 72, tone: 'on-dark' });
    expect(attrOf(big, 'height')).toBe('72');
    expect(attrOf(big, 'width')).toBe('80');
    expect(attrOf(big, 'data-cut')).toBeUndefined();
    const h = render({ size: 48, tone: 'on-dark' });
    expect(Number(attrOf(h, 'width')) / Number(attrOf(h, 'height'))).toBeCloseTo(LOGO_HORIZONTAL.width / LOGO_HORIZONTAL.height, 6);
  });

  it('le logo horizontal ne descend pas sous 96 px de large (règle de la marque)', () => {
    const small = render({ size: 8, tone: 'on-dark' });
    expect(Number(attrOf(small, 'width'))).toBeCloseTo(96, 6);
    expect(LOGO_HORIZONTAL.minWidth).toBe(96);
  });
});

describe('accessibilité et thème', () => {
  it('image nommée « Tessera » par défaut ; nom remplaçable', () => {
    for (const variant of ['horizontal', 'symbol', 'wordmark'] as const) {
      const out = render({ variant, tone: 'on-dark' });
      expect(out, variant).toMatch(/<svg[^>]*role="img"/);
      expect(attrOf(out, 'aria-label'), variant).toBe('Tessera');
      expect(attrOf(out, 'focusable'), variant).toBe('false');
    }
    expect(attrOf(render({ title: 'Tessera, retour au tableau de bord' }), 'aria-label')).toBe('Tessera, retour au tableau de bord');
  });

  it('décoratif : caché des lecteurs d\'écran, sans rôle ni nom', () => {
    const out = render({ variant: 'symbol', decorative: true });
    expect(attrOf(out, 'aria-hidden')).toBe('true');
    expect(out).not.toMatch(/role="img"|aria-label/);
  });

  it('ton automatique : encres du thème affiché (sombre par défaut) ; chaque ton a ses deux encres', () => {
    expect(attrOf(render({ variant: 'symbol' }), 'data-ink')).toBe('onDark');
    expect(paths(render({ variant: 'symbol' }))).toEqual(paths(render({ variant: 'symbol', tone: 'on-dark' })));
    const fills = (tone: LogoTone) => [...new Set(paths(render({ variant: 'symbol', tone })).map(p => p.fill))];
    expect(fills('on-dark')).toEqual(['#F0EDE6', '#C58A64']);
    expect(fills('on-light')).toEqual(['#121416', '#9A5730']);
    expect(fills('black')).toEqual(['#000000']);
    expect(fills('white')).toEqual(['#FFFFFF']);
  });

  it('une seule encre en petite taille : la pièce est un jour dans le T, pas une forme pleine', () => {
    const [only, ...rest] = paths(render({ variant: 'symbol', tone: 'black', size: 16 }));
    expect(rest).toEqual([]);
    expect(only.rule).toBe('evenodd');
  });
});
