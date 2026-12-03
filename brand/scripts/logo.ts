/**
 * Géométrie du logo Tessera (T assemblé), source unique des fichiers SVG de brand/assets.
 *
 * Grille de 48 unités. Le T occupe x 4-44, y 6-42 : traverse de 10 unités, fût de 16.
 * Deux moitiés en L inversé, séparées par une couture verticale centrée sur x = 24.
 * Une pièce de cuivre carrée de 7 unités est sertie dans une encoche taillée dans les deux
 * moitiés, centrée sur la jonction traverse-fût, avec un jeu égal à la couture.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BRAND_DIR } from './tokens';

/** Couture : 2 unités en positif (sombre sur clair) ; 2,3 en négatif, car une forme claire sur
 * fond sombre paraît plus grasse et referme visuellement la couture (irradiation). */
export const SEAM = { positive: 2, reverse: 2.3 } as const;
export type Polarity = keyof typeof SEAM;
export const INLAY = 7;
/** Centre de la pièce : jonction traverse-fût (y = 16), relevé de 0,25 unité, car un carré posé
 * exactement sur la jonction paraît descendre dans le fût. */
export const INLAY_CY = 15.75;
export const T_BOX = { x: 4, y: 6, w: 40, h: 36 };

const n = (v: number) => Number(v.toFixed(3)).toString();

export interface Mark { halves: string[]; inlay: { x: number; y: number; w: number; h: number }; knockout?: boolean; box: number }

export function master(polarity: Polarity): Mark {
  const s = SEAM[polarity], c = s;
  const xL = 24 - s / 2, xR = 24 + s / 2;
  const iy0 = INLAY_CY - INLAY / 2, iy1 = INLAY_CY + INLAY / 2;
  const nx0 = 24 - INLAY / 2 - c, nx1 = 24 + INLAY / 2 + c, ny0 = iy0 - c, ny1 = iy1 + c;
  return {
    box: 48,
    halves: [
      `M4 6H${n(xL)}V${n(ny0)}H${n(nx0)}V${n(ny1)}H${n(xL)}V42H16V16H4Z`,
      `M44 6H${n(xR)}V${n(ny0)}H${n(nx1)}V${n(ny1)}H${n(xR)}V42H32V16H44Z`,
    ],
    inlay: { x: 24 - INLAY / 2, y: iy0, w: INLAY, h: INLAY },
  };
}

/** Tailles réduites dessinées au pixel : la couture disparaît à 16 et 24 px, et la pièce,
 * en monochrome, devient un jour (évidement) pour rester lisible. */
export const PIXEL: Record<16 | 24 | 32, Mark> = {
  16: { box: 16, halves: ['M1 2H15V6H11V14H5V6H1Z'], inlay: { x: 6, y: 4, w: 4, h: 4 } },
  24: { box: 24, halves: ['M2 3H22V8H16V21H8V8H2Z'], inlay: { x: 9, y: 6, w: 6, h: 6 } },
  32: { box: 32, halves: ['M3 4H16V7H13V14H16V28H11V11H3Z', 'M30 4H17V7H20V14H17V28H22V11H30Z'], inlay: { x: 14, y: 8, w: 5, h: 5 } },
};

export interface Ink { body: string; inlay: string }
export const INK = {
  onDark: { body: '#F0EDE6', inlay: '#C58A64', polarity: 'reverse' as Polarity },
  onLight: { body: '#121416', inlay: '#9A5730', polarity: 'positive' as Polarity },
  black: { body: '#000000', inlay: '#000000', polarity: 'positive' as Polarity },
  white: { body: '#FFFFFF', inlay: '#FFFFFF', polarity: 'reverse' as Polarity },
};
export type InkName = keyof typeof INK;
export const isMono = (ink: InkName) => ink === 'black' || ink === 'white';

/** Dessin du symbole ; en monochrome à petite taille, la pièce est évidée (fill-rule evenodd). */
export function markPaths(m: Mark, ink: { body: string; inlay: string }, mono: boolean): string {
  const r = m.inlay, sq = `M${n(r.x)} ${n(r.y)}h${n(r.w)}v${n(r.h)}h${n(-r.w)}Z`;
  const solid = m.halves.length === 1;
  if (mono && solid) return `<path fill="${ink.body}" fill-rule="evenodd" d="${m.halves[0]} ${sq}"/>`;
  const body = m.halves.map(d => `<path fill="${ink.body}" d="${d}"/>`).join('');
  if (solid) return body + `<path fill="${ink.inlay}" d="${sq}"/>`;
  return body + `<path fill="${ink.inlay}" d="${sq}"/>`;
}

/* ---------- mot-symbole ---------- */
interface WordmarkSource { path: string; capHeight: number; unitsPerEm: number; font: Record<string, unknown>; manualKerning: Record<string, number>; tracking: number }
export const WORDMARK: WordmarkSource = JSON.parse(readFileSync(join(BRAND_DIR, 'assets', 'source', 'wordmark.json'), 'utf8'));

/** Boîte englobante approchée (points d'ancrage et de contrôle) d'un tracé en commandes absolues
 * M, L, H, V, Q, C, T, S, Z, comme celles qu'écrit SVGPathPen. */
