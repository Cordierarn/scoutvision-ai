/**
 * Tessera - disponibilité d'une fonction selon le catalogue des offres (pages publiques)
 *
 * Offres qui comprennent une fonction, d'après le catalogue (server/entitlements/plans.ts) ; « Pas encore ouvert »
 * si le serveur la retient pour toutes les offres (droits de données non confirmés). Jamais écrit à la main.
 */
import { PLANS, type CustomerFeatureId } from '../../server/entitlements/plans';
import type { SiteContext } from './context';

export function availability(feature: CustomerFeatureId, ctx: SiteContext): string {
  if (ctx.withheld.includes(feature)) return 'Pas encore ouvert aux offres';
  const free = PLANS.free.features[feature];
  const pro = PLANS.pro.features[feature];
  return free && pro ? 'Free et Pro' : pro ? 'Pro' : free ? 'Free' : 'Aucune offre';
}
