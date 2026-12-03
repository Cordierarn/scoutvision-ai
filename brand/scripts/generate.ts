/** Produit le contenu de tous les fichiers dérivés de brand/ (chemin relatif -> contenu), sans rien écrire. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contrastChecks, copperChecks, cvdChecks, CVD_MIN, NORMAL_MIN, COPPER_MIN } from './audit';
import { brandBook } from './brandbook';
import { hexToRgb255 } from './color';
import { INK, InkName, adaptiveFavicon, horizontalSvg, pixelSvg, symbolSvg, tileSvg, verticalSvg, wordmarkSvg } from './logo';
import * as T from './templates';
import { BRAND_DIR, Tokens } from './tokens';
import { ThemeName, theme } from './viz';

const GEN = 'Généré par brand/scripts/build.ts depuis tokens/tessera.tokens.json. Ne pas modifier à la main.';

export function generate(tk = new Tokens()): Map<string, string> {
  const files = new Map<string, string>();
  const put = (rel: string, content: string) => files.set(rel, content);

  /* ---------- logo ---------- */
  const INKS: [InkName, string][] = [['onDark', 'on-dark'], ['onLight', 'on-light'], ['black', 'black'], ['white', 'white']];
  for (const [ink, slug] of INKS) {
    put(`assets/logo/tessera-horizontal-${slug}.svg`, horizontalSvg(ink));
    put(`assets/logo/tessera-vertical-${slug}.svg`, verticalSvg(ink));
    put(`assets/logo/tessera-symbol-${slug}.svg`, symbolSvg(ink));
    put(`assets/logo/tessera-wordmark-${slug}.svg`, wordmarkSvg(ink));
    for (const s of [16, 24, 32] as const) put(`assets/favicon/favicon-${s}-${slug}.svg`, pixelSvg(s, ink));
  }
  put('assets/favicon/favicon.svg', adaptiveFavicon());
  put('assets/app/app-icon-1024.svg', tileSvg(1024, 'app'));
  put('assets/app/app-icon-rounded-1024.svg', tileSvg(1024, 'app-rounded'));
  put('assets/app/social-avatar-800.svg', tileSvg(800, 'avatar'));

  /* ---------- jetons : CSS ---------- */
  const px = (v: { value: number; unit: string }) => `${v.value}${v.unit}`;
  const fam = (a: string[]) => a.map(s => (/\s/.test(s) ? `"${s}"` : s)).join(', ');
  const rgb = (h: string) => hexToRgb255(h).join(' ');
  const THEMES: ThemeName[] = ['dark', 'light', 'paper'];
  const themeVars = (name: ThemeName) => {
    const v: [string, string][] = [];
    const map: [string, string][] = [['background', 'bg'], ['border', 'border'], ['text', 'text'], ['interactive', '']];
    for (const [group, pre] of map) for (const p of tk.paths(`color.${name}.${group}`)) {
      const leaf = p.split('.').pop()!; v.push([`color-${pre ? pre + '-' : ''}${leaf}`, tk.hex(p)]);
    }
    for (const p of tk.paths(`color.semantic.${name}`)) v.push([`color-${p.split('.').pop()}`, tk.hex(p)]);
    const t = theme(tk, name);
    t.pct.forEach((c, i) => v.push([`data-pct-${i + 1}`, c]));
    v.push(['data-missing', t.missing]);
    t.series.forEach((c, i) => v.push([`data-series-${i + 1}`, c]));
    v.push(['data-context', t.context]);
    t.seq.forEach((c, i) => v.push([`data-seq-${i + 1}`, c]));
    const lines = v.flatMap(([k, h]) => [`  --ts-${k}: ${h};`, `  --ts-${k}-rgb: ${rgb(h)};`]);
    lines.push(`  --ts-data-interval-alpha: ${t.intervalAlpha};`);
    const sh = tk.value(`shadow.${name === 'dark' ? 'dark' : 'light'}.overlay`) as { color: { hex: string; alpha: number }; offsetX: never; offsetY: never; blur: never; spread: never };
    const [r, g, b] = hexToRgb255(sh.color.hex);
    lines.push(`  --ts-shadow-overlay: ${px(sh.offsetX)} ${px(sh.offsetY)} ${px(sh.blur)} ${px(sh.spread)} rgb(${r} ${g} ${b} / ${sh.color.alpha});`);
    lines.push(`  color-scheme: ${name === 'dark' ? 'dark' : 'light'};`);
    return lines.join('\n');
  };
  const rootVars: string[] = [];
  for (const k of ['wordmark', 'editorial', 'interface', 'mono']) rootVars.push(`  --ts-font-${k === 'interface' ? 'sans' : k === 'editorial' ? 'serif' : k}: ${fam(tk.value(`font.family.${k}`) as string[])};`);
  for (const p of tk.paths('dimension')) rootVars.push(`  --ts-${p.split('.').slice(1).join('-')}: ${px(tk.value(p) as never)};`);
  for (const p of tk.paths('motion.duration')) rootVars.push(`  --ts-duration-${p.split('.').pop()}: ${px(tk.value(p) as never)};`);
  for (const p of tk.paths('motion.easing')) rootVars.push(`  --ts-easing-${p.split('.').pop()}: cubic-bezier(${(tk.value(p) as number[]).join(', ')});`);
  interface Typo { fontFamily: string[]; fontWeight: number; fontSize: { value: number; unit: string }; lineHeight: number; letterSpacing: { value: number; unit: string } }
  const typoNames = [...new Set(tk.paths('typography').map(p => p.split('.')[1]))];
  for (const n of typoNames) {
    const v = tk.value(`typography.${n}`) as Typo;
    rootVars.push(`  --ts-type-${n}: ${v.fontWeight} ${px(v.fontSize)}/${v.lineHeight} ${fam(v.fontFamily)};`, `  --ts-type-${n}-tracking: ${px(v.letterSpacing)};`);
  }
  put('tokens/build/tessera.css', `/* ${GEN}\n * Thèmes : .ts-theme-dark (application, par défaut), .ts-theme-light, .ts-theme-paper (rapports et PDF).\n * Non chargé par l'application avant la phase 5C. */\n:root {\n${rootVars.join('\n')}\n}\n${THEMES.map(n => `.ts-theme-${n}${n === 'dark' ? ', :root' : ''} {\n${themeVars(n)}\n}`).join('\n')}\n@media (prefers-reduced-motion: reduce) {\n  :root { --ts-duration-fast: 0ms; --ts-duration-base: 0ms; --ts-duration-slow: 0ms; --ts-duration-emphasis: 0ms; }\n}\n`);

  /* ---------- Tailwind (correspondance avec les noms actuels de l'application) ---------- */
  const tw = (v: string) => `rgb(var(--ts-${v}-rgb) / <alpha-value>)`;
  put('tokens/build/tessera.tailwind.json', JSON.stringify({
    $comment: `${GEN} Correspondance prévue pour la phase 5C : mêmes noms de classes que tailwind.config.js, valeurs Tessera. Non branché.`,
    colors: {
      canvas: tw('color-bg-canvas'), surface: tw('color-bg-surface'), raised: tw('color-bg-raised'), overlay: tw('color-bg-overlay'),
      line: { DEFAULT: tw('color-border-subtle'), strong: tw('color-border-strong'), control: tw('color-border-control') },
      ink: { DEFAULT: tw('color-text-primary'), 2: tw('color-text-secondary'), 3: tw('color-text-tertiary'), 4: tw('color-text-disabled') },
      accent: { DEFAULT: tw('color-accent'), strong: tw('color-accent-hover'), deep: tw('color-accent-pressed'), ink: tw('color-on-accent') },
      pos: tw('color-positive'), neg: tw('color-negative'), warn: tw('color-warning'), info: tw('color-info'),
      pct: Object.fromEntries([1, 2, 3, 4, 5].map(i => [i, tw(`data-pct-${i}`)]).concat([['missing', tw('data-missing')]])),
      series: Object.fromEntries([1, 2, 3, 4].map(i => [i, tw(`data-series-${i}`)])),
    },
    fontFamily: { sans: tk.value('font.family.interface'), serif: tk.value('font.family.editorial'), mono: tk.value('font.family.mono') },
    borderRadius: Object.fromEntries(tk.paths('dimension.radius').map(p => [p.split('.').pop(), px(tk.value(p) as never)])),
    screens: Object.fromEntries(tk.paths('dimension.breakpoint').map(p => [p.split('.').pop(), px(tk.value(p) as never)])),
    transitionDuration: Object.fromEntries(tk.paths('motion.duration').map(p => [p.split('.').pop(), px(tk.value(p) as never)])),
  }, null, 2) + '\n');

  /* ---------- thème des graphiques ---------- */
  put('tokens/build/tessera.charts.json', JSON.stringify({
    $comment: `${GEN} Thème commun des graphiques (application, rapports, modèles). Le cuivre (selection) ne code jamais une performance.`,
    tiers: [[0, 10], [11, 30], [31, 69], [70, 89], [90, 100]],
    themes: Object.fromEntries(THEMES.map(n => { const t = theme(tk, n); return [n, {
      background: t.surface, grid: t.subtle, axis: t.strong, text: t.text2, textStrong: t.text1, textMuted: t.text3,
      percentile: t.pct, missing: { fill: 'none', stroke: t.control, dash: [4, 3], label: 'N/D' },
      series: t.series, seriesMarks: ['circle', 'square', 'triangle', 'diamond'], context: t.context, sequential: t.seq,
      intervalAlpha: t.intervalAlpha, selection: t.selected, positive: t.positive, negative: t.negative, neutral: t.neutral,
    }]; })),
    fonts: { sans: tk.value('font.family.interface'), mono: tk.value('font.family.mono'), numeric: "font-variant-numeric: tabular-nums" },
  }, null, 2) + '\n');

  /* ---------- DESIGN.md (front matter généré, corps rédigé à la main) ---------- */
  const q = (s: string | number) => (typeof s === 'number' ? String(s) : /^[#{]|[:,\[\]]|^\d/.test(s) || s.includes(' ') ? JSON.stringify(s) : s);
  function frontMatter() {
    const y: string[] = ['version: alpha', 'name: Tessera', q('description: x').replace(/.*/, `description: ${JSON.stringify('Football intelligence. Evidence, assembled. Generated from brand/tokens/tessera.tokens.json; not active in the application before phase 5C.')}`)];
    y.push('colors:', `  primary: ${q(tk.hex('color.core.mineral-copper'))}`, `  primary-on-light: ${q(tk.hex('color.core.burnished-copper'))}`);
    for (const c of ['obsidian', 'graphite', 'ivory']) y.push(`  ${c}: ${q(tk.hex('color.core.' + c))}`);
    for (const n of THEMES) {
      y.push(`  ${n}:`);
      for (const g of ['background', 'border', 'text', 'interactive']) for (const p of tk.paths(`color.${n}.${g}`)) y.push(`    ${({ background: 'bg-', border: 'border-', text: 'text-', interactive: '' } as Record<string, string>)[g]}${p.split('.').pop()}: ${q(tk.hex(p))}`);
      for (const p of tk.paths(`color.semantic.${n}`)) y.push(`    ${p.split('.').pop()}: ${q(tk.hex(p))}`);
      const t = theme(tk, n);
      t.pct.forEach((c, i) => y.push(`    data-percentile-${i + 1}: ${q(c)}`));
      y.push(`    data-missing: ${q(t.missing)}`);
      t.series.forEach((c, i) => y.push(`    data-series-${i + 1}: ${q(c)}`));
    }
    y.push('typography:');
    for (const n of typoNames) {
      const v = tk.value(`typography.${n}`) as Typo, ext = (tk.flat.get(`typography.${n}`)!.$extensions?.['com.tessera'] ?? {}) as { fontFeatureSettings?: string };
      y.push(`  ${n}:`, `    fontFamily: ${q(v.fontFamily[0])}`, `    fontSize: ${px(v.fontSize)}`, `    fontWeight: ${v.fontWeight}`, `    lineHeight: ${v.lineHeight}`, `    letterSpacing: ${px(v.letterSpacing)}`);
      if (ext.fontFeatureSettings) y.push(`    fontFeature: ${JSON.stringify(ext.fontFeatureSettings)}`);
    }
    y.push('rounded:'); for (const p of tk.paths('dimension.radius')) y.push(`  ${p.split('.').pop()}: ${px(tk.value(p) as never)}`);
    y.push('spacing:'); for (const p of tk.paths('dimension.space')) y.push(`  ${q(p.split('.').pop()!)}: ${px(tk.value(p) as never)}`);
    y.push('motion:');
    for (const [name, d, e] of [['fast', 'fast', 'standard'], ['base', 'base', 'standard'], ['enter', 'slow', 'enter'], ['exit', 'base', 'exit'], ['emphasis', 'emphasis', 'standard']])
      y.push(`  ${name}:`, `    duration: ${px(tk.value('motion.duration.' + d) as never)}`, `    timingFunction: ${q(`cubic-bezier(${(tk.value('motion.easing.' + e) as number[]).join(', ')})`)}`);
    const C = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `    ${k}: ${q(v)}`);
    y.push('components:');
    const comps: Record<string, Record<string, string>> = {
      'button-primary': { backgroundColor: '{colors.primary}', textColor: '{colors.dark.on-accent}', typography: '{typography.heading-s}', rounded: '{rounded.sm}', padding: '0 16px', height: '36px' },
      'button-primary-hover': { backgroundColor: '{colors.dark.accent-hover}', textColor: '{colors.dark.on-accent}' },
      'button-primary-light': { backgroundColor: '{colors.primary-on-light}', textColor: '{colors.light.on-accent}', typography: '{typography.heading-s}', rounded: '{rounded.sm}', padding: '0 16px', height: '36px' },
      'button-secondary': { backgroundColor: '{colors.dark.bg-surface}', textColor: '{colors.dark.text-primary}', typography: '{typography.heading-s}', rounded: '{rounded.sm}', padding: '0 16px', height: '36px' },
      'input': { backgroundColor: '{colors.dark.bg-canvas}', textColor: '{colors.dark.text-primary}', typography: '{typography.body}', rounded: '{rounded.sm}', padding: '0 12px', height: '36px' },
      'card': { backgroundColor: '{colors.dark.bg-surface}', textColor: '{colors.dark.text-primary}', rounded: '{rounded.md}', padding: '16px' },
      'nav-item-active': { backgroundColor: '{colors.dark.bg-raised}', textColor: '{colors.dark.text-primary}', typography: '{typography.body}', rounded: '{rounded.sm}', height: '36px' },
      'table-cell': { backgroundColor: '{colors.dark.bg-surface}', textColor: '{colors.dark.text-primary}', typography: '{typography.table}', padding: '6px 12px', height: '32px' },
      'stat-value': { backgroundColor: '{colors.dark.bg-surface}', textColor: '{colors.dark.text-primary}', typography: '{typography.stat-m}' },
      'report-page': { backgroundColor: '{colors.paper.bg-canvas}', textColor: '{colors.paper.text-primary}', typography: '{typography.report-body}', padding: '48px' },
      'light-page': { backgroundColor: '{colors.light.bg-canvas}', textColor: '{colors.light.text-primary}', typography: '{typography.body}' },
    };
    for (const [k, o] of Object.entries(comps)) y.push(`  ${k}:`, ...C(o));
    return `---\n# ${GEN}\n${y.join('\n')}\n---\n`;
  }
  const designPath = join(BRAND_DIR, 'DESIGN.md');
  const designBody = existsSync(designPath) ? readFileSync(designPath, 'utf8').replace(/^---\n[\s\S]*?\n---\n/, '') : '\n';
  put('DESIGN.md', frontMatter() + designBody);

  /* ---------- modèles ---------- */
  const dark = theme(tk, 'dark'), light = theme(tk, 'light'), paper = theme(tk, 'paper');
  put('templates/social/linkedin-post-1080.svg', T.linkedinPost(dark));
  put('templates/social/linkedin-post-1080-light.svg', T.linkedinPost(light));
  put('templates/social/linkedin-banner-1584x396.svg', T.banner(dark, 1584, 396, 'Bannière LinkedIn 1 584 × 396'));
  put('templates/social/x-header-1500x500.svg', T.banner(dark, 1500, 500, 'En-tête X 1 500 × 500'));
  put('templates/report/report-cover-a4.svg', T.reportCover(paper));
  put('templates/presentation/deck-cover-1920x1080.svg', T.deckCover(dark));
  put('templates/presentation/deck-section-1920x1080.svg', T.deckSection(dark));
  put('templates/presentation/deck-content-1920x1080.svg', T.deckContent(dark));
  put('templates/presentation/deck-closing-1920x1080.svg', T.deckClosing(dark));
  put('templates/email/newsletter-header-1200x300.svg', T.newsletterHeader(dark));
  put('templates/email/email-signature.html', T.emailSignature(light));
  put('templates/web/landing-sections.html', T.landingSections(dark));

  /* ---------- livre de marque et audit ---------- */
  put('guidelines/brand-book.html', brandBook(tk));
  const cc = contrastChecks(tk), cvd = cvdChecks(tk), cop = copperChecks(tk);
  const f2 = (n: number) => n.toFixed(2);
  put('guidelines/accessibility.md', `# Tessera accessibility audit (tokens)

  <!-- ${GEN} -->

  Computed from \`tokens/tessera.tokens.json\` by \`brand/scripts/audit.ts\`; the same functions run in \`brand/brand.test.ts\`, so this report and the test suite cannot disagree.
  Browser checks (focus, reflow, reduced motion, print) are recorded separately in [validation.md](validation.md).

  ## Summary

  | Check | Pairs | Passing | Threshold |
  |---|---:|---:|---|
  | Contrast, text | ${cc.filter(c => c.min === 4.5).length} | ${cc.filter(c => c.min === 4.5 && c.pass).length} | WCAG 2.2 AA 1.4.3, 4.5:1 |
  | Contrast, interface and data marks | ${cc.filter(c => c.min === 3).length} | ${cc.filter(c => c.min === 3 && c.pass).length} | WCAG 2.2 AA 1.4.11, 3:1 |
  | Adjacent percentile tiers, simulated vision | ${cvd.length} | ${cvd.filter(c => c.pass).length} | OKLab ΔE×100 ≥ ${NORMAL_MIN} normal, ≥ ${CVD_MIN} protanopia, deuteranopia, tritanopia |
  | Copper versus every data colour | ${cop.length} | ${cop.filter(c => c.pass).length} | OKLab ΔE×100 ≥ ${COPPER_MIN} |

  ## Restrictions that the numbers depend on

  - In the light and paper themes copper text is never set on \`background.raised\` (4.26:1 to 4.46:1). Links and copper labels sit on canvas or surface.
  - Text on percentile tiles uses obsidian or white, whichever contrasts more; tiles always print their value, so the tier colour is never the only carrier of meaning.
  - Data series stay distinguishable without colour: series 1 round marks, series 2 square, series 3 triangle, series 4 diamond, with direct labels. Their colour distance under simulated colour blindness is reported below and is not relied on.
  - Missing values use \`border.control\` dashed outlines and the label "N/D".

  ## Contrast

  | Theme | Kind | Foreground | Background | Ratio | Min | Result |
  |---|---|---|---|---:|---:|---|
  ${cc.map(c => `| ${c.theme} | ${c.kind} | ${c.fg} \`${c.fgHex}\` | ${c.bg} \`${c.bgHex}\` | ${f2(c.ratio)} | ${c.min} | ${c.pass ? 'pass' : '**fail**'} |`).join('\n')}

  ## Colour-vision simulation (Machado et al. 2009, severity 1.0)

  | Theme | Vision | Closest adjacent tiers (ΔE) | Closest series pair (ΔE, not relied on) | Result |
  |---|---|---:|---:|---|
  ${cvd.map(c => `| ${c.theme} | ${c.vision} | ${c.tiersMin.toFixed(1)} | ${c.seriesMin.toFixed(1)} | ${c.pass ? 'pass' : '**fail**'} |`).join('\n')}

  ## Copper separation

  | Theme | Selection colour | Closest data colour (ΔE) | Result |
  |---|---|---:|---|
  ${cop.map(c => `| ${c.theme} | \`${c.copper}\` | ${c.minDistance.toFixed(1)} | ${c.pass ? 'pass' : '**fail**'} |`).join('\n')}
  `);

  return files;
}

/** Fichiers générés dont le contenu sur disque diffère (ou absents). */
export function staleFiles(files = generate()): string[] {
  return [...files].filter(([rel, c]) => { const abs = join(BRAND_DIR, rel); return !existsSync(abs) || readFileSync(abs, 'utf8') !== c; }).map(([rel]) => rel);
}
