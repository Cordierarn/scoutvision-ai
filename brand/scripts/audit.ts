/** Contrôles d'accessibilité calculés sur les jetons : contraste WCAG 2 et séparabilité sous daltonisme. */
import { VISIONS, Vision, contrast, deltaE } from './color';
import { Tokens } from './tokens';
import { Theme, ThemeName, theme } from './viz';

export const THEMES: ThemeName[] = ['dark', 'light', 'paper'];
export interface Check { theme: ThemeName; kind: string; fg: string; bg: string; fgHex: string; bgHex: string; ratio: number; min: number; pass: boolean }

/** Paires premier plan / fond et seuil WCAG 2.2 AA applicable. */
function pairs(t: Theme): [string, string, string, string, string, number][] {
  const out: [string, string, string, string, string, number][] = [];
  const bgs: [string, string][] = [['canvas', t.canvas], ['surface', t.surface], ['raised', t.raised]];
  for (const [bn, bh] of bgs) {
    out.push(['texte', 'text.primary', bn, t.text1, bh, 4.5], ['texte', 'text.secondary', bn, t.text2, bh, 4.5], ['texte', 'text.tertiary', bn, t.text3, bh, 4.5]);
    // Règle : en thèmes clair et papier, aucun texte cuivre sur `raised` (voir DESIGN.md) ; le contrôle ne porte donc que sur canvas et surface.
    if (t.name === 'dark' || bn !== 'raised') out.push(['texte', 'accent (lien)', bn, t.accent, bh, 4.5]);
    out.push(['interface', 'border.control', bn, t.control, bh, 3], ['interface', 'focus-ring', bn, t.focus, bh, 3]);
    for (const [k, v] of [['positive', t.positive], ['negative', t.negative], ['warning', t.warning], ['info', t.info], ['neutral', t.neutral]] as const) out.push(['texte', 'semantic.' + k, bn, v, bh, 4.5]);
  }
  out.push(['texte', 'on-accent', 'accent', t.onAccent, t.accent, 4.5], ['texte', 'on-accent', 'accent-hover', t.onAccent, t.accentHover, 4.5], ['texte', 'on-accent', 'accent-pressed', t.onAccent, t.accentPressed, 4.5]);
  t.pct.forEach((c, i) => out.push(['donnée', `percentile tier ${i + 1}`, 'surface', c, t.surface, 3]));
  t.series.forEach((c, i) => out.push(['donnée', `series ${i + 1}`, 'surface', c, t.surface, 3]));
  out.push(['donnée', 'missing outline (border.control)', 'surface', t.control, t.surface, 3]);
  return out;
}
export function contrastChecks(tk = new Tokens()): Check[] {
  return THEMES.flatMap(name => pairs(theme(tk, name)).map(([kind, fg, bg, fgHex, bgHex, min]) => {
    const ratio = contrast(fgHex, bgHex);
    return { theme: name, kind, fg, bg, fgHex, bgHex, ratio, min, pass: ratio >= min };
  }));
}
/** Écart minimal (OKLab ×100) entre paliers voisins de percentile : 9 en vision normale, 7 en vision simulée. */
export const NORMAL_MIN = 9;
export const CVD_MIN = 7;
export function cvdChecks(tk = new Tokens()) {
  return THEMES.flatMap(name => {
    const t = theme(tk, name);
    return VISIONS.map((v: Vision) => {
      const adj = t.pct.slice(1).map((c, i) => deltaE(t.pct[i], c, v));
      const ser: number[] = [];
      t.series.forEach((a, i) => t.series.slice(i + 1).forEach(b => ser.push(deltaE(a, b, v))));
      return { theme: name, vision: v, tiersMin: Math.min(...adj), seriesMin: Math.min(...ser), pass: Math.min(...adj) >= (v === 'normal' ? NORMAL_MIN : CVD_MIN) };
    });
  });
}
/** Le cuivre ne doit se confondre avec aucune couleur de donnée. */
export const COPPER_MIN = 12;
export function copperChecks(tk = new Tokens()) {
  return THEMES.map(name => {
    const t = theme(tk, name), data = [...t.pct, ...t.series];
    const d = Math.min(...data.map(c => deltaE(c, t.selected)));
    return { theme: name, copper: t.selected, minDistance: d, pass: d >= COPPER_MIN };
  });
}