export function pathBox(d: string) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
  let cx = 0, cy = 0;
  for (const m of d.matchAll(/([MLHVQCTSZ])([^MLHVQCTSZ]*)/gi)) {
    const cmd = m[1], v = (m[2].match(/-?\d*\.?\d+(?:e-?\d+)?/g) ?? []).map(Number);
    if (cmd !== cmd.toUpperCase()) throw new Error(`Commande relative non prise en charge : ${cmd}`);
    if (cmd === 'H') for (const x of v) { cx = x; add(cx, cy); }
    else if (cmd === 'V') for (const y of v) { cy = y; add(cx, cy); }
    else for (let i = 0; i + 1 < v.length; i += 2) { cx = v[i]; cy = v[i + 1]; add(cx, cy); }
  }
  return { x0, y0, x1, y1 };
}
const WB = pathBox(WORDMARK.path);

/** Mot-symbole placé : hauteur de capitale `cap`, bord gauche de l'encre en x, ligne de base en y. */
export function wordmarkAt(x: number, baseline: number, cap: number, fill: string) {
  const s = cap / WORDMARK.capHeight;
  return {
    svg: `<path fill="${fill}" transform="translate(${n(x - WB.x0 * s)} ${n(baseline)}) scale(${n(s)})" d="${WORDMARK.path}"/>`,
    width: (WB.x1 - WB.x0) * s,
    top: baseline + WB.y0 * s,
    bottom: baseline + WB.y1 * s,
  };
}

/* ---------- compositions ---------- */
export const LOCKUP = { capRatio: 20 / 36, gap: 9, vCap: 16, vGap: 10 };
const svgDoc = (w: number, h: number, body: string, title: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(w)} ${n(h)}" role="img" aria-labelledby="t"><title id="t">${title}</title>${body}</svg>\n`;

/** Symbole recadré sur le T (40 × 36 unités). */
export function symbolGroup(ink: InkName, x = 0, y = 0, scale = 1) {
  const k = INK[ink];
  return `<g transform="translate(${n(x - T_BOX.x * scale)} ${n(y - T_BOX.y * scale)}) scale(${n(scale)})">${markPaths(master(k.polarity), k, isMono(ink))}</g>`;
}
export function symbolSvg(ink: InkName) { return svgDoc(T_BOX.w, T_BOX.h, symbolGroup(ink), 'Tessera'); }
export function horizontalParts(ink: InkName) {
  const cap = T_BOX.h * LOCKUP.capRatio, baseline = T_BOX.h / 2 + cap / 2;
  const w = wordmarkAt(T_BOX.w + LOCKUP.gap, baseline, cap, INK[ink].body);
  return { body: symbolGroup(ink) + w.svg, width: T_BOX.w + LOCKUP.gap + w.width, height: T_BOX.h };
}
export function horizontalSvg(ink: InkName) { const p = horizontalParts(ink); return svgDoc(p.width, p.height, p.body, 'Tessera'); }
export function verticalSvg(ink: InkName) {
  const probe = wordmarkAt(0, 0, LOCKUP.vCap, INK[ink].body);
  const W = Math.max(T_BOX.w, probe.width), baseline = T_BOX.h + LOCKUP.vGap + LOCKUP.vCap;
  const w = wordmarkAt((W - probe.width) / 2, baseline, LOCKUP.vCap, INK[ink].body);
  return svgDoc(W, w.bottom, symbolGroup(ink, (W - T_BOX.w) / 2, 0) + w.svg, 'Tessera');
}
export function wordmarkSvg(ink: InkName) {
  const cap = 22, probe = wordmarkAt(0, cap, cap, INK[ink].body);
  const w = wordmarkAt(0, cap - probe.top, cap, INK[ink].body);
  return svgDoc(probe.width, w.bottom, w.svg, 'Tessera');
}
/** Icônes à petite taille, dessinées au pixel. */
export function pixelSvg(size: 16 | 24 | 32, ink: InkName) {
  const k = INK[ink];
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}" shape-rendering="crispEdges">${markPaths(PIXEL[size], k, isMono(ink))}</svg>\n`;
}
/** Favicon adaptatif : encre sombre par défaut, claire si le navigateur est en thème sombre. */
export function adaptiveFavicon() {
  const m = PIXEL[32], r = m.inlay;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" shape-rendering="crispEdges"><style>.b{fill:#121416}.i{fill:#9A5730}@media (prefers-color-scheme:dark){.b{fill:#F0EDE6}.i{fill:#C58A64}}</style>${m.halves.map(d => `<path class="b" d="${d}"/>`).join('')}<path class="i" d="M${r.x} ${r.y}h${r.w}v${r.h}h${-r.w}Z"/></svg>\n`;
}
/** Tuile : fond obsidienne, symbole centré ; `round` pour les icônes d'application, `circle` pour les avatars. */
export function tileSvg(size: number, kind: 'app' | 'app-rounded' | 'avatar') {
  const scale = kind === 'avatar' ? size * 0.56 / T_BOX.w : size * 0.58 / T_BOX.w;
  const w = T_BOX.w * scale, h = T_BOX.h * scale;
  const x = (size - w) / 2, y = (size - h) / 2 + h * 0.02;
  const bg = kind === 'app-rounded' ? `<rect width="${size}" height="${size}" rx="${n(size * 0.2237)}" fill="#121416"/>` : `<rect width="${size}" height="${size}" fill="#121416"/>`;
  return svgDoc(size, size, bg + symbolGroup('onDark', x, y, scale), 'Tessera');
}
