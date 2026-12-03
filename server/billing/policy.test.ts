import { describe, expect, it } from 'vitest';
import { PLANS } from '../entitlements/plans';
import {
  BILLING_POLICY_VERSION, PAST_DUE_GRACE_MS, PENDING_RESYNC_MS, PENDING_STATUSES, STATUS_LABELS, SUBSCRIPTION_STATUSES, SYNC_LAG_GRACE_MS, accessUntil, billingAssignment, combineAssignments, isStale, isTerminal,
  statusLabel, type SubscriptionState,
} from './policy';

const NOW = Date.UTC(2026, 11, 3, 12);
const DAY = 24 * 3600_000;
const sub = (patch: Partial<SubscriptionState> = {}): SubscriptionState => ({
  id: 'sub_fictif', status: 'active', plan: 'pro', currentPeriodStart: NOW - 10 * DAY, currentPeriodEnd: NOW + 20 * DAY, cancelAtPeriodEnd: false, cancelAt: null, endedAt: null, ...patch,
});

describe('règle des droits ouverts par un abonnement', () => {
  it('version et délais documentés', () => {
    expect(BILLING_POLICY_VERSION).toBe(1);
    expect(SYNC_LAG_GRACE_MS).toBe(DAY);
    expect(PAST_DUE_GRACE_MS).toBe(3 * DAY);
    expect(Object.keys(STATUS_LABELS).sort()).toEqual([...SUBSCRIPTION_STATUSES].sort());
  });

  it('chacun des huit statuts de Stripe a une décision explicite', () => {
    // Période entamée la veille : un renouvellement impayé est encore dans son délai de grâce
    const open = Object.fromEntries(SUBSCRIPTION_STATUSES.map(status => [status, accessUntil(sub({ status, currentPeriodStart: NOW - DAY }), NOW) !== null]));
    expect(open).toEqual({ active: true, trialing: true, past_due: true, unpaid: false, canceled: false, incomplete: false, incomplete_expired: false, paused: false });
  });

  it('active et trialing : jusqu\'à la fin de la période, plus le délai de synchronisation', () => {
    for (const status of ['active', 'trialing']) {
      expect(accessUntil(sub({ status }), NOW)).toBe(NOW + 20 * DAY + SYNC_LAG_GRACE_MS);
      // Période échue depuis moins de 24 h : le renouvellement peut encore arriver
      expect(accessUntil(sub({ status, currentPeriodEnd: NOW - 3600_000 }), NOW)).toBe(NOW - 3600_000 + SYNC_LAG_GRACE_MS);
      // Au-delà, l'état est périmé : plus aucun droit
      expect(accessUntil(sub({ status, currentPeriodEnd: NOW - SYNC_LAG_GRACE_MS }), NOW)).toBeNull();
      expect(accessUntil(sub({ status, currentPeriodEnd: NOW - 40 * DAY }), NOW)).toBeNull();
    }
  });

  it('résiliation programmée : droits jusqu\'à la date de résiliation, sans délai', () => {
    expect(accessUntil(sub({ cancelAtPeriodEnd: true }), NOW)).toBe(NOW + 20 * DAY);
    expect(accessUntil(sub({ cancelAtPeriodEnd: true, cancelAt: NOW + 20 * DAY }), NOW)).toBe(NOW + 20 * DAY);
    expect(accessUntil(sub({ cancelAtPeriodEnd: true, currentPeriodEnd: NOW - 1 }), NOW)).toBeNull();
    // Résiliation à une date choisie, avant la fin de la période
    expect(accessUntil(sub({ cancelAt: NOW + 2 * DAY }), NOW)).toBe(NOW + 2 * DAY);
    expect(accessUntil(sub({ cancelAt: NOW - 1 }), NOW)).toBeNull();
  });

  it('past_due : trois jours après le début de la période impayée, jamais au-delà de la période', () => {
    const renewedAt = NOW - DAY;
    expect(accessUntil(sub({ status: 'past_due', currentPeriodStart: renewedAt, currentPeriodEnd: renewedAt + 30 * DAY }), NOW)).toBe(renewedAt + PAST_DUE_GRACE_MS);
    expect(accessUntil(sub({ status: 'past_due', currentPeriodStart: NOW - 3 * DAY, currentPeriodEnd: NOW + 27 * DAY }), NOW)).toBeNull();
    expect(accessUntil(sub({ status: 'past_due', currentPeriodStart: NOW - DAY, currentPeriodEnd: NOW + DAY / 2 }), NOW)).toBe(NOW + DAY / 2);
    expect(accessUntil(sub({ status: 'past_due', currentPeriodStart: null }), NOW)).toBeNull();
  });

  it('état inconnu, incomplet ou incohérent : aucun droit', () => {
    expect(accessUntil(sub({ status: 'statut_futur' }), NOW)).toBeNull();
    expect(accessUntil(sub({ status: '' }), NOW)).toBeNull();
    expect(accessUntil(sub({ plan: null }), NOW)).toBeNull();
    expect(accessUntil(sub({ plan: 'platinum' }), NOW)).toBeNull();
    expect(accessUntil(sub({ plan: 'owner' }), NOW)).toBeNull();
    expect(accessUntil(sub({ currentPeriodEnd: null }), NOW)).toBeNull();
    expect(accessUntil(sub({ endedAt: NOW - 1 }), NOW)).toBeNull();
    expect(accessUntil(sub({ status: 'active', endedAt: NOW + DAY }), NOW)).toBeNull();
  });

  it('état échu à relire : période dépassée d\'un abonnement non terminé', () => {
    expect(isStale(sub(), NOW)).toBe(false);
    expect(isStale(sub({ currentPeriodEnd: NOW }), NOW)).toBe(true);
    expect(isStale(sub({ status: 'past_due', currentPeriodEnd: NOW - 1 }), NOW)).toBe(true);
    expect(isStale(sub({ status: 'canceled', currentPeriodEnd: NOW - 1 }), NOW)).toBe(false);
    expect(isStale(sub({ endedAt: NOW - 1, currentPeriodEnd: NOW - 1 }), NOW)).toBe(false);
    expect(isTerminal('canceled') && isTerminal('incomplete_expired')).toBe(true);
    expect(SUBSCRIPTION_STATUSES.filter(isTerminal)).toEqual(['canceled', 'incomplete_expired']);
  });

  it('libellés : un statut inconnu ne s\'affiche jamais comme actif', () => {
    expect(statusLabel('active')).toBe('Actif');
    expect(statusLabel('past_due')).toBe('Paiement en retard');
    expect(statusLabel('statut_futur')).toBe('État inconnu');
  });
});

