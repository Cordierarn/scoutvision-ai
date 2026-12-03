/**
 * Couche de présentation des graphiques : chaque couleur est un jeton, le cuivre ne code jamais une donnée, les
 * bornes de percentile ne bougent pas.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONTEXT, DIVERGING, HEAT, INK, INTERVAL_OPACITY, MISSING, PERCENTILE, REFERENCE, SELECTION, SEQUENTIAL, SERIES, SERIES_MARKS, SHOT, STATUS, axisProps, chartValues, gridProps, polarAngleTick, polarGridProps, tooltipProps } from './charts';
import { PERCENTILE_TIERS, TIER_ORDER, percentileColor, percentileTier } from './percentile';
import { CHART_VALUES, PERCENTILE_BOUNDS } from './tokens.generated';

const css = readFileSync(join(__dirname, '../brand/tokens/build/tessera.css'), 'utf8');
const defined = new Set([...css.matchAll(/(--ts-[a-z0-9-]+):/g)].map(m => m[1]));
const variable = (v: string) => /^var\((--ts-[a-z0-9-]+)\)$/.exec(v)?.[1];
/** Toutes les chaînes d'une structure */
const strings = (v: unknown): string[] => typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : [];

const DATA = { SERIES, REFERENCE, CONTEXT, DIVERGING, PERCENTILE, SEQUENTIAL, HEAT, STATUS, SHOT, MISSING: MISSING.stroke };

