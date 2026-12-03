/** Graphiques de référence du livre de marque. Données fictives, calculs de démonstration seulement. */
import { contrast } from './color';
import { MONO, PROFILE, Theme, frNum, measuredBar, population, rng, tessellation, text, tierIndex } from './viz';

const svg = (w: number, h: number, t: Theme, body: string, label: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="${label}"><rect width="${w}" height="${h}" fill="${t.surface}"/>${body}</svg>`;
const metrics = PROFILE.families.flatMap(F => F.metrics);

export function percentileRows(t: Theme) {
  let s = text(20, 30, 'Percentiles, milieux centraux, Division A 2025-26', { size: 13, fill: t.text2, w: 600 });
  metrics.forEach((m, i) => {
    const y = 64 + i * 34;
    s += text(20, y, m.name, { size: 13, fill: t.text2 }) + measuredBar(t, 20, y + 12, 360, m.pct) +
      text(460, y + 16, m.pct === null ? 'N/D' : `P${m.pct}`, { size: 14, fill: m.pct === null ? t.text3 : t.text1, w: 600, anchor: 'end', tnum: true });
  });
  return svg(480, 64 + metrics.length * 34, t, s, 'Barres de percentile');
}

export function tessellationFigure(t: Theme, w = 620, h = 400) {
  return svg(w, h, t, tessellation(t, 20, 20, w - 40, h - 40, { select: 'Passes progressives', contrastFn: contrast }), 'Tessellation de profil');
}

export function radar(t: Theme) {
  const cx = 260, cy = 190, R = 130, axes = metrics.filter(m => m.pct !== null).slice(0, 8);
  const pt = (i: number, v: number) => { const a = -Math.PI / 2 + (i / axes.length) * Math.PI * 2; return [cx + Math.cos(a) * R * v / 100, cy + Math.sin(a) * R * v / 100]; };
  let s = '';
  [25, 50, 75, 100].forEach(v => s += `<polygon points="${axes.map((_, i) => pt(i, v).join(',')).join(' ')}" fill="none" stroke="${v === 50 ? t.strong : t.subtle}" stroke-width="${v === 50 ? 1.2 : 0.8}"/>`);
  axes.forEach((m, i) => { const [x, y] = pt(i, 100), [lx, ly] = pt(i, 118); s += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="${t.subtle}"/>` + text(lx, ly + 4, m.name, { size: 11, fill: t.text2, anchor: lx < cx - 5 ? 'end' : lx > cx + 5 ? 'start' : 'middle' }); });
  const other = [62, 70, 81, 58, 69, 74, 55, 60];
  const poly = (vals: number[], c: string, dash = '') => `<polygon points="${vals.map((v, i) => pt(i, v).join(',')).join(' ')}" fill="${c}" fill-opacity="0.14" stroke="${c}" stroke-width="2"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
  s += poly(other, t.series[1], '5 3') + poly(axes.map(m => m.pct as number), t.series[0]);
  s += `<rect x="20" y="372" width="14" height="3" fill="${t.series[0]}"/>` + text(40, 377, 'É. Marchetti', { size: 12, fill: t.text1 }) + `<line x1="150" x2="164" y1="373.5" y2="373.5" stroke="${t.series[1]}" stroke-width="3" stroke-dasharray="5 3"/>` + text(170, 377, 'M. Rivaud', { size: 12, fill: t.text1 }) + text(500, 377, 'anneau 50 = médiane', { size: 11, fill: t.text3, anchor: 'end' });
  return svg(520, 390, t, s, 'Radar de percentiles, deux joueurs');
}

export function scatter(t: Theme) {
  const pts = population(), W = 520, H = 340, l = 54, b = 300, top = 20, r = 500;
  const sx = (v: number) => l + (v / 10) * (r - l), sy = (v: number) => b - (v / 5) * (b - top);
  let s = '';
  for (let v = 0; v <= 10; v += 2.5) s += `<line x1="${sx(v)}" x2="${sx(v)}" y1="${top}" y2="${b}" stroke="${t.subtle}"/>` + text(sx(v), b + 17, frNum(v, 1), { size: 11, fill: t.text3, anchor: 'middle', fam: MONO });
  for (let v = 0; v <= 5; v++) s += `<line x1="${l}" x2="${r}" y1="${sy(v)}" y2="${sy(v)}" stroke="${t.subtle}"/>` + text(l - 8, sy(v) + 4, String(v), { size: 11, fill: t.text3, anchor: 'end', fam: MONO });
  const rank = pts.map((p, i) => [p[0] / 9.6 + p[1] / 4.8, i]).sort((a, b2) => b2[0] - a[0]);
  const top12 = new Set(rank.slice(0, 12).map(v => v[1])), focus = rank[0][1];
  pts.forEach((p, i) => { if (!top12.has(i)) s += `<circle cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" r="2.8" fill="${t.context}" fill-opacity="0.7"/>`; });
  pts.forEach((p, i) => { if (top12.has(i)) s += `<rect x="${(sx(p[0]) - 4).toFixed(1)}" y="${(sy(p[1]) - 4).toFixed(1)}" width="8" height="8" fill="${t.series[0]}"/>`; });
  const f = pts[focus];
  s += `<rect x="${sx(f[0]) - 9}" y="${sy(f[1]) - 9}" width="18" height="18" fill="none" stroke="${t.selected}" stroke-width="2"/>` + text(sx(f[0]) - 14, sy(f[1]) - 4, 'É. Marchetti', { size: 12, fill: t.text1, anchor: 'end', w: 600 });
  s += text(l, H - 4, 'Passes progressives par 90', { size: 11.5, fill: t.text2 }) + text(l - 44, 12, 'Courses progressives par 90', { size: 11.5, fill: t.text2 });
  s += `<circle cx="${r - 160}" cy="${H - 8}" r="3" fill="${t.context}"/>` + text(r - 152, H - 4, '184 joueurs', { size: 11, fill: t.text3 }) + `<rect x="${r - 82}" y="${H - 12}" width="8" height="8" fill="${t.series[0]}"/>` + text(r - 70, H - 4, 'sélection (12)', { size: 11, fill: t.text3 });
  return svg(W, H + 4, t, s, 'Nuage de points avec population de comparaison');
}

