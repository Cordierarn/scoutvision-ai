/** Dessins de référence (SVG) partagés par le livre de marque et les modèles. Données fictives. */
import { Tokens } from './tokens';

export type ThemeName = 'dark' | 'light' | 'paper';
export interface Theme {
  name: ThemeName; canvas: string; surface: string; raised: string; overlay: string; subtle: string; strong: string; control: string;
  text1: string; text2: string; text3: string; disabled: string; accent: string; accentHover: string; accentPressed: string; onAccent: string; focus: string; selected: string;
  pct: string[]; missing: string; series: string[]; context: string; seq: string[]; intervalAlpha: number;
  positive: string; negative: string; neutral: string; warning: string; info: string;
}
export function theme(tk: Tokens, name: ThemeName): Theme {
  const c = (p: string) => tk.hex(`color.${name}.${p}`);
  const d = (p: string) => tk.hex(`color.data.${name}.${p}`);
  const seqTheme = name === 'paper' ? 'light' : name;
  return {
    name, canvas: c('background.canvas'), surface: c('background.surface'), raised: c('background.raised'), overlay: c('background.overlay'),
    subtle: c('border.subtle'), strong: c('border.strong'), control: c('border.control'),
    text1: c('text.primary'), text2: c('text.secondary'), text3: c('text.tertiary'), disabled: c('text.disabled'),
    accent: c('interactive.accent'), accentHover: c('interactive.accent-hover'), accentPressed: c('interactive.accent-pressed'), onAccent: c('interactive.on-accent'),
    focus: c('interactive.focus-ring'), selected: c('interactive.selected'),
    pct: ['p0-10', 'p11-30', 'p31-69', 'p70-89', 'p90-100'].map(k => d('percentile.' + k)), missing: d('percentile.missing'),
    series: ['1', '2', '3', '4'].map(k => d('series.' + k)), context: d('context'),
    seq: [1, 2, 3, 4, 5, 6, 7].map(i => tk.hex(`color.data.${seqTheme}.sequential.${i}`)),
    intervalAlpha: tk.value(`color.data.${seqTheme}.interval-alpha`) as number,
    positive: tk.hex(`color.semantic.${name}.positive`), negative: tk.hex(`color.semantic.${name}.negative`), neutral: tk.hex(`color.semantic.${name}.neutral`),
    warning: tk.hex(`color.semantic.${name}.warning`), info: tk.hex(`color.semantic.${name}.info`),
  };
}

export const TIERS = [[0, 10, '≤ 10'], [11, 30, '11-30'], [31, 69, '31-69'], [70, 89, '70-89'], [90, 100, '≥ 90']] as const;
export const tierIndex = (p: number) => (p >= 90 ? 4 : p >= 70 ? 3 : p >= 31 ? 2 : p >= 11 ? 1 : 0);
export const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const f = (v: number) => Number(v.toFixed(2)).toString();
export const frNum = (v: number, d = 0) => v.toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }).replace(/ /g, ' ');

export const SANS = "IBM Plex Sans, Segoe UI, Helvetica Neue, Arial, sans-serif";
export const SERIF = "Newsreader, Georgia, Times New Roman, serif";
export const MONO = "IBM Plex Mono, Menlo, Consolas, monospace";
interface TO { size?: number; fill?: string; w?: number; anchor?: 'start' | 'middle' | 'end'; fam?: string; ls?: number; tnum?: boolean; italic?: boolean }
export function text(x: number, y: number, s: string, o: TO = {}) {
  return `<text x="${f(x)}" y="${f(y)}" font-family="${o.fam ?? SANS}" font-size="${o.size ?? 14}" font-weight="${o.w ?? 400}" fill="${o.fill ?? '#000'}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.ls ? ` letter-spacing="${o.ls}"` : ''}${o.tnum ? ` style="font-variant-numeric:tabular-nums"` : ''}${o.italic ? ' font-style="italic"' : ''}>${esc(s)}</text>`;
}
/** Texte lisible sur une tuile : encre sombre ou claire selon le meilleur contraste. */
export function inkOn(fill: string, dark: string, light: string, contrastFn: (a: string, b: string) => number) {
  return contrastFn(fill, dark) >= contrastFn(fill, light) ? dark : light;
}