describe('attribution d\'offre issue de la facturation', () => {
  it('aucun abonnement, ou aucun qui ouvre des droits : rien', () => {
    expect(billingAssignment([], NOW)).toBeNull();
    expect(billingAssignment([sub({ status: 'canceled' }), sub({ status: 'incomplete' }), sub({ plan: null })], NOW)).toBeNull();
  });

  it('plusieurs abonnements : l\'échéance la plus lointaine', () => {
    const a = billingAssignment([sub({ id: 'sub_a', status: 'canceled' }), sub({ id: 'sub_b', cancelAtPeriodEnd: true }), sub({ id: 'sub_c', currentPeriodEnd: NOW + 5 * DAY })], NOW);
    expect(a).toEqual({ plan: 'pro', validUntil: NOW + 20 * DAY });
  });

  it('une attribution de facturation a toujours une échéance', () => {
    for (const status of SUBSCRIPTION_STATUSES) {
      const a = billingAssignment([sub({ status })], NOW);
      if (a) expect(Number.isFinite(a.validUntil)).toBe(true);
    }
  });

  it('combinaison avec l\'outil d\'administration : la meilleure attribution valide', () => {
    const billing = { plan: 'pro', validUntil: NOW + 5 * DAY };
    expect(combineAssignments(null, null, NOW)).toBeNull();
    expect(combineAssignments({ plan: 'free', validUntil: null }, null, NOW)).toEqual({ plan: 'free', validUntil: null });
    expect(combineAssignments(null, billing, NOW)).toEqual(billing);
    expect(combineAssignments({ plan: 'free', validUntil: null }, billing, NOW)).toEqual(billing);
    // Attribution manuelle Pro sans échéance : elle l'emporte, l'abonnement n'y retire rien
    expect(combineAssignments({ plan: 'pro', validUntil: null }, billing, NOW)).toEqual({ plan: 'pro', validUntil: null });
    expect(combineAssignments({ plan: 'pro', validUntil: NOW + DAY }, billing, NOW)).toEqual(billing);
    // Attribution manuelle expirée ou inconnue : elle ne masque pas l'abonnement
    expect(combineAssignments({ plan: 'pro', validUntil: NOW - 1 }, billing, NOW)).toEqual(billing);
    expect(combineAssignments({ plan: 'platinum', validUntil: null }, billing, NOW)).toEqual(billing);
    // Sans facturation, l'attribution manuelle est rendue telle quelle (le catalogue juge de sa validité)
    expect(combineAssignments({ plan: 'pro', validUntil: NOW - 1 }, null, NOW)).toEqual({ plan: 'pro', validUntil: NOW - 1 });
  });

  it('aucune attribution de facturation ne nomme autre chose qu\'une offre du catalogue', () => {
    expect(Object.keys(PLANS)).toEqual(expect.arrayContaining(['free', 'pro']));
    expect(billingAssignment([sub({ plan: 'owner' }), sub({ plan: 'club' })], NOW)).toBeNull();
  });
});

describe('états à relire (phase 4C)', () => {
  it('statuts d\'attente relus au bout d\'une heure, jamais les états sains ou terminés', () => {
    for (const status of ['past_due', 'incomplete', 'unpaid', 'paused']) {
      expect(isStale({ ...sub({ status }), syncedAt: NOW - PENDING_RESYNC_MS }, NOW), status).toBe(true);
      expect(isStale({ ...sub({ status }), syncedAt: NOW - PENDING_RESYNC_MS + 1 }, NOW), status).toBe(false);
    }
    expect(isStale({ ...sub(), syncedAt: NOW - 30 * DAY }, NOW)).toBe(false);
    expect(isStale({ ...sub({ status: 'canceled' }), syncedAt: NOW - 30 * DAY }, NOW)).toBe(false);
    expect(isStale(sub({ status: 'past_due' }), NOW)).toBe(false);
    expect(PENDING_STATUSES.some(isTerminal)).toBe(false);
  });
});
