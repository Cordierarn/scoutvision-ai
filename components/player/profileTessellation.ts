/**
 * Tessera - disposition de la tessellation de profil (brand/DESIGN.md, « Profile Tessellation »)
 *
 * Aucune donnée nouvelle : les tuiles sont les termes de l'indice du rôle (utils/rolePresets.ts, roleIndexBreakdown),
 * avec leur poids défini dans rolePresets.json et le percentile du pipeline (`<métrique> pct`). Les familles sont les
 * catégories de lecture de « Toutes les métriques » (utils/metricCategories.ts).
 * - rangées : familles, toutes de même hauteur (forme compacte, phase 5C.3C) ; la part de la famille dans le rôle
 *   (somme des poids de ses métriques) est écrite à côté de son nom, au lieu d'être portée par la hauteur ;
 * - largeur d'une tuile : poids de la métrique dans sa famille, sur 12 colonnes, au plus grand reste ;
 * - palier : percentile compté dans l'indice (100 - percentile pour un poids négatif, « moins c'est mieux ») ;
 * - percentile absent : tuile « N/D », jamais 0, jamais remplacée par une moyenne.
 * Rien ici ne recalcule l'indice : il vient de roleIndexBreakdown, identique à roleIndex.
 */
import { PlayerData } from '../../types';
import { RolePreset, roleIndexBreakdown } from '../../utils/rolePresets';
import { groupMetrics } from '../../utils/metricCategories';
import { PercentileTier, percentileTier } from '../../theme/percentile';

export const TESSELLATION_COLUMNS = 12;

/**
 * Répartit `total` unités entières au prorata des poids, au moins une chacun, au plus grand reste
 * (même règle que le dessin de référence de brand/scripts/viz.ts)
 */
export function allocate(weights: number[], total: number): number[] {
  if (weights.length === 0) return [];
  if (weights.length > total) throw new Error(`allocate : ${weights.length} éléments pour ${total} unités`);
  const sum = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map(w => (sum > 0 ? (w / sum) * total : total / weights.length));
  const out = raw.map(r => Math.max(1, Math.floor(r)));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]).map(v => v[1]);
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k]]++;
  while (left < 0) {
    // Les minimums d'une unité ont dépassé le total : on reprend sur les plus grandes parts
    const i = out.indexOf(Math.max(...out));
    out[i]--;
    left++;
  }
  return out;
}

export interface TessellationTile {
  metric: string;
  /** Percentile du pipeline ; null s'il est absent */
  percentile: number | null;
  /** Percentile compté dans l'indice (inversé pour un poids négatif) ; null s'il est absent */
  scored: number | null;
  inverted: boolean;
  eliminatory: boolean;
  ranking: boolean;
  /** Poids absolu défini pour le rôle */
  weight: number;
  /** Part du poids dans la définition du rôle (0-1), percentile présent ou non */
  roleShare: number;
  /** Part effective dans l'indice (0-1), 0 si le percentile est absent (poids renormalisés) */
  indexShare: number;
  /** Colonnes occupées dans la rangée */
  columns: number;
  tier: PercentileTier | null;
}

export interface TessellationRow {
  id: string;
  label: string;
  weight: number;
  /** Part de la famille dans la définition du rôle (0-1) : somme des poids de ses métriques / poids du rôle */
  share: number;
  /** Colonnes de la rangée (12, davantage seulement si la famille a plus de 12 métriques) */
  columns: number;
  tiles: TessellationTile[];
}

export interface ProfileTessellation {
  rows: TessellationRow[];
  /** Indice du rôle (identique à roleIndex) ; null si aucun percentile du rôle n'est connu */
  index: number | null;
  bonus: number;
  missing: number;
  total: number;
}

export function buildTessellation(player: PlayerData, preset: RolePreset): ProfileTessellation | null {
  const breakdown = roleIndexBreakdown(player, preset);
  const terms = breakdown.terms.filter(t => t.weight !== 0);
  if (terms.length === 0) return null;
  const byMetric = new Map(terms.map(t => [t.metric, t]));
  const roleWeight = terms.reduce((s, t) => s + Math.abs(t.weight), 0);
  const groups = groupMetrics(terms.map(t => t.metric));
  const familyWeights = groups.map(g => g.keys.reduce((s, k) => s + Math.abs(byMetric.get(k)!.weight), 0));

  const rows: TessellationRow[] = groups.map((g, gi) => {
    const columns = Math.max(TESSELLATION_COLUMNS, g.keys.length);
    const widths = allocate(g.keys.map(k => Math.abs(byMetric.get(k)!.weight)), columns);
    return {
      id: g.category.id,
      label: g.category.label,
      weight: familyWeights[gi],
      share: roleWeight > 0 ? familyWeights[gi] / roleWeight : 0,
      columns,
      tiles: g.keys.map((k, ki) => {
        const t = byMetric.get(k)!;
        const scored = t.scored === undefined ? null : t.scored;
        return {
          metric: k,
          percentile: t.percentile === undefined ? null : t.percentile,
          scored,
          inverted: t.inverted,
          eliminatory: t.eliminatory,
          ranking: t.ranking,
          weight: Math.abs(t.weight),
          roleShare: roleWeight > 0 ? Math.abs(t.weight) / roleWeight : 0,
          indexShare: t.share,
          columns: widths[ki],
          tier: scored === null ? null : percentileTier(scored),
        };
      }),
    };
  });

  return {
    rows,
    index: breakdown.weightedScore === undefined ? null : breakdown.total,
    bonus: breakdown.bonus,
    missing: terms.filter(t => t.percentile === undefined).length,
    total: terms.length,
  };
}
