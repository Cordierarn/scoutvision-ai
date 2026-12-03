/**
 * Carte des positions finales : pas de l'échelle et lisibilité des valeurs (équipes fictives).
 */
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import RankHeatmap, { heatStep } from './RankHeatmap';
import { HEAT } from '../../theme/charts';
import type { ReplayTeam } from '../../services/replayData';

describe('heatStep', () => {
  it('probabilité nulle ou négligeable : cellule vide, jamais le premier pas', () => {
    for (const p of [0, 0.0005, -1, Number.NaN]) expect(heatStep(p), String(p)).toBeNull();
  });

  it('échelle racine sur les six pas ; chaque pas porte son encre', () => {
    expect(heatStep(0.001)).toBe(HEAT[0]);
    expect(heatStep(0.03)).toBe(HEAT[1]);
    expect(heatStep(0.25)).toBe(HEAT[3]);
    expect(heatStep(0.5)).toBe(HEAT[4]);
    expect(heatStep(0.99)).toBe(HEAT[5]);
    expect(heatStep(1)).toBe(HEAT[5]);
    expect(heatStep(3)).toBe(HEAT[5]);
    const steps = Array.from({ length: 200 }, (_, i) => HEAT.indexOf(heatStep((i + 1) / 200)!));
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    expect(new Set(steps).size).toBe(HEAT.length);
    for (const h of HEAT) expect(h.ink).toBe(h.fill.replace(')', '-on)'));
  });
});

describe('RankHeatmap', () => {
  const teams = [
    { id: 't1', name: 'Club Fixture A', dist: [0.62, 0.3, 0.08, 0] },
    { id: 't2', name: 'Club Fixture B', dist: [0.3, 0.45, 0.2, 0.05] },
  ] as unknown as ReplayTeam[];
  const out = renderToStaticMarkup(<RankHeatmap teams={teams} />);

  it('chaque cellule colorée a un fond et une encre du même pas ; une cellule vide n\'a pas de style', () => {
    const cells = [...out.matchAll(/<td\b([^>]*)>([^<]*)<\/td>/g)].map(m => ({ style: /style="([^"]*)"/.exec(m[1])?.[1], label: /aria-label="([^"]*)"/.exec(m[1])![1], text: m[2] }));
    expect(cells).toHaveLength(8);
    for (const c of cells.filter(c => c.style)) {
      const [, n] = /background-color:var\(--ts-data-heat-(\d)\)/.exec(c.style!)!;
      expect(c.style).toContain(`color:var(--ts-data-heat-${n}-on)`);
    }
    expect(cells.find(c => c.label.startsWith('Club Fixture A, position 4'))!.style).toBeUndefined();
  });

  it('la valeur ne dépend pas de la couleur : nom accessible exact sur chaque cellule, nombre affiché dès 20 %', () => {
    expect(out).toContain('aria-label="Club Fixture A, position 1 : 62,0 %"');
    expect(out).toContain('aria-label="Club Fixture B, position 4 : 5,0 %"');
    expect(out).toMatch(/<td[^>]*aria-label="Club Fixture A, position 1[^>]*>62<\/td>/);
    expect(out).toMatch(/<td[^>]*aria-label="Club Fixture B, position 4[^>]*><\/td>/);
  });

  it('légende : tous les pas de l\'échelle', () => {
    for (const h of HEAT) expect(out).toContain(`background-color:${h.fill}`);
  });
});