describe('thème des graphiques', () => {
  it('chaque couleur est une variable CSS générée depuis les jetons : elle suit le thème sans nouveau rendu', () => {
    const all = strings({ ...DATA, SELECTION, INK, INTERVAL_OPACITY, axis: axisProps, grid: gridProps, tooltip: tooltipProps, polar: polarGridProps, tick: polarAngleTick })
      .filter(s => /var\(|#|rgb/.test(s));
    expect(all.length).toBeGreaterThan(45);
    for (const s of all) for (const m of s.matchAll(/var\((--ts-[a-z0-9-]+)\)/g)) expect(defined.has(m[1]), s).toBe(true);
    // Aucune couleur écrite en dur
    for (const s of all) expect(s).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgba?\(\s*\d/);
  });

  it('le cuivre de la marque ne code aucune donnée : il reste la sélection', () => {
    for (const s of strings(DATA)) expect(s).not.toMatch(/accent|selected|focus/);
    expect(variable(SELECTION)).toBe('--ts-color-selected');
  });

  it('séries : quatre identités dans un ordre fixe, chacune avec sa forme ; la série 1 est la référence', () => {
    expect(SERIES.map(variable)).toEqual(['--ts-data-series-1', '--ts-data-series-2', '--ts-data-series-3', '--ts-data-series-4']);
    expect(new Set(SERIES_MARKS).size).toBe(SERIES.length);
    expect(REFERENCE).toBe(SERIES[0]);
    expect(variable(CONTEXT)).toBe('--ts-data-context');
  });

  it('échelles : divergente sur les paliers de percentile, séquentielle à sept pas, carte de chaleur à six pas avec encre', () => {
    expect(variable(DIVERGING.above)).toBe('--ts-data-pct-4');
    expect(variable(DIVERGING.below)).toBe('--ts-data-pct-2');
    expect(SEQUENTIAL.map(variable)).toEqual([1, 2, 3, 4, 5, 6, 7].map(i => `--ts-data-seq-${i}`));
    expect(HEAT.map(h => [variable(h.fill), variable(h.ink)])).toEqual([1, 2, 3, 4, 5, 6].map(i => [`--ts-data-heat-${i}`, `--ts-data-heat-${i}-on`]));
  });

  it('états : vert favorable, orange avertissement, rouge défavorable ; un tir manqué est du contexte', () => {
    expect(variable(STATUS.good)).toBe('--ts-color-positive');
    expect(variable(STATUS.warning)).toBe('--ts-color-warning');
    expect(variable(STATUS.serious)).toBe('--ts-color-negative');
    expect(SHOT.goal).toBe(SERIES[0]);
    expect(SHOT.missed).toBe(CONTEXT);
  });

  it('valeur absente : contour pointillé et libellé « N/D », jamais un zéro ni un remplissage', () => {
    expect(MISSING.label).toBe('N/D');
    expect(MISSING.dash).toMatch(/^\d+ \d+$/);
    expect(variable(MISSING.stroke)).toBe('--ts-color-border-control');
    expect(Object.keys(MISSING)).not.toContain('fill');
    expect(variable(INTERVAL_OPACITY)).toBe('--ts-data-interval-alpha');
  });

  it('infobulle sur fond overlay : libellé en encre secondaire (l\'encre tertiaire y passe sous 4,5:1)', () => {
    expect(variable(tooltipProps.contentStyle.backgroundColor as string)).toBe('--ts-color-bg-overlay');
    expect(variable(tooltipProps.labelStyle.color as string)).toBe('--ts-color-text-secondary');
    expect(variable(tooltipProps.itemStyle.color as string)).toBe('--ts-color-text-primary');
  });

  it('valeurs concrètes par thème pour le canvas 2D : sombre et clair, mêmes clés, couleurs différentes', () => {
    expect(chartValues('dark')).toBe(CHART_VALUES.dark);
    expect(chartValues('light')).toBe(CHART_VALUES.light);
    expect(Object.keys(CHART_VALUES.light)).toEqual(Object.keys(CHART_VALUES.dark));
    expect(CHART_VALUES.dark.sequential).toHaveLength(7);
    expect(CHART_VALUES.light.sequential).not.toEqual(CHART_VALUES.dark.sequential);
    for (const hex of strings(CHART_VALUES).filter(s => s.startsWith('#'))) expect(hex).toMatch(/^#[0-9A-F]{6}$/);
  });
});

describe('paliers de percentile', () => {
  it('bornes inchangées : 0-10 faible, 11-30 en dessous, 31-69 moyenne, 70-89 au-dessus, 90-100 élite', () => {
    const expected = (p: number) => (p >= 90 ? 'elite' : p >= 70 ? 'above' : p >= 31 ? 'average' : p >= 11 ? 'below' : 'weak');
    for (let p = 0; p <= 100; p++) expect(percentileTier(p), `P${p}`).toBe(expected(p));
    // Valeurs non entières : mêmes seuils stricts qu'avant (10,5 est « en dessous », 30,5 « moyenne »)
    expect(percentileTier(10.5)).toBe('below');
    expect(percentileTier(30.5)).toBe('average');
    expect(percentileTier(69.9)).toBe('average');
    expect(percentileTier(89.9)).toBe('above');
  });

  it('les bornes publiées avec les jetons sont celles du code', () => {
    const tiers = ['weak', 'below', 'average', 'above', 'elite'] as const;
    PERCENTILE_BOUNDS.forEach(([lo, hi], i) => {
      expect(percentileTier(lo)).toBe(tiers[i]);
      expect(percentileTier(hi)).toBe(tiers[i]);
      expect(PERCENTILE_TIERS[tiers[i]].min).toBe(lo);
    });
    expect([...TIER_ORDER].reverse()).toEqual([...tiers]);
  });

  it('un palier, un jeton ; le nombre n\'est coloré qu\'aux extrêmes, l\'encre neutre porte le reste', () => {
    expect(TIER_ORDER.map(t => PERCENTILE_TIERS[t].color)).toEqual([5, 4, 3, 2, 1].map(i => `var(--ts-data-pct-${i})`));
    expect([...PERCENTILE].reverse()).toEqual(TIER_ORDER.map(t => PERCENTILE_TIERS[t].color));
    expect(percentileColor(95)).toBe('var(--ts-data-pct-5)');
    expect(percentileColor(5)).toBe('var(--ts-data-pct-1)');
    expect(TIER_ORDER.map(t => PERCENTILE_TIERS[t].text)).toEqual(['text-pct-5', 'text-ink', 'text-ink-2', 'text-ink-2', 'text-pct-1']);
    // Chaque palier a un libellé : la couleur ne porte jamais seule l'information
    for (const t of TIER_ORDER) expect(PERCENTILE_TIERS[t].label.length).toBeGreaterThan(3);
    for (const t of TIER_ORDER) expect(`${PERCENTILE_TIERS[t].color} ${PERCENTILE_TIERS[t].text}`).not.toMatch(/accent/);
  });
});
