/**
 * Tessera - facturation : lien avec le moteur des droits (server/entitlements), serveur uniquement
 *
 * Le moteur des droits ne connaît qu'une « attribution » par compte (offre, échéance). Cette enveloppe du magasin
 * d'usage y ajoute ce que les abonnements du compte ouvrent, d'après la règle de server/billing/policy.ts :
 * l'attribution effective est la meilleure de l'attribution manuelle (outil d'administration) et de la facturation.
 * - Rien n'est copié : les droits se déduisent, à chaque lecture, du dernier état synchronisé des abonnements.
 *   Un abonnement résilié, impayé, échu ou inconnu n'ouvre donc jamais rien, même si aucun événement n'est arrivé.
 * - Le propriétaire ne passe pas par ici : ses droits ne dépendent d'aucune offre ni d'aucun abonnement.
 * - Base illisible : l'erreur remonte et le garde refuse (jamais d'accès par défaut).
 * Facturation désactivée : cette enveloppe n'est pas installée, les tables de facturation ne sont jamais lues.
 */

import type { UsageStore } from '../entitlements/usage';
import { billingAssignment, combineAssignments } from './policy';
import type { BillingStore } from './store';

export function billingAwareUsageStore(base: UsageStore, billing: BillingStore, options: { livemode: boolean; now?: () => number }): UsageStore {
  const now = options.now ?? (() => Date.now());
  return {
    ...base,
    reserve: input => base.reserve(input),
    release: input => base.release(input),
    usage: (userId, quota, periods) => base.usage(userId, quota, periods),
    async assignment(userId) {
      const [manual, subscriptions] = await Promise.all([base.assignment(userId), billing.subscriptionsOf(userId, options.livemode)]);
      const t = now();
      return combineAssignments(manual, billingAssignment(subscriptions, t), t);
    },
  };
}