export function distribution(t: Theme) {
  const r = rng(5), vals = Array.from({ length: 184 }, () => Math.max(0.3, Math.min(9.7, 4.4 + (r() + r() + r() - 1.5) * 3)));
  const W = 520, l = 20, rr = 500, base = 120, sx = (v: number) => l + (v / 10) * (rr - l);
  const bins = new Map<number, number>(); let s = '';
  vals.forEach(v => { const k = Math.round(sx(v) / 7); const n = bins.get(k) ?? 0; bins.set(k, n + 1); s += `<circle cx="${k * 7}" cy="${base - 4 - n * 6.4}" r="2.8" fill="${t.context}"/>`; });
  const med = [...vals].sort((a, b) => a - b)[92];
  s += `<line x1="${sx(med)}" x2="${sx(med)}" y1="14" y2="${base + 4}" stroke="${t.strong}" stroke-dasharray="3 3"/>` + text(sx(med) + 5, 22, `médiane ${frNum(med, 1)}`, { size: 11, fill: t.text3 });
  s += `<line x1="${l}" x2="${rr}" y1="${base + 4}" y2="${base + 4}" stroke="${t.strong}"/>`;
  [0, 2.5, 5, 7.5, 10].forEach(v => s += text(sx(v), base + 20, frNum(v, 1), { size: 11, fill: t.text3, anchor: 'middle', fam: MONO }));
  const p = 8.1; s += `<rect x="${sx(p) - 5}" y="${base - 30}" width="10" height="10" fill="${t.series[0]}"/><rect x="${sx(p) - 9}" y="${base - 34}" width="18" height="18" fill="none" stroke="${t.selected}" stroke-width="2"/>` + text(sx(p), base - 42, 'É. Marchetti, 8,1 (P91)', { size: 12, fill: t.text1, anchor: 'middle', w: 600 });
  s += text(l, base + 40, 'Passes progressives par 90, 184 milieux centraux', { size: 11.5, fill: t.text2 });
  return svg(W, base + 50, t, s, 'Distribution de la population');
}