/* ---------- profil fictif ---------- */
export interface Metric { name: string; pct: number | null; weight: number }
export interface Family { name: string; metrics: Metric[] }
export const PROFILE: { player: string; role: string; population: string; families: Family[] } = {
  player: 'Élian Marchetti', role: 'Relayeur porteur', population: '184 milieux centraux, Division A, 2025-26',
  families: [
    { name: 'Progression', metrics: [{ name: 'Passes progressives', pct: 91, weight: 3 }, { name: 'Courses progressives', pct: 84, weight: 2 }] },
    { name: 'Création', metrics: [{ name: 'Passes clés', pct: 77, weight: 2 }, { name: 'xG + xA par 90', pct: 66, weight: 2 }] },
    { name: 'Récupération', metrics: [{ name: 'Ballons récupérés', pct: 72, weight: 2 }, { name: 'Pressions réussies', pct: 63, weight: 1 }, { name: 'Duels gagnés', pct: 58, weight: 1 }] },
    { name: 'Sécurité', metrics: [{ name: 'Pertes évitées', pct: 34, weight: 2 }, { name: 'Duels aériens', pct: null, weight: 1 }] },
  ],
};

/** Répartit `total` unités entières proportionnellement aux poids (au moins 1 chacun), plus grand reste. */
export function allocate(weights: number[], total: number): number[] {
  if (weights.length > total) throw new Error(`allocate : ${weights.length} éléments pour ${total} unités, au moins une unité chacun est impossible`);
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map(w => (w / sum) * total);
  const out = raw.map(r => Math.max(1, Math.floor(r)));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]).map(v => v[1]);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k]]++;
  while (left < 0) { const i = out.indexOf(Math.max(...out)); out[i]--; left++; }
  return out;
}

