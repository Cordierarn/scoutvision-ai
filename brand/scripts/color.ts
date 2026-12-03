/** Outils de couleur sans dépendance : contraste WCAG 2, OKLab, simulation des daltonismes. */
export type RGB = [number, number, number];

export const hexToRgb = (hex: string): RGB => {
  const h = hex.replace('#', '');
  return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255) as RGB;
};
/** Canaux 0-255 (pour CSS `rgb()` et l'affichage). */
export const hexToRgb255 = (hex: string): RGB => hexToRgb(hex).map(v => Math.round(v * 255)) as RGB;
const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toGamma = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(toLinear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** OKLab (Björn Ottosson), entrée sRGB linéaire. */
function oklabLinear([r, g, b]: RGB): RGB {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
export const oklab = (hex: string): RGB => oklabLinear(hexToRgb(hex).map(toLinear) as RGB);

/** Matrices de Machado, Oliveira et Fernandes (2009), sévérité 1,0, en RVB linéaire. */
const CVD: Record<'protanopia' | 'deuteranopia' | 'tritanopia', number[][]> = {
  protanopia: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deuteranopia: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritanopia: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
};
export type Vision = 'normal' | keyof typeof CVD;
export const VISIONS: Vision[] = ['normal', 'protanopia', 'deuteranopia', 'tritanopia'];

export function simulate(hex: string, vision: Vision): string {
  if (vision === 'normal') return hex;
  const lin = hexToRgb(hex).map(toLinear);
  const m = CVD[vision];
  const out = m.map(row => Math.min(1, Math.max(0, row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2])));
  return '#' + out.map(v => Math.round(toGamma(v) * 255).toString(16).padStart(2, '0')).join('');
}

/** Distance OKLab × 100 (ΔE OK), après simulation éventuelle. */
export function deltaE(a: string, b: string, vision: Vision = 'normal'): number {
  const p = oklab(simulate(a, vision)), q = oklab(simulate(b, vision));
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) * 100;
}