export function comparison(t: Theme) {
  const rows: [string, number | null, number | null][] = [['Passes progressives', 91, 74], ['Courses progressives', 84, 88], ['Passes clés', 77, 61], ['Ballons récupérés', 72, 80], ['Duels aériens', null, 45]];
  const l = 170, w = 280; let s = '';
  [0, 25, 50, 75, 100].forEach(v => s += `<line x1="${l + w * v / 100}" x2="${l + w * v / 100}" y1="40" y2="${44 + rows.length * 36}" stroke="${v === 50 ? t.strong : t.subtle}"/>` + text(l + w * v / 100, 30, String(v), { size: 11, fill: t.text3, anchor: 'middle', fam: MONO }));
  rows.forEach((row, i) => {
    const y = 62 + i * 36; s += text(20, y + 4, row[0], { size: 12.5, fill: t.text2 });
    const [a, b] = [row[1], row[2]];
    if (a !== null && b !== null) s += `<line x1="${l + w * a / 100}" x2="${l + w * b / 100}" y1="${y}" y2="${y}" stroke="${t.strong}" stroke-width="2"/>`;
    if (a !== null) s += `<circle cx="${l + w * a / 100}" cy="${y}" r="6" fill="${t.series[0]}"/>`; else s += `<circle cx="${l + w / 2}" cy="${y}" r="5.5" fill="none" stroke="${t.series[0]}" stroke-dasharray="2 2"/>` + text(l + w / 2 + 12, y + 4, 'N/D', { size: 11, fill: t.text3 });
    if (b !== null) s += `<rect x="${l + w * b / 100 - 5.5}" y="${y - 5.5}" width="11" height="11" fill="${t.series[1]}"/>`;
  });
  const ly = 52 + rows.length * 36 + 12;
  s += `<circle cx="26" cy="${ly}" r="5" fill="${t.series[0]}"/>` + text(36, ly + 4, 'É. Marchetti', { size: 12, fill: t.text1 }) + `<rect x="140" y="${ly - 5}" width="10" height="10" fill="${t.series[1]}"/>` + text(156, ly + 4, 'M. Rivaud', { size: 12, fill: t.text1 }) + text(450, ly + 4, 'percentiles du rôle', { size: 11, fill: t.text3, anchor: 'end' });
  return svg(470, ly + 14, t, s, 'Comparaison de deux joueurs');
}

export function teamSmallMultiples(t: Theme) {
  const cats = [['Possession', 64, 55], ['Pressing', 81, 50], ['Progression', 58, 50], ['Création', 47, 50], ['Défense surface', 72, 50], ['Coups de pied arrêtés', 39, 50]];
  let s = text(20, 26, 'Ville-Marine FC, rang en percentile parmi 20 équipes', { size: 12.5, fill: t.text2, w: 600 });
  cats.forEach((c, i) => {
    const col = i % 3, row = Math.floor(i / 3), x = 20 + col * 160, y = 50 + row * 86, p = c[1] as number;
    s += text(x, y, c[0] as string, { size: 12, fill: t.text2 }) + `<rect x="${x}" y="${y + 12}" width="140" height="22" fill="${t.raised}"/><rect x="${x}" y="${y + 12}" width="${1.4 * p}" height="22" fill="${t.pct[tierIndex(p)]}"/><line x1="${x + 70}" x2="${x + 70}" y1="${y + 8}" y2="${y + 38}" stroke="${t.text3}" stroke-dasharray="2 2"/>` + text(x + 140, y + 56, `P${p}`, { size: 13, fill: t.text1, w: 600, anchor: 'end', tnum: true });
  });
  s += text(20, 230, 'Trait pointillé : médiane de la ligue', { size: 11, fill: t.text3 });
  return svg(500, 240, t, s, "Analyse d'équipe en petits multiples");
}