export interface TessOpts { labels?: boolean; legend?: boolean; select?: string; contrastFn: (a: string, b: string) => number; rows?: number }
/** Tessellation de profil : familles en rangées sur une grille 12 colonnes × 8 rangées. */
export function tessellation(t: Theme, x: number, y: number, w: number, h: number, o: TessOpts) {
  const fams = PROFILE.families, ROWS = o.rows ?? 8;
  const lab = o.labels === false ? 0 : Math.min(118, w * 0.2), legendH = o.legend === false ? 0 : 30;
  const gx = x + lab, gw = w - lab, gh = h - legendH, cw = gw / 12, rh = gh / ROWS, g = Math.max(2, Math.min(cw, rh) * 0.1);
  const rows = allocate(fams.map(F => F.metrics.reduce((a, m) => a + m.weight, 0)), ROWS);
  let s = '';
  for (let i = 0; i <= 12; i++) s += `<line x1="${f(gx + i * cw)}" x2="${f(gx + i * cw)}" y1="${f(y)}" y2="${f(y + gh)}" stroke="${t.subtle}" stroke-width="0.75"/>`;
  let ry = y;
  fams.forEach((F, fi) => {
    const H = rows[fi] * rh, cols = allocate(F.metrics.map(m => m.weight), 12);
    if (lab) s += `<line x1="${f(x)}" x2="${f(gx - 8)}" y1="${f(ry + 0.5)}" y2="${f(ry + 0.5)}" stroke="${t.strong}"/>` + text(x, ry + Math.min(17, H * 0.5), F.name, { size: Math.max(11, Math.min(13, rh * 0.42)), fill: t.text2 });
    let cx = gx;
    F.metrics.forEach((m, mi) => {
      const W = cols[mi] * cw, fs = Math.max(10, Math.min(W / 11, H / 4.2, 17));
      const rx = cx + g / 2, ryy = ry + g / 2, rw = W - g, rhh = H - g;
      if (m.pct === null) {
        s += `<rect x="${f(rx + 0.75)}" y="${f(ryy + 0.75)}" width="${f(rw - 1.5)}" height="${f(rhh - 1.5)}" fill="none" stroke="${t.control}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
        if (W > 56 && H > 30) s += text(rx + 8, ryy + fs + 4, m.name, { size: fs * 0.78, fill: t.text2, w: 500 }) + text(rx + 8, ryy + rhh - 9, 'N/D', { size: fs * 1.05, fill: t.text2, w: 600 });
      } else {
        const fill = t.pct[tierIndex(m.pct)], ink = inkOn(fill, '#121416', '#FFFFFF', o.contrastFn);
        s += `<rect x="${f(rx)}" y="${f(ryy)}" width="${f(rw)}" height="${f(rhh)}" fill="${fill}"/>`;
        if (W > 64 && H > 30) {
          s += text(rx + 8, ryy + fs + 4, m.name, { size: fs * 0.78, fill: ink, w: 500 });
          if (H > fs * 3) s += text(rx + 8, ryy + rhh - 9, `P${m.pct}`, { size: fs * 1.2, fill: ink, w: 600, tnum: true });
        }
      }
      if (o.select === m.name) s += `<rect x="${f(rx - 3)}" y="${f(ryy - 3)}" width="${f(rw + 6)}" height="${f(rhh + 6)}" fill="none" stroke="${t.selected}" stroke-width="2.5"/>`;
      cx += W;
    });
    ry += H;
  });
  if (legendH) {
    const ly = y + gh + 12;
    s += `<line x1="${f(gx)}" x2="${f(gx + gw)}" y1="${f(ly)}" y2="${f(ly)}" stroke="${t.strong}"/>`;
    const step = gw / 6;
    TIERS.forEach((T, i) => { const lx = gx + i * step; s += `<rect x="${f(lx)}" y="${f(ly + 6)}" width="10" height="10" fill="${t.pct[i]}"/>` + text(lx + 14, ly + 15, T[2], { size: 11, fill: t.text3, fam: MONO }); });
    const lx = gx + 5 * step; s += `<rect x="${f(lx + 0.75)}" y="${f(ly + 6.75)}" width="8.5" height="8.5" fill="none" stroke="${t.control}" stroke-dasharray="2 2"/>` + text(lx + 14, ly + 15, 'N/D', { size: 11, fill: t.text3, fam: MONO });
  }
  return s;
}

/** Barre mesurée : piste, repères aux quartiles, barre et chapeau à la valeur. */
export function measuredBar(t: Theme, x: number, y: number, w: number, p: number | null) {
  let s = `<line x1="${f(x)}" x2="${f(x + w)}" y1="${f(y)}" y2="${f(y)}" stroke="${t.subtle}"/>`;
  [25, 50, 75].forEach(v => s += `<line x1="${f(x + (w * v) / 100)}" x2="${f(x + (w * v) / 100)}" y1="${f(y - 3)}" y2="${f(y + 3)}" stroke="${t.strong}"/>`);
  if (p === null) return s.replace(`stroke="${t.subtle}"/>`, `stroke="${t.control}" stroke-dasharray="3 3"/>`);
  const c = t.pct[tierIndex(p)], e = x + (w * p) / 100;
  return s + `<rect x="${f(x)}" y="${f(y - 2.5)}" width="${f(e - x)}" height="5" fill="${c}"/><rect x="${f(e - 4.5)}" y="${f(y - 4.5)}" width="9" height="9" fill="${c}"/>`;
}

/** Générateur pseudo-aléatoire déterministe (Park-Miller). */
export const rng = (seed: number) => { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; };
export function population(seed = 11, n = 184) {
  const r = rng(seed), g = () => r() + r() + r() - 1.5, pts: [number, number][] = [];
  for (let i = 0; i < n; i++) { const px = Math.max(0.4, Math.min(9.6, 4.6 + g() * 3.2)); pts.push([px, Math.max(0.2, Math.min(4.8, 1 + px * 0.22 + g() * 1.2))]); }
  return pts;
}
