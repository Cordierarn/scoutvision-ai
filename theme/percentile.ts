/**
 * Tessera - paliers de percentile
 * Échelle divergente autour de la médiane, tirée des jetons de marque (data.percentile) : élite et au-dessus en
 * bleu, moyenne en gris, en dessous et faible en rouge puis rose. Le cuivre de la marque n'y figure jamais.
 * La couleur ne porte jamais seule l'information : la valeur (P92) et le libellé du palier l'accompagnent.
 * Les bornes ne dépendent pas du thème et ne changent pas avec lui.
 */

export type PercentileTier = 'elite' | 'above' | 'average' | 'below' | 'weak';

const token = (step: number) => `var(--ts-data-pct-${step})`;

// `text` : classe du nombre affiché ; les paliers intermédiaires restent en encre neutre, leur couleur n'atteint
// pas 4,5:1 comme texte et sert seulement de repère (pastille, barre).
export const PERCENTILE_TIERS: Record<PercentileTier, { label: string; min: number; color: string; text: string }> = {
  elite: { label: 'Élite', min: 90, color: token(5), text: 'text-pct-5' },
  above: { label: 'Au-dessus', min: 70, color: token(4), text: 'text-ink' },
  average: { label: 'Moyenne', min: 31, color: token(3), text: 'text-ink-2' },
  below: { label: 'En dessous', min: 11, color: token(2), text: 'text-ink-2' },
  weak: { label: 'Faible', min: 0, color: token(1), text: 'text-pct-1' },
};

export const TIER_ORDER: PercentileTier[] = ['elite', 'above', 'average', 'below', 'weak'];

export function percentileTier(p: number): PercentileTier {
  if (p >= 90) return 'elite';
  if (p >= 70) return 'above';
  if (p > 30) return 'average';
  if (p > 10) return 'below';
  return 'weak';
}

export const percentileColor = (p: number) => PERCENTILE_TIERS[percentileTier(p)].color;