export function trend(t: Theme) {
  const seasons = ['2020-21', '2021-22', '2022-23', '2023-24', '2024-25', '2025-26'], vals: (number | null)[] = [4.1, 4.9, null, 6.2, 7.0, 8.1], ci = [0.9, 0.8, 0, 0.7, 0.6, 0.6];
  const l = 50, r = 460, top = 24, b = 210, sx = (i: number) => l + i * (r - l) / 5, sy = (v: number) => b - (v / 10) * (b - top);
  let s = '';
  [0, 2.5, 5, 7.5, 10].forEach(v => s += `<line x1="${l}" x2="${r}" y1="${sy(v)}" y2="${sy(v)}" stroke="${t.subtle}"/>` + text(l - 8, sy(v) + 4, frNum(v, 1), { size: 11, fill: t.text3, anchor: 'end', fam: MONO }));
  seasons.forEach((ss, i) => s += text(sx(i), b + 18, ss, { size: 11, fill: t.text3, anchor: 'middle', fam: MONO }));
  const segs = [[0, 1], [3, 4, 5]];
  segs.forEach(seg => {
    const up = seg.map(i => `${sx(i)},${sy((vals[i] as number) + ci[i])}`), dn = seg.slice().reverse().map(i => `${sx(i)},${sy((vals[i] as number) - ci[i])}`);
    s += `<polygon points="${[...up, ...dn].join(' ')}" fill="${t.series[0]}" fill-opacity="${t.intervalAlpha}"/>` + `<polyline points="${seg.map(i => `${sx(i)},${sy(vals[i] as number)}`).join(' ')}" fill="none" stroke="${t.series[0]}" stroke-width="2.2"/>`;
    seg.forEach(i => s += `<circle cx="${sx(i)}" cy="${sy(vals[i] as number)}" r="4" fill="${t.series[0]}"/>`);
  });
  s += `<rect x="${sx(2) - 18}" y="${top}" width="36" height="${b - top}" fill="none" stroke="${t.control}" stroke-dasharray="3 3"/>` + text(sx(2), sy(5.5), 'N/D', { size: 12, fill: t.text2, anchor: 'middle', w: 600 }) + text(sx(2), sy(5.5) + 15, '< 900 min', { size: 10.5, fill: t.text3, anchor: 'middle' });
  s += text(sx(5) - 6, sy(8.1) - 12, '8,1', { size: 12, fill: t.text1, anchor: 'end', w: 600 }) + text(l, 14, 'Passes progressives par 90, bande : intervalle à 80 %', { size: 11.5, fill: t.text2 });
  return svg(500, 236, t, s, 'Tendance historique avec intervalle');
}

export function missingData(t: Theme) {
  let s = text(20, 28, 'Une valeur absente reste absente', { size: 13, fill: t.text1, w: 600 });
  s += text(20, 62, 'Duels aériens', { size: 12.5, fill: t.text2 }) + measuredBar(t, 20, 76, 300, null) + text(400, 80, 'N/D', { size: 14, fill: t.text3, w: 600, anchor: 'end' });
  s += `<rect x="20" y="104" width="110" height="64" fill="none" stroke="${t.control}" stroke-width="1.5" stroke-dasharray="4 3"/>` + text(30, 124, 'Duels aériens', { size: 11.5, fill: t.text2, w: 500 }) + text(30, 158, 'N/D', { size: 15, fill: t.text2, w: 600 });
  s += text(150, 124, 'Jamais 0, jamais une moyenne,', { size: 12, fill: t.text2 }) + text(150, 142, 'jamais une barre vide sans libellé.', { size: 12, fill: t.text2 }) + text(150, 160, 'La raison suit si elle est connue.', { size: 12, fill: t.text3 });
  return svg(420, 184, t, s, 'Données manquantes');
}

export const CHARTS: [string, (t: Theme) => string, string][] = [
  ['Percentile bars', percentileRows, 'The default reading of a profile. Track with quartile ticks, bar and cap in the tier colour, value printed at the right in tabular figures. Population and period are stated in the title.'],
  ['Radar', radar, 'Only to compare the shape of at most two profiles, never as the main reading. Fixed axis order, 0 to 100 scale, the 50 ring drawn stronger, the second player dashed, values available in a table beside it.'],
  ['Scatter plot', scatter, 'The population is drawn in the context grey, the shortlist in series 1 with square marks, and the opened player outlined in copper because it is selected, not because it performs. Direct labels, rounded ticks.'],
  ['Distribution', distribution, 'Every player of the comparison group as one dot; the median dashed; the player marked and labelled with value and percentile.'],
  ['Player comparison', comparison, 'Dumbbells on the role-percentile scale; series 1 round, series 2 square, so the pair is readable without colour. Missing values are hollow and labelled.'],
  ['Team analysis', teamSmallMultiples, 'Small multiples on one scale with the league median marked. Ranks among a stated number of teams, not adjectives.'],
  ['Historical trend', trend, 'Line with its interval band in the series colour at the interval opacity. A season without enough minutes breaks the line and is labelled; it is never interpolated.'],
  ['Missing data', missingData, 'Dashed outline and the label "N/D", in charts and tiles alike.'],
];
