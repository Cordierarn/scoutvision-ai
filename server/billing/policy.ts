/**
 * Tessera - facturation : ce qu'un état d'abonnement ouvre comme droits (règle pure, sans effet de bord)
 *
 * Stripe décrit l'abonnement ; cette règle décide, à partir du dernier état synchronisé, si l'offre payée est
 * ouverte et jusqu'à quand. Prudente par construction : un état inconnu, incomplet ou trop ancien n'ouvre rien.
 *
 *   active, trialing    offre ouverte jusqu'à la fin de la période payée. Résiliation programmée : jusqu'à la date
 *                       de résiliation, sans délai. Sinon un délai de synchronisation (`SYNC_LAG_GRACE_MS`) couvre
 *                       le renouvellement dont l'événement tarde ; passé ce délai, l'état est tenu pour périmé.
 *   past_due            paiement d'un renouvellement refusé : offre gardée `PAST_DUE_GRACE_MS` après le début de
 *                       la période impayée (le temps d'une nouvelle tentative), puis retour à l'offre par défaut.
 *   unpaid, canceled, incomplete, incomplete_expired, paused, tout autre statut : aucun droit.
 * Un abonnement terminé (`endedAt`), sans période connue, ou dont le prix n'est pas celui d'une offre du
 * catalogue n'ouvre aucun droit.
 *
 * Toute modification d'une règle incrémente `BILLING_POLICY_VERSION` et met à jour docs/billing.md.
 */

import { PLANS, isPlanId, type PlanAssignment, type PlanId } from '../entitlements/plans';

export const BILLING_POLICY_VERSION = 1;

/** Statuts d'abonnement connus de Stripe ; tout autre statut vaut « aucun droit » */
export const SUBSCRIPTION_STATUSES = ['active', 'trialing', 'past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired', 'paused'] as const;
export type SubscriptionStatus = typeof SUBSCRIPTION_STATUSES[number];

/** Statuts après lesquels l'abonnement ne reprendra jamais : une nouvelle souscription est possible */
export const TERMINAL_STATUSES: readonly string[] = ['canceled', 'incomplete_expired'];
export const isTerminal = (status: string) => TERMINAL_STATUSES.includes(status);

/** Délai accordé à l'événement de renouvellement avant de tenir l'état pour périmé */
export const SYNC_LAG_GRACE_MS = 24 * 3600_000;
/** Délai de grâce après un renouvellement impayé */
export const PAST_DUE_GRACE_MS = 3 * 24 * 3600_000;

/** État d'un abonnement, tel que synchronisé (instants en millisecondes) */
export interface SubscriptionState {
  id: string;
  status: string;
  /** Offre du catalogue reconnue pour le prix de l'abonnement ; null : prix inconnu */
  plan: string | null;
  currentPeriodStart: number | null;
  currentPeriodEnd: number | null;
  cancelAtPeriodEnd: boolean;
  cancelAt: number | null;
  endedAt: number | null;
}

/** Instant jusqu'auquel l'abonnement ouvre son offre ; null : aucun droit */
export function accessUntil(sub: SubscriptionState, now: number): number | null {
  if (!isPlanId(sub.plan) || sub.endedAt !== null) return null;
  let until: number;
  if (sub.status === 'active' || sub.status === 'trialing') {
    if (sub.currentPeriodEnd === null) return null;
    const scheduledEnd = sub.cancelAtPeriodEnd ? Math.min(sub.currentPeriodEnd, sub.cancelAt ?? Infinity) : sub.cancelAt;
    until = scheduledEnd === null ? sub.currentPeriodEnd + SYNC_LAG_GRACE_MS : Math.min(scheduledEnd, sub.currentPeriodEnd + SYNC_LAG_GRACE_MS);
  } else if (sub.status === 'past_due') {
    if (sub.currentPeriodStart === null) return null;
    until = Math.min(sub.currentPeriodStart + PAST_DUE_GRACE_MS, sub.currentPeriodEnd ?? Infinity, sub.cancelAt ?? Infinity);
  } else return null;
  return until > now ? until : null;
}

/**
 * Statuts d'attente : le client peut rétablir l'abonnement (paiement régularisé, authentification terminée,
 * reprise) sans que l'échéance de la période change. Relus chez Stripe au plus toutes les `PENDING_RESYNC_MS`
 * pour qu'un événement de régularisation manqué ne laisse pas un client payant sur l'offre par défaut.
 */
export const PENDING_STATUSES: readonly string[] = ['past_due', 'incomplete', 'unpaid', 'paused'];
export const PENDING_RESYNC_MS = 3600_000;

/**
 * État à relire chez Stripe (rapprochement) : abonnement non terminé dont la période est échue (dernier
 * événement sans doute manqué), ou en attente d'une action du client et lu il y a plus d'une heure.
 * Sans effet sur les droits : seule la relecture peut les changer.
 */
export function isStale(sub: SubscriptionState & { syncedAt?: number }, now: number): boolean {
  if (isTerminal(sub.status) || sub.endedAt !== null) return false;
  if (sub.currentPeriodEnd !== null && sub.currentPeriodEnd <= now) return true;
  return PENDING_STATUSES.includes(sub.status) && sub.syncedAt !== undefined && sub.syncedAt <= now - PENDING_RESYNC_MS;
}

const rank = (plan: string) => (isPlanId(plan) ? PLANS[plan as PlanId].rank : -1);
const horizon = (a: PlanAssignment) => a.validUntil ?? Infinity;

/** Attribution ouverte par les abonnements d'un compte : la meilleure offre, puis l'échéance la plus lointaine */
export function billingAssignment(subs: readonly SubscriptionState[], now: number): PlanAssignment | null {
  let best: PlanAssignment | null = null;
  for (const sub of subs) {
    const until = accessUntil(sub, now);
    if (until === null) continue;
    const candidate: PlanAssignment = { plan: sub.plan as string, validUntil: until };
    if (!best || rank(candidate.plan) > rank(best.plan) || (rank(candidate.plan) === rank(best.plan) && horizon(candidate) > horizon(best))) best = candidate;
  }
  return best;
}

/**
 * Attribution effective d'un compte : celle de l'outil d'administration si elle est valide et au moins aussi
 * haute, sinon celle de la facturation. Une attribution manuelle expirée ou inconnue ne masque jamais un abonnement.
 */
export function combineAssignments(manual: PlanAssignment | null, billing: PlanAssignment | null, now: number): PlanAssignment | null {
  if (!billing) return manual;
  const manualValid = !!manual && isPlanId(manual.plan) && (manual.validUntil === null || manual.validUntil > now);
  if (!manualValid) return billing;
  if (rank(manual!.plan) !== rank(billing.plan)) return rank(manual!.plan) > rank(billing.plan) ? manual : billing;
  return horizon(manual!) >= horizon(billing) ? manual : billing;
}

/** Libellés affichés des statuts (français) */
export const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  active: 'Actif',
  trialing: 'Période d\'essai',
  past_due: 'Paiement en retard',
  unpaid: 'Impayé',
  canceled: 'Résilié',
  incomplete: 'Paiement à finaliser',
  incomplete_expired: 'Souscription expirée',
  paused: 'En pause',
};
export const statusLabel = (status: string) => (STATUS_LABELS as Record<string, string>)[status] ?? 'État inconnu';
