/** Livre de marque : une page HTML autonome générée depuis les jetons, le logo, les graphiques et les modèles. */
import { contrastChecks, copperChecks, cvdChecks } from './audit';
import { CHARTS } from './charts';
import { contrast, hexToRgb255 } from './color';
import { INK, INLAY, InkName, LOCKUP, SEAM, T_BOX, horizontalParts, horizontalSvg, isMono, symbolSvg, master, markPaths, pixelSvg, symbolGroup, tileSvg, verticalSvg, wordmarkSvg } from './logo';
import * as TPL from './templates';
import { Tokens } from './tokens';
import { MONO, SANS, SERIF, TIERS, Theme, ThemeName, esc, tessellation, theme } from './viz';

export const BOOK_VERSION = '1.0';
const TPL_TILE = (k: 'app' | 'app-rounded' | 'avatar') => tileSvg(1024, k);
const isMonoName = isMono;
/** Retire titre et attributs d'accessibilité de la racine, et passe les var() des attributs fill/stroke en style (seule forme fiable). */
const strip = (svg: string) => svg.replace(/<title[^>]*>[^<]*<\/title>/, '')
  .replace(/^(\s*<svg\b[^>]*?)\s(?:role|aria-label|aria-labelledby)="[^"]*"/, '$1').replace(/^(\s*<svg\b[^>]*?)\s(?:role|aria-label|aria-labelledby)="[^"]*"/, '$1')
  .replace(/<([a-z]+)\b([^>]*?)(\/?)>/g, (tag, name: string, attrs: string, close: string) => {
    const css: string[] = [];
    const rest = attrs.replace(/\s(fill|stroke)="(var\([^"]+\))"/g, (_m, k: string, val: string) => { css.push(`${k}:${val}`); return ''; });
    if (!css.length) return tag;
    return /\sstyle="/.test(rest) ? `<${name}${rest.replace(/\sstyle="([^"]*)"/, (_m, st: string) => ` style="${st};${css.join(';')}"`)}${close}>` : `<${name}${rest} style="${css.join(';')}"${close}>`;
  });
/** Insère un SVG avec un libellé accessible et une taille d'affichage. */
const fig = (svg: string, label: string, style = 'width:100%;height:auto') =>
  strip(svg).replace(/<svg\b([^>]*)>/, (_m, a: string) => `<svg role="img" aria-label="${esc(label)}" style="${style};display:block"${a.replace(/\s(?:width|height)="[^"]*"/g, '')}>`);
const swatch = (name: string, hex: string, note = '') => {
  const ink = contrast(hex, '#121416') >= contrast(hex, '#FFFFFF') ? '#121416' : '#FFFFFF';
  return `<div class="sw"><div class="chip" style="background:${hex};color:${ink}"><span>${hex}</span></div><div class="swl"><b>${esc(name)}</b><span class="m">rgb ${hexToRgb255(hex).join(' ')}</span>${note ? `<span>${esc(note)}</span>` : ''}</div></div>`;
};
const rule = (level: 'MUST' | 'SHOULD' | 'MAY' | 'MUST NOT', s: string) => `<li><span class="lvl lvl-${level.replace(' ', '-').toLowerCase()}">${level}</span> ${s}</li>`;

function construction() {
  const m = master('positive'), k = 10, pad = 30, side = 190, W = T_BOX.w * k + pad * 2 + side, H = T_BOX.h * k + pad * 2;
  const X = (u: number) => pad + (u - T_BOX.x) * k, Y = (u: number) => pad + (u - T_BOX.y) * k;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="var(--surface)"/>`;
  s += `<g transform="translate(${pad - T_BOX.x * k} ${pad - T_BOX.y * k}) scale(${k})">`;
  for (let x = 4; x <= 44; x += 2) s += `<line x1="${x}" x2="${x}" y1="6" y2="42" stroke="var(--line2)" stroke-width="${x % 4 === 0 ? 0.08 : 0.04}"/>`;
  for (let y = 6; y <= 42; y += 2) s += `<line x1="4" x2="44" y1="${y}" y2="${y}" stroke="var(--line2)" stroke-width="${(y - 6) % 4 === 0 ? 0.08 : 0.04}"/>`;
  s += `<g opacity="0.9">${markPaths(m, { body: 'var(--ink)', inlay: 'var(--copper)' }, false)}</g>`;
  s += `<g fill="none" stroke="var(--info)" stroke-width="0.12" stroke-dasharray="0.5 0.4"><line x1="4" x2="44" y1="16" y2="16"/><line x1="16" x2="16" y1="16" y2="42"/><line x1="32" x2="32" y1="16" y2="42"/><line x1="24" x2="24" y1="6" y2="42"/></g></g>`;
  const lx = X(44) + 24;
  const lab = (y: number, t: string, from: number) => `<line x1="${from}" x2="${lx - 6}" y1="${y}" y2="${y}" stroke="var(--info)" stroke-width="0.8"/><text x="${lx}" y="${y + 4}" font-family="${MONO}" font-size="12.5" fill="var(--ink2)">${esc(t)}</text>`;
  s += lab(Y(11), 'barre : 10 unités', X(44)) + lab(Y(15.75), `incrustation ${INLAY} × ${INLAY}`, X(27.5)) + lab(Y(30), 'fût : 2 × 8 unités', X(32)) + lab(Y(38), `joint ${SEAM.positive} / ${String(SEAM.reverse).replace('.', ',')}`, X(25.2));
  s += `<text x="${pad}" y="${H - 9}" font-family="${MONO}" font-size="12" fill="var(--ink3)">grille 40 × 36 unités, module 2</text>`;
  return s + '</svg>';
}
function clearSpace() {
  const p = horizontalParts('onLight'), k = 4, x = 10 * k, W = p.width * k + x * 2, H = p.height * k + x * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="var(--surface)"/><rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" fill="none" stroke="var(--info)" stroke-dasharray="4 3"/><rect x="${x}" y="${x}" width="${p.width * k}" height="${p.height * k}" fill="none" stroke="var(--line)"/>` +
    `<g transform="translate(${x} ${x}) scale(${k})">${p.body.replace(/#121416/g, 'var(--ink)').replace(/#9A5730/g, 'var(--copper)')}</g>` +
    [[x / 2, H / 2], [W - x / 2, H / 2], [W / 2, x / 2 + 4], [W / 2, H - x / 2 + 4]].map(([a, b]) => `<text x="${a}" y="${b}" font-family="${MONO}" font-size="13" fill="var(--info)" text-anchor="middle">x</text>`).join('') + '</svg>';
}
function misuse() {
  const p = horizontalParts('onLight'), box = (inner: string, label: string, bg = 'var(--surface)') =>
    `<figure class="dont">${fig(`<svg viewBox="0 0 ${Math.ceil(p.width) + 24} ${p.height + 24}"><rect width="100%" height="100%" fill="${bg}"/><g transform="translate(12 12)">${inner}</g></svg>`, 'Incorrect: ' + label)}<figcaption><span class="lvl lvl-must-not">MUST NOT</span> ${esc(label)}</figcaption></figure>`;
  const body = p.body.replace(/#121416/g, 'var(--ink)').replace(/#9A5730/g, 'var(--copper)');
  const busy = `<defs><pattern id="busy" width="14" height="14" patternUnits="userSpaceOnUse"><rect width="14" height="14" fill="#C9C1B3"/><path d="M0 14L14 0" stroke="#7A8590" stroke-width="5"/></pattern></defs>`;
  return [
    box(`<g transform="scale(1.1 0.7) translate(0 8)">${body}</g>`, 'Stretch, condense or skew the logo.'),
    box(body.replace(/var\(--copper\)/g, '#3A7BB2').replace(/var\(--ink\)/g, '#427FAC'), 'Recolour it outside the approved inks.'),
    box(`<g transform="rotate(-8 60 18)">${body}</g>`, 'Rotate it or set it on a curve.'),
    box(`<g style="filter:drop-shadow(2px 3px 2px rgb(0 0 0 / .55))">${body}</g>`, 'Add shadows, glows, bevels or gradients.'),
    box(`${busy}<rect x="-12" y="-12" width="${p.width + 24}" height="${p.height + 24}" fill="url(#busy)"/>${body}`, 'Place it on a busy image or pattern.'),
    box(`${symbolGroup('onLight').replace(/#121416/g, 'var(--ink)').replace(/#9A5730/g, 'var(--copper)')}<text x="${T_BOX.w + LOCKUP.gap}" y="27" font-family="Georgia, serif" font-size="24" fill="var(--ink)">Tessera</text>`, 'Retype the wordmark in any font.'),
  ].join('');
}
function scaleTable(tk: Tokens) {
  const names = [...new Set(tk.paths('typography').map(p => p.split('.')[1]))];
  return `<div class="tablewrap"><table><thead><tr><th>Token</th><th>Sample</th><th>Family</th><th class="n">Weight</th><th class="n">Size / line</th><th class="n">Tracking</th><th>Use</th></tr></thead><tbody>${names.map(n => {
    const v = tk.value(`typography.${n}`) as { fontFamily: string[]; fontWeight: number; fontSize: { value: number }; lineHeight: number; letterSpacing: { value: number } };
    const ext = (tk.flat.get(`typography.${n}`)!.$extensions?.['com.tessera'] ?? {}) as { fontFeatureSettings?: string; pt?: number };
    const size = Math.min(v.fontSize.value, 40), fam = v.fontFamily.map(f => (/\s/.test(f) ? `'${f}'` : f)).join(',');
    const sample = n.startsWith('stat') ? '74,3' : n === 'table' || n === 'report-table' ? '2 184 min · P91' : n === 'mono' ? 'xG 0,31 · n = 184' : n.startsWith('display') || n.includes('title') || n.includes('headline') ? 'Evidence, assembled.' : 'Passes progressives par 90';
    return `<tr><td class="m">${n}</td><td><span style="font:${v.fontWeight} ${size}px/${v.lineHeight} ${fam};letter-spacing:${v.letterSpacing.value}px;${ext.fontFeatureSettings ? `font-feature-settings:${ext.fontFeatureSettings};` : ''}white-space:nowrap">${sample}</span></td><td>${esc(v.fontFamily[0])}</td><td class="n">${v.fontWeight}</td><td class="n">${String(v.fontSize.value).replace('.', ',')} / ${String(Math.round(v.fontSize.value * v.lineHeight * 10) / 10).replace('.', ',')}${ext.pt ? ` <span class="muted">(${String(ext.pt).replace('.', ',')} pt)</span>` : ''}</td><td class="n">${String(v.letterSpacing.value).replace('.', ',')}</td><td>${esc(tk.flat.get(`typography.${n}`)!.$description ?? '')}</td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function ladder(tk: Tokens, name: ThemeName) {
  const g = (grp: string) => tk.paths(`color.${name}.${grp}`).map(p => swatch(`${grp}.${p.split('.').pop()}`, tk.hex(p))).join('');
  return `<div class="ladder"><h4>${name[0].toUpperCase() + name.slice(1)}</h4>${g('background')}${g('border')}${g('text')}${g('interactive')}</div>`;
}
function dataPalette(t: Theme) {
  return `<div class="pal"><h4>${t.name}</h4><div class="row">${t.pct.map((c, i) => `<div class="tile" style="background:${c};color:${contrast(c, '#121416') >= contrast(c, '#FFFFFF') ? '#121416' : '#FFF'}">${TIERS[i][2]}</div>`).join('')}<div class="tile nd" style="border-color:${t.control};color:${t.text2};background:${t.surface}">N/D</div></div>
  <div class="row s">${t.series.map((c, i) => `<div><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">${[`<circle cx="8" cy="8" r="6" fill="${c}"/>`, `<rect x="2" y="2" width="12" height="12" fill="${c}"/>`, `<path d="M8 1.5L14.5 14H1.5Z" fill="${c}"/>`, `<path d="M8 1L15 8L8 15L1 8Z" fill="${c}"/>`][i]}</svg><span class="m">S${i + 1} ${c}</span></div>`).join('')}<div><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><circle cx="8" cy="8" r="5" fill="${t.context}"/></svg><span class="m">context ${t.context}</span></div></div>
  <div class="row q">${t.seq.map(c => `<div style="background:${c}" title="${c}"></div>`).join('')}</div></div>`;
}

const VOICE: [string, string, string][] = [
  ['Interface', 'Short, French, exact. Name the population and the period next to a value. Verbs on buttons.', '« Comparer » · « P91, 184 milieux centraux, Division A 2025-26 » · « Donnée indisponible pour cette saison »'],
  ['Landing page', 'State what the product does, then show it. No superlatives, no promises about results.', '“Percentiles, tactical roles and similar profiles, side by side. Every number states its population and its period.”'],
  ['LinkedIn', 'One observation per post, one figure, its source and its limit. Fictional or public-domain examples until data rights are confirmed.', '“A 91st percentile says where a player sits among 184 peers. It does not say whether he fits your system.”'],
  ['Reports', 'Findings first, method after, limits always. The report informs a decision; it does not make it.', '« Ce rapport éclaire une décision de recrutement ; il ne remplace pas une observation en direct. »'],
  ['Sales presentations', 'Show the method and a real screen. Never cite clients, partners or results that do not exist.', '“What Tessera shows, how it is computed, where it stops.”'],
  ['Email', 'One purpose per message, a clear subject, a plain signature. No countdowns, no false urgency.', 'Objet : « Votre accès Tessera est prêt »'],
  ['Support', 'Acknowledge, explain the cause if known, give the next step and a time frame you can keep.', '« La saison 2025-26 de cette ligue arrive lundi avec la mise à jour hebdomadaire. »'],
  ['Technical documentation', 'English, precise, reproducible. Formulas, sample sizes, validation windows, known failure modes.', '“Percentiles are computed within role and league for players above 900 minutes.”'],
];
const AVOID = ['Revolutionary', 'Guaranteed', 'AI-powered magic', 'Find the next superstar', 'Perfect predictions', 'Game-changing', 'Unlock', 'Secret sauce'];

export function brandBook(tk: Tokens): string {
  const dark = theme(tk, 'dark'), light = theme(tk, 'light'), paper = theme(tk, 'paper');
  const cc = contrastChecks(tk), cvd = cvdChecks(tk), cop = copperChecks(tk);
  const core: [string, string, string][] = [['Obsidian', 'color.core.obsidian', 'Ground of the dark theme, ink of the light themes'], ['Graphite', 'color.core.graphite', 'Raised surfaces in dark'], ['Ivory', 'color.core.ivory', 'Ink on dark, paper ground'], ['Mineral Copper', 'color.core.mineral-copper', 'Accent on dark grounds'], ['Burnished Copper', 'color.core.burnished-copper', 'Accent on light grounds']];
  const plain = (svg: string) => svg.replace(/ id="field-/g, ' data-field="').replace(/<title>[^<]*<\/title>/, '').replace(/<!--[\s\S]*?-->/, '');
  const tpl = (svg: string, label: string) => `<figure class="tpl">${fig(plain(svg), label)}<figcaption>${esc(label)}</figcaption></figure>`;
  const nav: [string, string][] = [['foundations', 'Foundations'], ['logo', 'Logo'], ['colour', 'Colour'], ['type', 'Typography'], ['graphics', 'Graphics'], ['layout', 'Layout & motion'], ['product', 'Product'], ['dataviz', 'Data visualisation'], ['a11y', 'Accessibility'], ['voice', 'Voice'], ['templates', 'Templates'], ['governance', 'Governance']];
  const v = (p: string) => tk.hex(p);
  const cssTheme = (t: Theme) => `--canvas:${t.canvas};--surface:${t.surface};--raised:${t.raised};--line:${t.subtle};--line2:${t.strong};--control:${t.control};--ink:${t.text1};--ink2:${t.text2};--ink3:${t.text3};--copper:${t.accent};--copper-hover:${t.accentHover};--on-copper:${t.onAccent};--focus:${t.focus};--info:${t.info};--neg:${t.negative};--pos:${t.positive};--warn:${t.warning}`;
  const textPass = cc.filter(c => c.min === 4.5), uiPass = cc.filter(c => c.min === 3);

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tessera Brand Book</title>
<meta name="description" content="Tessera brand book ${BOOK_VERSION}: logo, colour, typography, data visualisation, voice, templates and governance.">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@112.5,600&family=IBM+Plex+Mono:wght@400;500&family=IBM+Plex+Sans:wght@400;500;600&family=Newsreader:opsz,wght@6..72,400;6..72,500&display=swap" rel="stylesheet">
<style>
:root{${cssTheme(light)};color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${cssTheme(dark)};color-scheme:dark}}
:root[data-theme="dark"]{${cssTheme(dark)};color-scheme:dark}
*{box-sizing:border-box;min-width:0}
html{overflow-x:clip;scroll-padding-top:72px}
body{margin:0;background:var(--canvas);color:var(--ink);font:400 15px/1.55 ${SANS};-webkit-font-smoothing:antialiased}
svg{overflow:hidden}
a{color:var(--ink);text-underline-offset:3px}
a:focus-visible,button:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.top{position:sticky;top:0;z-index:5;background:var(--canvas);border-bottom:1px solid var(--line)}
.top .in{display:flex;align-items:center;gap:20px;height:56px}
.top nav{display:flex;gap:16px;overflow-x:auto;scrollbar-width:none;flex:1}
.top nav a{color:var(--ink2);text-decoration:none;font-size:13px;white-space:nowrap;padding:6px 0}
.top nav a:hover{color:var(--ink)}
.top button{font:500 12px ${SANS};color:var(--ink2);background:none;border:1px solid var(--control);border-radius:3px;padding:5px 10px;cursor:pointer;flex:none}
.in{max-width:1240px;margin:0 auto;padding:0 max(4vw,16px)}
header.cover{padding:88px 0 72px;border-bottom:1px solid var(--line)}
.status{display:inline-block;font:500 12px/1 ${MONO};color:var(--ink2);border:1px solid var(--control);padding:7px 10px;border-radius:3px;margin-bottom:40px}
h1{font:500 clamp(40px,7vw,72px)/1.04 ${SERIF};letter-spacing:-0.02em;margin:28px 0 16px}
h2{font:500 clamp(30px,4vw,44px)/1.1 ${SERIF};letter-spacing:-0.015em;margin:0 0 12px}
h3{font:600 18px/1.35 ${SANS};margin:44px 0 12px}
h4{font:600 13px/1.3 ${SANS};margin:0 0 10px;color:var(--ink2);text-transform:capitalize}
p,li{max-width:72ch;color:var(--ink2)}
p.lead{font:400 19px/1.55 ${SANS};color:var(--ink)}
section{padding:80px 0;border-bottom:1px solid var(--line)}
.kicker{font:500 12px ${MONO};color:var(--copper);letter-spacing:.04em;text-transform:uppercase;margin-bottom:12px}
.grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:24px}
.grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px}
.grid4{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:4px;padding:20px}
.stage{border-radius:4px;padding:44px 32px;display:flex;align-items:center;justify-content:center;min-height:180px}
.stage.d{background:${v('color.core.obsidian')}}.stage.l{background:${v('color.core.ivory')}}.stage.w{background:#FFF;border:1px solid var(--line)}.stage.g{background:${v('color.core.graphite')}}
.stage{border:1px solid var(--line)}.stage svg{max-width:100%}
.cap{font:400 12.5px/1.45 ${SANS};color:var(--ink3);margin-top:8px}
.m{font-family:${MONO};font-size:12px}
.muted{color:var(--ink3)}
.n{text-align:right;font-variant-numeric:tabular-nums}
ul.rules{list-style:none;padding:0;margin:12px 0}
ul.rules li{margin:8px 0;padding-left:0}
.lvl{display:inline-block;font:600 12px/1 ${MONO};padding:3px 5px;border-radius:2px;margin-right:6px;border:1px solid currentColor;vertical-align:1px}
.lvl-must{color:var(--ink)}.lvl-should{color:var(--info)}.lvl-may{color:var(--ink3)}.lvl-must-not{color:var(--neg)}
.sw{display:flex;gap:12px;align-items:center;margin:6px 0}
.chip{width:88px;height:44px;border-radius:3px;border:1px solid var(--line);display:flex;align-items:flex-end;padding:4px 6px;font:500 12px ${MONO};flex:none}
.swl{display:flex;flex-direction:column;font-size:12.5px;line-height:1.35}.swl b{font-weight:600;color:var(--ink)}.swl span{color:var(--ink3)}
.core{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px}
.core .big{height:150px;border-radius:4px;padding:14px;display:flex;flex-direction:column;justify-content:flex-end;font:500 13px ${SANS};border:1px solid var(--line)}
.core .big span{font:400 12px ${MONO};opacity:.85}
.ladders{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:24px}
.pal{margin-bottom:24px}.pal .row{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0}
.pal .tile{flex:1 1 70px;height:54px;border-radius:2px;display:flex;align-items:flex-end;padding:6px;font:600 12px ${MONO}}
.pal .tile.nd{border:1.5px dashed}
.pal .s>div{display:flex;gap:6px;align-items:center;margin-right:14px}
.pal .q div{flex:1;height:22px}.pal .q{gap:0}
.tablewrap{overflow-x:auto;border:1px solid var(--line);border-radius:4px;background:var(--surface)}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{text-align:left;padding:8px 12px;border-bottom:1px solid var(--line);vertical-align:middle}
th{font-weight:600;color:var(--ink2);background:var(--surface);font-size:12px}
tr:last-child td{border-bottom:0}
.dont{margin:0}.dont figcaption,.tpl figcaption{font-size:12.5px;color:var(--ink2);margin-top:8px}
.tpl{margin:0}.tpl svg{border:1px solid var(--line);border-radius:3px}
.chart{background:var(--surface);border:1px solid var(--line);border-radius:4px;padding:12px}
.chart h4{text-transform:none;color:var(--ink)}
.pixel{display:flex;gap:28px;align-items:flex-end;flex-wrap:wrap}
.pixel div{text-align:center;font:400 12px ${MONO};color:#5C5F60}
.pixel svg{image-rendering:pixelated;display:block;margin:0 auto 6px}
.btn{display:inline-flex;align-items:center;height:36px;padding:0 16px;border-radius:3px;font:600 15px/1 ${SANS};border:1px solid transparent}
.demo-d{${cssTheme(dark)};background:var(--canvas);color:var(--ink);border-radius:4px;padding:24px}
.demo-l{${cssTheme(light)};background:var(--canvas);color:var(--ink);border-radius:4px;padding:24px;border:1px solid var(--line)}
.demo-p{${cssTheme(paper)};background:var(--canvas);color:var(--ink);border-radius:4px;padding:24px;border:1px solid var(--line)}
.demo-d .row,.demo-l .row,.demo-p .row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:10px 0}
.b-p{background:var(--copper);color:var(--on-copper)}.b-h{background:var(--copper-hover);color:var(--on-copper)}
.b-s{background:var(--surface);color:var(--ink);border-color:var(--control)}
.b-f{background:var(--copper);color:var(--on-copper);outline:2px solid var(--focus);outline-offset:2px}
.b-x{background:var(--surface);color:var(--ink3);border-color:var(--line)}
.inp{height:36px;border:1px solid var(--control);background:var(--canvas);color:var(--ink);border-radius:3px;padding:0 12px;display:inline-flex;align-items:center;font-size:15px;min-width:200px}
.stat{font:600 20px/1.2 ${SANS};font-variant-numeric:tabular-nums}
.side{display:flex;gap:0;border:1px solid var(--line);border-radius:4px;overflow:hidden;min-height:260px}
.side .sb{width:200px;background:var(--surface);border-right:1px solid var(--line);padding:14px 10px;flex:none}
.side .sb a{display:block;padding:8px 10px;border-radius:3px;color:var(--ink2);text-decoration:none;font-size:14px;border-left:2px solid transparent}
.side .sb a.on{background:var(--raised);color:var(--ink);border-left-color:var(--copper)}
.side .main{flex:1;padding:18px}
.words{display:flex;flex-wrap:wrap;gap:8px}.words span{border:1px solid var(--line);padding:4px 8px;border-radius:2px;font-size:13px;text-decoration:line-through;color:var(--ink2)}
footer{padding:48px 0 64px;color:var(--ink3);font-size:13px}
@media (max-width:900px){.grid3,.grid4,.ladders{grid-template-columns:repeat(2,minmax(0,1fr))}.core{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (max-width:640px){.grid2,.grid3,.grid4,.ladders{grid-template-columns:minmax(0,1fr)}.core{grid-template-columns:repeat(2,minmax(0,1fr))}section{padding:56px 0}.side .sb{width:132px}.stage{padding:28px 16px}}
@media (prefers-reduced-motion:reduce){*{scroll-behavior:auto!important;transition:none!important}}
@media print{.top{display:none}section{break-inside:avoid-page;padding:32px 0}body{background:#fff}}
</style></head>
<body>
<div class="top"><div class="in"><a href="#top" aria-label="Tessera brand book, top">${fig(horizontalSvg('onLight').replace(/#121416/g, 'currentColor').replace(/#9A5730/g, 'var(--copper)'), 'Tessera', 'height:20px;width:auto;color:var(--ink)')}</a>
<nav aria-label="Sections">${nav.map(([id, l]) => `<a href="#${id}">${l}</a>`).join('')}</nav>
<button type="button" id="mode" aria-label="Switch colour theme">Theme</button></div></div>
<main id="top">
<header class="cover"><div class="in">
<div class="status">Brand book ${BOOK_VERSION} · reference · tokens, type and themes active in the product since phase 5C.1</div>
<div style="max-width:520px">${fig(horizontalSvg('onLight').replace(/#121416/g, 'currentColor').replace(/#9A5730/g, 'var(--copper)'), 'Tessera logo', 'width:100%;height:auto;color:var(--ink)')}</div>
<h1>Evidence, assembled.</h1>
<p class="lead">Every data point is a piece. Together, those pieces reveal a larger picture. This book fixes how Tessera looks, writes and shows numbers, so that every screen, report and post reads as the same instrument.</p>
<p class="m muted">Source of truth: brand/tokens/tessera.tokens.json · generated by brand/scripts/build.ts</p>
</div></header>

<section id="foundations"><div class="in">
<div class="kicker">01 Foundations</div><h2>What the brand stands on</h2>
<p class="lead">Tessera is football intelligence for people who decide: sporting directors, recruiters, analysts. It assembles many small, verifiable pieces of evidence into a picture that a person then judges.</p>
<div class="grid4" style="margin-top:32px">
<div class="card"><h4>Precision</h4><p>Numbers come with their population, period and uncertainty. Nothing is rounded into a verdict.</p></div>
<div class="card"><h4>Assembly</h4><p>The mark is two halves and an inlay. Profiles are tiles. The picture is built from parts that stay visible.</p></div>
<div class="card"><h4>Intelligence</h4><p>Models compute, people decide. The product explains; it does not oversell.</p></div>
<div class="card"><h4>Perspective</h4><p>Several readings of one player side by side: percentiles, role, similar profiles, context.</p></div>
</div>
<h3>Name, descriptor, signature</h3>
<div class="grid3"><div class="card"><h4>Name</h4><p style="font:500 28px ${SERIF};color:var(--ink);margin:0">Tessera</p><p>Latin for a single tile of a mosaic. Always capital T, never all caps in running text, never pluralised.</p></div>
<div class="card"><h4>Descriptor</h4><p style="font:500 22px ${SANS};color:var(--ink);margin:0">Football intelligence</p><p>Describes the category, not a promise. Kept in English in every language.</p></div>
<div class="card"><h4>Signature</h4><p style="font:500 26px ${SERIF};color:var(--ink);margin:0">Evidence, assembled.</p><p>Closes presentations, signatures and the landing page. With its comma and full stop.</p></div></div>
<h3>Rule levels used in this book</h3>
<ul class="rules">${rule('MUST', 'Mandatory. A deviation is a defect.')}${rule('MUST NOT', 'Forbidden in every context.')}${rule('SHOULD', 'Recommended pattern; deviate only with a stated reason.')}${rule('MAY', 'Context-dependent exception, allowed where described.')}</ul>
</div></section>

<section id="logo"><div class="in">
<div class="kicker">02 Logo</div><h2>The Assembled T</h2>
<p class="lead">Two mirrored halves meet on a seam; a copper inlay sits in the notch they leave at the crossbar. The mark is a T, a tile and a join at once.</p>
<div class="grid2" style="margin-top:28px">
<div><div class="stage d">${fig(horizontalSvg('onDark'), 'Horizontal logo on obsidian', 'width:min(360px,100%);height:auto')}</div><div class="cap">Primary horizontal · on dark · tessera-horizontal-on-dark.svg</div></div>
<div><div class="stage l">${fig(horizontalSvg('onLight'), 'Horizontal logo on ivory', 'width:min(360px,100%);height:auto')}</div><div class="cap">Primary horizontal · on light · tessera-horizontal-on-light.svg</div></div>
</div>
<div class="grid4" style="margin-top:24px">
<div><div class="stage d">${fig(verticalSvg('onDark'), 'Vertical logo', 'width:120px;height:auto')}</div><div class="cap">Vertical / compact</div></div>
<div><div class="stage l">${fig(verticalSvg('onLight'), 'Vertical logo on light', 'width:120px;height:auto')}</div><div class="cap">Vertical / compact, light</div></div>
<div><div class="stage g">${fig(symbolSvg('onDark'), 'Symbol', 'width:80px;height:auto')}</div><div class="cap">Symbol alone</div></div>
<div><div class="stage w">${fig(wordmarkSvg('onLight'), 'Wordmark alone', 'width:160px;height:auto')}</div><div class="cap">Wordmark alone</div></div>
</div>
<h3>Construction</h3>
<div class="grid2"><div>${fig(construction(), 'Construction grid of the symbol')}</div><div>
<ul class="rules">
<li>Built on a 40 × 36 unit field with a 2-unit module. Crossbar 10 units high; stems 16 units wide (two 8-unit halves); the seam sits on the vertical axis.</li>
<li>Seam: ${SEAM.positive} units in dark ink on light grounds, ${SEAM.reverse} units in light ink on dark grounds. The extra width compensates irradiation, so the gap looks equal in both.</li>
<li>Inlay: a ${INLAY} × ${INLAY} unit square, centred on the seam, held by a notch whose clearance equals the seam. It is the only copper in the mark.</li>
<li>Wordmark: Archivo at width 112.5 and weight 640, converted to outlines, tracking −6/1000 with optical kerning on T-e and r-a. Cap height is ${Math.round(LOCKUP.capRatio * 100)} % of the symbol height; gap to the symbol ${LOCKUP.gap} units.</li>
</ul></div></div>
<h3>Clear space and minimum sizes</h3>
<div class="grid2"><div>${fig(clearSpace(), 'Clear space around the horizontal logo')}<div class="cap">x = crossbar height (10 units). Keep x clear on every side.</div></div><div>
<div class="tablewrap"><table><thead><tr><th>Asset</th><th class="n">Screen minimum</th><th class="n">Print minimum</th></tr></thead><tbody>
<tr><td>Horizontal logo</td><td class="n">96 px wide</td><td class="n">25 mm wide</td></tr>
<tr><td>Vertical logo</td><td class="n">48 px wide</td><td class="n">14 mm wide</td></tr>
<tr><td>Symbol, master drawing</td><td class="n">40 px</td><td class="n">8 mm</td></tr>
<tr><td>Symbol, pixel cuts</td><td class="n">16, 24, 32 px</td><td class="n">not for print</td></tr>
<tr><td>Wordmark alone</td><td class="n">72 px wide</td><td class="n">20 mm wide</td></tr>
</tbody></table></div>
<p>Below 40 px the master seam and notch fall under one pixel, so dedicated pixel cuts replace it. They drop the seam at 16 and 24 px and keep the inlay; in black or white the inlay becomes a knockout.</p>
<div class="pixel stage l" style="margin-top:16px;justify-content:flex-start;min-height:0;padding:20px">${([16, 24, 32] as const).map(s => `<div>${fig(pixelSvg(s, 'onLight'), `${s} pixel cut`, `width:${s * 3}px;height:${s * 3}px`)}${s} px ×3</div><div>${fig(pixelSvg(s, 'onLight'), `${s} pixel cut, actual size`, `width:${s}px;height:${s}px`)}1×</div>`).join('')}</div>
</div></div>
<h3>Colour variants</h3>
<div class="grid4">${(['onDark', 'onLight', 'black', 'white'] as InkName[]).map(k => `<div><div class="stage ${k === 'onDark' || k === 'white' ? 'd' : 'w'}" style="min-height:120px">${fig(horizontalSvg(k), `Logo, ${k}`, 'width:100%;max-width:220px;height:auto')}</div><div class="cap">${{ onDark: 'Ivory + Mineral Copper, on dark', onLight: 'Obsidian + Burnished Copper, on light', black: 'Black, single colour', white: 'White, single colour' }[k]} · body ${INK[k].body} · inlay ${isMonoName(k) ? 'knocked out at small sizes' : INK[k].inlay}</div></div>`).join('')}</div>
<h3>Backgrounds</h3>
<ul class="rules">
${rule('MUST', 'Use the on-dark logo on Obsidian, Graphite or any background darker than 20 % luminance; the on-light logo on Ivory, white or paper.')}
${rule('MUST', 'Use the single-colour black or white logo for one-colour printing, embossing, engraving and partner lists that impose one colour.')}
${rule('MAY', 'Place the logo on a photograph only over a calm area or a scrim that brings the local contrast to at least 4.5:1.')}
${rule('MUST NOT', 'Place the logo on copper, on a percentile colour, on a gradient or on a pattern.')}
</ul>
<h3>Incorrect usage</h3>
<div class="grid3">${misuse()}</div>
<h3>Favicon, app icon, avatar</h3>
<div class="grid4">
<div><div class="stage w" style="min-height:120px">${fig(pixelSvg(32, 'onLight'), 'Favicon 32', 'width:64px')}</div><div class="cap">favicon.svg adapts to the browser theme; PNG 16/32/48 for legacy.</div></div>
<div><div class="stage w" style="min-height:120px">${fig(TPL_TILE('app-rounded'), 'App icon', 'width:96px')}</div><div class="cap">App icon 1024, rounded preview (platform masks apply their own corner).</div></div>
<div><div class="stage w" style="min-height:120px">${fig(TPL_TILE('avatar'), 'Social avatar', 'width:96px;border-radius:50%')}</div><div class="cap">Social avatar 800, survives a circular crop.</div></div>
<div><div class="stage w" style="min-height:120px">${fig(TPL_TILE('app'), 'Square tile', 'width:96px')}</div><div class="cap">Square tile 1024 for stores that apply masks.</div></div>
</div>
</div></section>
<section id="colour"><div class="in">
<div class="kicker">03 Colour</div><h2>Mineral, not neon</h2>
<p class="lead">Five core colours. Copper marks the brand, the action and the selection. It never encodes performance.</p>
<div class="core" style="margin-top:28px">${core.map(([n, p, use]) => { const h = v(p), ink = contrast(h, '#121416') >= contrast(h, '#FFFFFF') ? '#121416' : '#FFFFFF'; return `<div><div class="big" style="background:${h};color:${ink}">${n}<span>${h}</span></div><div class="cap">${esc(use)} · rgb ${hexToRgb255(h).join(' ')}</div></div>`; }).join('')}</div>
<h3>Themes</h3>
<p><b>Dark</b> is the default application theme. <b>Light</b> is a complete alternative for daylight work and shared screens. <b>Paper</b> is for reports and PDFs: warm white, printable, no pure black areas.</p>
<div class="ladders">${(['dark', 'light', 'paper'] as ThemeName[]).map(n => ladder(tk, n)).join('')}</div>
<h3>Semantic colours</h3>
<div class="grid3">${(['dark', 'light'] as ThemeName[]).map(n => `<div class="ladder"><h4>${n}</h4>${['positive', 'negative', 'neutral', 'warning', 'info'].map(k => swatch(k, v(`color.semantic.${n}.${k}`))).join('')}</div>`).join('')}<div class="card"><h4>Rules</h4><ul class="rules">${rule('MUST', 'Pair every semantic colour with a sign, an icon or a word: “+3”, “−12 %”, “Baisse”.')}${rule('MUST', 'Keep green and red for direction of change and validation states, not for good and bad players.')}${rule('MUST NOT', 'Use copper for success, gains or high values.')}</ul></div></div>
<h3>Data colours</h3>
<p>Percentiles use five fixed tiers on a diverging ramp, cool for high, warm for low, grey for the middle third. Series colours carry a fixed mark shape. Missing data has no colour: a dashed outline and “N/D”.</p>
<div class="grid2"><div class="demo-d">${dataPalette(dark)}</div><div class="demo-l">${dataPalette(light)}</div></div>
<ul class="rules">${rule('MUST', 'Map percentiles to tiers exactly as defined: ≤ 10, 11-30, 31-69, 70-89, ≥ 90. Tier boundaries are presentation only; the percentile itself comes from the pipeline.')}${rule('MUST', 'Print the value on or next to every coloured mark.')}${rule('MUST NOT', 'Use copper, the semantic green or the semantic red as a data colour.')}${rule('SHOULD', 'Use at most four series in one chart; beyond that, use small multiples.')}</ul>
</div></section>

<section id="type"><div class="in">
<div class="kicker">04 Typography</div><h2>Four faces, four jobs</h2>
<div class="grid4" style="margin-top:24px">
<div class="card"><h4>Archivo</h4><p style="font:600 30px Archivo, ${SANS};color:var(--ink);margin:0 0 8px">Tessera</p><p>Wordmark only, outlined. Never typed live. SIL OFL 1.1.</p></div>
<div class="card"><h4>Newsreader</h4><p style="font:500 30px ${SERIF};color:var(--ink);margin:0 0 8px">Assembled</p><p>Editorial: hero titles, page titles, report titles, social headlines. SIL OFL 1.1.</p></div>
<div class="card"><h4>IBM Plex Sans</h4><p style="font:500 30px ${SANS};color:var(--ink);margin:0 0 8px">Profil</p><p>Interface, body, tables, statistics. Tabular figures in every column of numbers. SIL OFL 1.1, Reserved Font Name “Plex”.</p></div>
<div class="card"><h4>IBM Plex Mono</h4><p style="font:400 26px ${MONO};color:var(--ink);margin:0 0 8px">n = 184</p><p>Sources, identifiers, technical values, code. SIL OFL 1.1, Reserved Font Name “Plex”.</p></div>
</div>
<h3>Type scale</h3>
${scaleTable(tk)}
<p class="cap">Sizes in px at 1×; print sizes in pt in brackets. Display sizes step down below 768 px: display-xl 64 → 40, display-l 48 → 34, title-page 32 → 26. Body sizes never change with the viewport.</p>
<h3>Numbers</h3>
<div class="grid2"><div class="card"><table><tbody>
<tr><td>Passes progressives</td><td class="n" style="font-feature-settings:'tnum' 1">9,41</td></tr><tr><td>Courses progressives</td><td class="n" style="font-feature-settings:'tnum' 1">3,07</td></tr><tr><td>Minutes</td><td class="n" style="font-feature-settings:'tnum' 1">2 184</td></tr></tbody></table><div class="cap">Tabular, lining figures, right-aligned, French format: comma decimal, narrow no-break space for thousands.</div></div>
<div><ul class="rules">${rule('MUST', 'Use tabular figures (tnum) in tables, stat tiles and axes.')}${rule('MUST', 'Format numbers with fr-FR in the interface: 74,3 · 2 184 · 12 %.')}${rule('SHOULD', 'Show one decimal for rates and none for counts and percentiles.')}${rule('MUST NOT', 'Set statistics in Newsreader or in the mono face.')}</ul></div></div>
<h3>Fallbacks and hosting</h3>
<p>Fallback stacks: Newsreader → Georgia, Times New Roman, serif · IBM Plex Sans → Segoe UI, Helvetica Neue, Arial, sans-serif · IBM Plex Mono → SFMono-Regular, Menlo, Consolas, monospace. In phase 5C the fonts are self-hosted as WOFF2 from the unmodified upstream releases (a subset of Plex must not carry the name “Plex”; serve the upstream files or rename the subset). The licence texts are in brand/licenses/.</p>
</div></section>

<section id="graphics"><div class="in">
<div class="kicker">05 Graphics, iconography, photography</div><h2>Tiles, seams and quiet images</h2>
<div class="grid2" style="margin-top:24px"><div class="demo-d">${fig(`<svg viewBox="0 0 560 300">${tessellation(dark, 0, 0, 560, 300, { contrastFn: contrast, labels: false, legend: false })}</svg>`, 'Tessellation used as a graphic')}<div class="cap">The tessellation is the brand graphic. It always shows a real or clearly fictional profile, never decorative random tiles.</div></div>
<div><ul class="rules">${rule('MUST', 'Draw graphic tiles on the 12-column grid with the gap ratio of the profile chart (10 % of the module).')}${rule('MAY', 'Use a single hairline seam to divide a cover or a slide, aligned with the grid.')}${rule('MUST NOT', 'Use footballs, pitches, flames, lightning, glowing neural networks or trophy imagery.')}</ul>
<h4 style="margin-top:28px">Iconography</h4><p>Lucide icons, outline, stroke 1.5 at 20 px (1.25 at 16 px), square caps and joins where the set allows, coloured with the text colour of their context. Icons support a label; they do not replace it except for universal actions (close, search, menu) which then carry an aria-label.</p>
<h4 style="margin-top:28px">Photography</h4><p>No image library exists yet and none is licensed. When one is chosen: real match or training moments, natural light, no staged celebration, desaturated rather than graded, never with a percentile colour overlaid. Player images require image rights; until then, no player photography is used.</p></div></div>
</div></section>

<section id="layout"><div class="in">
<div class="kicker">06 Layout & motion</div><h2>A grid you can count on</h2>
<div class="grid2" style="margin-top:24px"><div>
<div class="tablewrap"><table><thead><tr><th>Breakpoint</th><th class="n">From</th><th>Behaviour</th></tr></thead><tbody>
${tk.paths('dimension.breakpoint').map(p => `<tr><td class="m">${p.split('.').pop()}</td><td class="n">${tk.px(p)} px</td><td>${({ xs: 'single column, 16 px margins', sm: 'single column, larger touch targets', md: 'two columns, collapsed sidebar (64 px)', lg: 'sidebar 240 px, 12 columns', xl: 'content max 1 240 px', '2xl': 'denser tables, no further growth of text' } as Record<string, string>)[p.split('.').pop()!]}</td></tr>`).join('')}
</tbody></table></div>
<p class="cap">12 columns, 24 px gutters, minimum 16 px outer margin. Support 320 px without horizontal scrolling.</p></div>
<div><h4>Spacing (4 px base)</h4>${tk.paths('dimension.space').map(p => { const n = tk.px(p); return `<div style="display:flex;align-items:center;gap:12px;margin:4px 0"><span class="m" style="width:64px">space-${p.split('.').pop()}</span><span style="height:10px;width:${n * 2}px;background:var(--ink3);display:inline-block"></span><span class="m muted">${n}</span></div>`; }).join('')}</div></div>
<h3>Shape and depth</h3>
<p>Corners are short: 3 px for controls, 4 px for cards, 6 px for dialogs, never more. Depth comes from the surface ladder (canvas → surface → raised); shadows exist only on overlays: menus, popovers, dialogs.</p>
<h3>Motion</h3>
<div class="tablewrap"><table><thead><tr><th>Token</th><th class="n">Duration</th><th>Use</th></tr></thead><tbody>
${[['fast', 'hover, press, focus'], ['base', 'menus, tabs, toggles'], ['slow', 'panels, drawers'], ['emphasis', 'first appearance of a chart'], ['instant', 'reduced motion']].map(([k, u]) => `<tr><td class="m">duration.${k}</td><td class="n">${tk.px('motion.duration.' + k)} ms</td><td>${u}</td></tr>`).join('')}
</tbody></table></div>
<ul class="rules">${rule('MUST', 'Honour prefers-reduced-motion: all durations become 0 and nothing moves on its own.')}${rule('MUST NOT', 'Animate data values counting up, bouncing bars, or any motion that delays reading a number.')}${rule('SHOULD', 'Use the standard easing; enter for things that appear, exit for things that leave.')}</ul>
</div></section>

<section id="product"><div class="in">
<div class="kicker">07 Product identity</div><h2>The same instrument everywhere</h2>
<div class="grid2" style="margin-top:24px">
<div class="demo-d"><div class="side"><div class="sb"><div style="padding:4px 10px 14px">${fig(horizontalSvg('onDark'), 'Tessera', 'height:18px;width:auto')}</div><a class="on" href="#product">Joueurs</a><a href="#product">Équipes</a><a href="#product">Comparer</a><a href="#product">Rapports</a></div><div class="main"><div style="font:500 26px ${SERIF}">Élian Marchetti</div><div style="color:var(--ink2);font-size:13px;margin:4px 0 14px">Relayeur porteur · 2 184 min</div><div class="stat">P91</div><div style="color:var(--ink3);font-size:12px">Passes progressives par 90 · 184 milieux centraux</div></div></div><div class="cap" style="color:var(--ink3)">Navigation: active item on raised with a 2 px copper indicator. Fictional player.</div></div>
<div class="demo-d">
<div class="row"><span class="btn b-p">Comparer</span><span class="btn b-h">Survol</span><span class="btn b-f">Focus</span><span class="btn b-s">Exporter</span><span class="btn b-x" aria-disabled="true">Indisponible</span></div>
<div class="row"><span class="inp">Rechercher un joueur</span></div>
<table style="margin-top:8px"><thead><tr><th>Joueur</th><th class="n">Min</th><th class="n">Pctl</th></tr></thead><tbody><tr><td>É. Marchetti</td><td class="n">2 184</td><td class="n">91</td></tr><tr><td>T. Varenne</td><td class="n">1 960</td><td class="n">84</td></tr><tr><td>N. Okafor-Lind</td><td class="n">1 402</td><td class="n">N/D</td></tr></tbody></table>
<div class="cap" style="color:var(--ink3)">Primary, hover, focus, secondary, disabled. Focus ring 2 px, offset 2 px, never removed.</div></div>
</div>
<div class="grid3" style="margin-top:24px">
<div class="demo-d"><b>Dark</b><p style="color:var(--ink2)">Default for the application: long sessions, dense tables.</p><div class="row"><span class="btn b-p">Action</span></div></div>
<div class="demo-l"><b>Light</b><p style="color:var(--ink2)">Full alternative, same components, Burnished Copper accent.</p><div class="row"><span class="btn b-p">Action</span></div></div>
<div class="demo-p"><b>Paper</b><p style="color:var(--ink2)">Reports and PDFs. Prints in colour and in greyscale.</p><div class="row"><span class="btn b-p">Action</span></div></div>
</div>
</div></section>

<section id="dataviz"><div class="in">
<div class="kicker">08 Data visualisation</div><h2>Profile Tessellation and the chart family</h2>
<p class="lead">Rows are action families. Tile width is the weight of the action in the role. Colour is the percentile tier. Missing data stays visibly missing. Copper outlines the selected tile and nothing else.</p>
<div class="grid2" style="margin-top:24px"><div class="chart">${fig(CHARTS.find(c => c[0] === 'Percentile bars')![1](dark), 'Percentile bars')}</div><div class="chart">${fig(`<svg viewBox="0 0 620 400"><rect width="620" height="400" fill="${dark.surface}"/>${tessellation(dark, 20, 20, 580, 360, { contrastFn: contrast, select: 'Passes progressives' })}</svg>`, 'Profile tessellation, dark')}</div></div>
<ul class="rules" style="margin-top:20px">
${rule('MUST', 'Take every percentile, weight and role from the pipeline. The chart only draws; it never computes a model value in the browser.')}
${rule('MUST', 'Allocate tile widths from the role weights with the largest-remainder rule on 12 columns, rows from family weights on 8 rows.')}
${rule('MUST', 'State the comparison population and the season in the title or caption.')}
${rule('MUST', 'Draw a missing value as a dashed outline labelled N/D, never as 0, an average or an empty bar.')}
${rule('MUST NOT', 'Fill a tile with copper. Copper is a 2.5 px outline on the selected tile only.')}
</ul>
<div class="grid2" style="margin-top:28px">${CHARTS.map(([title, fn, guide]) => `<div class="chart"><h4>${esc(title)}</h4>${fig(fn(dark), title + ', dark theme')}<p style="font-size:13px">${esc(guide)}</p></div>`).join('')}</div>
<h3>Light and paper</h3>
<div class="grid2">${CHARTS.filter(c => ['Percentile bars', 'Historical trend'].includes(c[0])).map(([title, fn]) => `<div class="chart" style="background:${light.surface}">${fig(fn(light), title + ', light theme')}</div>`).join('')}</div>
<h3>Confidence and uncertainty</h3>
<p>Intervals are drawn as a band in the series colour at the interval opacity (${String(dark.intervalAlpha).replace('.', ',')} dark, ${String(light.intervalAlpha).replace('.', ',')} light), with the interval level written in the caption (“intervalle à 80 %”). A point estimate without its interval is labelled as such. Seasons under the minutes threshold break the line; they are never interpolated.</p>
</div></section>

<section id="a11y"><div class="in">
<div class="kicker">09 Accessibility</div><h2>Measured, not assumed</h2>
<div class="grid4" style="margin-top:24px">
<div class="card"><div class="stat">${textPass.filter(c => c.pass).length} / ${textPass.length}</div><p>text pairs at 4.5:1 or more (WCAG 2.2 AA 1.4.3)</p></div>
<div class="card"><div class="stat">${uiPass.filter(c => c.pass).length} / ${uiPass.length}</div><p>interface and data marks at 3:1 or more (1.4.11)</p></div>
<div class="card"><div class="stat">${cvd.filter(c => c.pass).length} / ${cvd.length}</div><p>theme × vision checks where adjacent percentile tiers stay apart</p></div>
<div class="card"><div class="stat">${cop.filter(c => c.pass).length} / ${cop.length}</div><p>themes where copper stays apart from every data colour</p></div>
</div>
<ul class="rules" style="margin-top:20px">
${rule('MUST', 'Never carry meaning by colour alone: values printed, series with mark shapes, states with words or icons.')}
${rule('MUST', 'Keep a visible focus ring on every interactive element; minimum target 24 × 24 px, 44 × 44 px on touch layouts.')}
${rule('MUST', 'Keep text at 12 px or more on screen and 7.5 pt or more in print; footnotes are the floor.')}
${rule('MUST NOT', 'Set copper text on raised surfaces in the light and paper themes (below 4.5:1).')}
</ul>
<p>The full table of pairs, ratios and simulations is in brand/guidelines/accessibility.md, generated from the same code as the tests.</p>
</div></section>

<section id="voice"><div class="in">
<div class="kicker">10 Voice</div><h2>Every number has context</h2>
<p class="lead">Calm, exact, useful. We write like an analyst briefing a sporting director: what we see, how sure we are, what we cannot see.</p>
<div class="grid2" style="margin-top:24px"><div class="card"><h4>We say</h4><p>“91st percentile among 184 central midfielders, Division A, 2025-26.”<br>“Similar profile, not a replacement.”<br>“Not enough minutes to rate this season.”</p></div>
<div class="card"><h4>We never say</h4><div class="words">${AVOID.map(w => `<span>${esc(w)}</span>`).join('')}</div><p style="margin-top:10px">No invented clients, testimonials, partners or results. No claim that a score is a verdict.</p></div></div>
<div class="tablewrap" style="margin-top:24px"><table><thead><tr><th>Channel</th><th>Guideline</th><th>Example</th></tr></thead><tbody>${VOICE.map(([c, g, e]) => `<tr><td><b>${esc(c)}</b></td><td>${esc(g)}</td><td>${esc(e)}</td></tr>`).join('')}</tbody></table></div>
<p class="cap">Language: the product and working documents are in French; methodology and technical documentation in English. Numbers follow the reader’s locale (fr-FR in the product).</p>
</div></section>

<section id="templates"><div class="in">
<div class="kicker">11 Templates</div><h2>Ready, not published</h2>
<p>Editable SVG and HTML in brand/templates/. Fields are grouped as <span class="m">id="field-…"</span>. All content shown is fictional. Nothing here has been posted, sent or launched.</p>
<div class="grid3" style="margin-top:24px">
${tpl(TPL.linkedinPost(dark), 'LinkedIn post 1 080 × 1 080, dark')}
${tpl(TPL.linkedinPost(light), 'LinkedIn post 1 080 × 1 080, light')}
${tpl(TPL.reportCover(paper), 'Report cover, A4, paper theme')}
</div>
<div class="grid2" style="margin-top:24px">
${tpl(TPL.deckCover(dark), 'Presentation cover 1 920 × 1 080')}
${tpl(TPL.deckContent(dark), 'Presentation finding page')}
${tpl(TPL.deckSection(dark), 'Presentation section divider')}
${tpl(TPL.deckClosing(dark), 'Presentation closing page')}
</div>
<div class="grid2" style="margin-top:24px">
${tpl(TPL.banner(dark, 1584, 396, ''), 'LinkedIn banner 1 584 × 396')}
${tpl(TPL.banner(dark, 1500, 500, ''), 'X header 1 500 × 500')}
${tpl(TPL.newsletterHeader(dark), 'Newsletter header 1 200 × 300')}
<div class="card"><h4>Email signature and landing sections</h4><p>email-signature.html uses tables and inline styles for mail clients; the logo is a PNG whose public URL is to be decided. landing-sections.html is a static section kit built on tokens/build/tessera.css: header, hero, three-up, method, access, footer.</p></div>
</div>
</div></section>

<section id="governance"><div class="in">
<div class="kicker">12 Governance</div><h2>Keeping one source of truth</h2>
<div class="grid2" style="margin-top:24px"><div>
<h4>Asset naming</h4>
<p class="m">tessera-{layout}-{ink}.svg</p><p>layout: horizontal, vertical, symbol, wordmark · ink: on-dark, on-light, black, white. Favicons: favicon-{16|24|32}-{ink}.svg. PNG exports keep the SVG name and add @2x or the pixel size.</p>
<h4 style="margin-top:20px">Versioning</h4>
<p>Brand book ${BOOK_VERSION}. Token or logo changes go through a pull request that edits the canonical source (tokens JSON, logo.ts, wordmark.json), runs <span class="m">npm run brand:build</span> and passes the brand tests. Visual changes bump the minor version; a new logo drawing bumps the major version.</p>
<h4 style="margin-top:20px">Approved variants</h4>
<p>16 logo masters, 12 pixel favicons and one adaptive favicon, 3 tiles. Anything else is not approved.</p>
</div><div>
<h4>Legal status: not verified</h4>
<p>No trademark clearance has been obtained. Searches before launch:</p>
<ul>
<li>Word mark “TESSERA” in classes 9, 35, 41 and 42 at EUIPO, INPI, WIPO Global Brand Database, UKIPO and USPTO, including the pending US filing in class 42 noted in phase 5A.</li>
<li>Figurative mark: similarity search for T-shaped and tile marks in the same classes.</li>
<li>Existing users of the name in software and data (Tessera Technologies/Xperi, Tessera Data, Tessera Labs and others found in phase 5A).</li>
<li>Domains and social handles: availability only, nothing purchased or reserved.</li>
<li>Font licences: Archivo, Newsreader, IBM Plex under SIL OFL 1.1; outlines in a logo are permitted artwork; Plex subsets must not keep the reserved name.</li>
</ul>
<p>Advice from a trademark attorney is required before any public use of the name or the mark.</p>
</div></div>
</div></section>
</main>
<footer><div class="in">Tessera brand book ${BOOK_VERSION} · generated from tokens · fictional examples throughout · Evidence, assembled.</div></footer>
<script>
(function(){var b=document.getElementById('mode'),r=document.documentElement,k='tessera-book-theme';
function cur(){return r.dataset.theme||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')}
try{var s=localStorage.getItem(k);if(s)r.dataset.theme=s}catch(e){}
function label(){b.textContent=cur()==='dark'?'Light theme':'Dark theme'}label();
b.addEventListener('click',function(){r.dataset.theme=cur()==='dark'?'light':'dark';try{localStorage.setItem(k,r.dataset.theme)}catch(e){}label()});})();
</script>
</body></html>
`;
}
