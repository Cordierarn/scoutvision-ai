import { describe, expect, it } from 'vitest';
import { type BillingStatus, billingState, describeBilling, formatDay, formatPrice, parseBillingStatus, returnFlag, stripeRedirect } from './billingView';

const UTC = { timeZone: 'UTC' };
const base = (patch: Record<string, unknown> = {}) => ({
  enabled: true, mode: 'test', available: true, subscription: null, canCheckout: true, canManage: false,
  offer: { plan: 'pro', label: 'Pro', price: { amount: 4900, currency: 'eur', interval: 'month', intervalCount: 1 } }, ...patch,
});
const subscription = (patch: Record<string, unknown> = {}) => ({
  status: 'active', statusLabel: 'Actif', plan: 'pro', planLabel: 'Pro', access: true, accessUntil: '2027-01-03T12:00:00.000Z',
  currentPeriodEnd: '2027-01-02T12:00:00.000Z', cancelAtPeriodEnd: false, cancelAt: null, ...patch,
});
const parsed = (patch: Record<string, unknown> = {}) => parseBillingStatus(base(patch)) as BillingStatus;
const nbsp = (s: string | null) => (s ?? '').replace(/[  ]/g, ' ');

describe('état de facturation remis par le serveur', () => {
  it('forme attendue lue ; toute autre réponse est ignorée', () => {
    expect(parsed()).toEqual({ mode: 'test', available: true, subscription: null, canCheckout: true, canManage: false, offer: { plan: 'pro', label: 'Pro', price: { amount: 4900, currency: 'eur', interval: 'month', intervalCount: 1 } } });
    for (const bad of [null, undefined, 'ok', 42, {}, { enabled: false }, base({ mode: 'live' }), base({ offer: null }), base({ offer: { plan: 'pro' } }), { error: 'Introuvable.' }]) {
      expect(parseBillingStatus(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('valeurs douteuses ramenées au plus prudent : pas d\'action, pas d\'accès, pas de prix', () => {
    const s = parseBillingStatus(base({
      available: 'oui', canCheckout: 1, canManage: 'true', offer: { plan: 'pro', label: 'Pro', price: { amount: '49', currency: 'euro', interval: 'month' } },
      subscription: { status: 'active', statusLabel: 7, access: 'true', accessUntil: 'demain', currentPeriodEnd: 12, cancelAtPeriodEnd: 'non', cancelAt: null },
    }))!;
    expect(s).toMatchObject({ available: false, canCheckout: false, canManage: false, offer: { price: null } });
    expect(s.subscription).toEqual({ status: 'active', statusLabel: 'État inconnu', plan: null, planLabel: null, access: false, accessUntil: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, cancelAt: null });
    expect(parseBillingStatus(base({ subscription: { statusLabel: 'Actif' } }))!.subscription).toBeNull();
  });
});

describe('mise en forme', () => {
  it('prix au format fr-FR', () => {
    expect(nbsp(formatPrice({ amount: 4900, currency: 'eur', interval: 'month', intervalCount: 1 }))).toBe('49 € par mois');
    expect(nbsp(formatPrice({ amount: 4950, currency: 'EUR', interval: 'month', intervalCount: 1 }))).toBe('49,50 € par mois');
    expect(nbsp(formatPrice({ amount: 49000, currency: 'eur', interval: 'year', intervalCount: 1 }))).toBe('490 € par an');
    expect(nbsp(formatPrice({ amount: 12000, currency: 'eur', interval: 'month', intervalCount: 3 }))).toBe('120 € tous les 3 mois');
    expect(formatPrice(null)).toBeNull();
    expect(formatPrice({ amount: 4900, currency: 'eur', interval: 'siècle', intervalCount: 1 })).toBeNull();
    expect(formatPrice({ amount: 4900, currency: '???', interval: 'month', intervalCount: 1 })).toBeNull();
  });

  it('dates en toutes lettres', () => {
    expect(formatDay('2027-01-02T12:00:00.000Z', 'UTC')).toBe('2 janvier 2027');
    expect(formatDay(null)).toBeNull();
  });

  it('signal de retour du paiement : deux valeurs reconnues, rien d\'autre', () => {
    expect(returnFlag('?paiement=succes')).toBe('succes');
    expect(returnFlag('?confirme=1&paiement=annule')).toBe('annule');
    expect(returnFlag('?paiement=pro')).toBeNull();
    expect(returnFlag('')).toBeNull();
  });

  it('redirection : seulement vers la page Stripe attendue, en https', () => {
    expect(stripeRedirect('https://checkout.stripe.com/c/pay/cs_test_1', 'checkout')).toBe('https://checkout.stripe.com/c/pay/cs_test_1');
    expect(stripeRedirect('https://billing.stripe.com/p/session/x', 'portal')).toBe('https://billing.stripe.com/p/session/x');
    for (const bad of ['https://billing.stripe.com/p/session/x', 'http://checkout.stripe.com/c', 'https://checkout.stripe.com.exemple.invalid/', 'https://exemple.invalid/checkout.stripe.com', 'https://u:p@checkout.stripe.com/', 'javascript:alert(1)', '/compte', '', null, undefined, 42]) {
      expect(stripeRedirect(bad, 'checkout'), String(bad)).toBeNull();
    }
  });
});

describe('ce que la page du compte affiche', () => {
  const texts = (s: BillingStatus) => describeBilling(s, UTC).notices.map(n => `${n.kind}:${n.text}`);

  it('compte sans abonnement, souscription ouverte : bouton avec le prix, rappel du mode essai', () => {
    const view = describeBilling(parsed(), UTC);
    expect(view.rows).toEqual([]);
    expect(nbsp(view.checkoutLabel)).toBe('Passer à l\'offre Pro (49 € par mois)');
    expect(view.manage).toBe(false);
    expect(view.notices).toEqual([{ kind: 'info', text: 'Mode essai : aucun paiement réel n\'est encaissé.' }]);
    expect(describeBilling(parsed({ offer: { plan: 'pro', label: 'Pro', price: null } }), UTC).checkoutLabel).toBe('Passer à l\'offre Pro');
  });

  it('souscription fermée à ce compte : ni bouton, ni ligne, ni rappel', () => {
    expect(describeBilling(parsed({ available: false, canCheckout: false }), UTC)).toEqual({ rows: [], notices: [], checkoutLabel: null, manage: false });
  });

  it('abonnement actif : prochaine échéance et gestion', () => {
    const view = describeBilling(parsed({ canCheckout: false, canManage: true, subscription: subscription() }), UTC);
    expect(view.rows).toEqual([{ label: 'Abonnement', value: 'Pro · Actif' }, { label: 'Prochaine échéance', value: '2 janvier 2027' }]);
    expect(view.checkoutLabel).toBeNull();
    expect(view.manage).toBe(true);
    expect(describeBilling(parsed({ subscription: subscription({ status: 'trialing', statusLabel: 'Période d\'essai' }) }), UTC).rows[1]).toEqual({ label: 'Fin de l\'essai', value: '2 janvier 2027' });
  });

  it('résiliation programmée : date de fin et accès maintenu jusque-là', () => {
    const s = parsed({ canCheckout: false, canManage: true, subscription: subscription({ cancelAtPeriodEnd: true, cancelAt: '2027-01-02T12:00:00.000Z', accessUntil: '2027-01-02T12:00:00.000Z' }) });
    expect(describeBilling(s, UTC).rows[1]).toEqual({ label: 'Fin de l\'abonnement', value: '2 janvier 2027' });
    expect(texts(s)[0]).toBe('info:Résiliation programmée : l\'offre Pro reste ouverte jusqu\'au 2 janvier 2027.');
  });

  it('paiement en retard : erreur, avec ou sans délai de grâce', () => {
    const grace = parsed({ canCheckout: false, canManage: true, subscription: subscription({ status: 'past_due', statusLabel: 'Paiement en retard', accessUntil: '2027-01-05T12:00:00.000Z' }) });
    expect(texts(grace)[0]).toBe('error:Le dernier paiement a échoué. Mettez à jour votre moyen de paiement : l\'offre Pro reste ouverte jusqu\'au 5 janvier 2027.');
    const over = parsed({ canCheckout: false, canManage: true, subscription: subscription({ status: 'past_due', statusLabel: 'Paiement en retard', access: false, accessUntil: null }) });
    expect(texts(over)[0]).toBe('error:Le dernier paiement a échoué : l\'offre Pro est fermée. Mettez à jour votre moyen de paiement pour la rouvrir.');
  });

  it('chaque statut a son message ; aucun ne laisse croire à un accès que le serveur n\'a pas ouvert', () => {
    const message = (status: string, patch: Record<string, unknown> = {}) => texts(parsed({ canCheckout: false, canManage: true, subscription: subscription({ status, access: false, accessUntil: null, ...patch }) }))[0];
    expect(message('unpaid')).toMatch(/^error:Abonnement impayé : l'offre Pro est fermée/);
    expect(message('incomplete')).toMatch(/^info:Le paiement de la souscription n'est pas finalisé/);
    expect(message('paused')).toMatch(/^info:Abonnement en pause/);
    expect(message('statut_futur')).toMatch(/^info:État de l'abonnement non reconnu : aucun droit/);
    expect(message('active')).toMatch(/^info:L'état de l'abonnement est en cours de vérification/);
    // Résilié : l'état suffit, la souscription redevient possible
    const ended = describeBilling(parsed({ canCheckout: true, canManage: true, subscription: subscription({ status: 'canceled', statusLabel: 'Résilié', access: false, accessUntil: null }) }), UTC);
    expect(ended.rows).toEqual([{ label: 'Abonnement', value: 'Pro · Résilié' }]);
    expect(ended.checkoutLabel).not.toBeNull();
    expect(ended.notices.map(n => n.kind)).toEqual(['info']);
  });

  it('prix non reconnu par le serveur : affiché comme tel', () => {
    const view = describeBilling(parsed({ canCheckout: false, canManage: true, subscription: subscription({ plan: null, planLabel: null, access: false, accessUntil: null }) }), UTC);
    expect(view.rows[0]).toEqual({ label: 'Abonnement', value: 'Offre non reconnue · Actif' });
  });
});

describe('badge de statut de l\'abonnement', () => {
  const state = (patch: Record<string, unknown>) => billingState(parsed({ subscription: subscription(patch) }));

  it('aucun badge sans abonnement', () => {
    expect(billingState(parsed())).toBeNull();
  });

  it('libellé et offre : ceux du serveur, jamais réécrits', () => {
    expect(state({})).toEqual({ plan: 'Pro', label: 'Actif', detail: null, tone: 'positive' });
    expect(state({ planLabel: null })).toMatchObject({ plan: 'Offre non reconnue' });
    expect(state({ status: 'inconnu', statusLabel: 'État inconnu', access: false })).toEqual({ plan: 'Pro', label: 'État inconnu', detail: null, tone: 'neutral' });
  });

  it('un ton par situation que le serveur distingue', () => {
    expect(state({ status: 'trialing', statusLabel: 'Période d\'essai' })?.tone).toBe('positive');
    expect(state({ cancelAtPeriodEnd: true })).toMatchObject({ label: 'Actif', detail: 'résiliation programmée', tone: 'warning' });
    // Résiliation d'un abonnement déjà fermé : rien à préciser
    expect(state({ status: 'canceled', statusLabel: 'Résilié', access: false, cancelAtPeriodEnd: true })?.detail).toBeNull();
    expect(state({ cancelAt: '2027-01-02T12:00:00.000Z' })?.tone).toBe('warning');
    expect(state({ status: 'past_due', statusLabel: 'Paiement en retard' })?.tone).toBe('warning');
    expect(state({ status: 'past_due', statusLabel: 'Paiement en retard', access: false })?.tone).toBe('negative');
    expect(state({ status: 'unpaid', statusLabel: 'Impayé', access: false })?.tone).toBe('negative');
    expect(state({ status: 'incomplete', statusLabel: 'Paiement à finaliser', access: false })?.tone).toBe('pending');
    expect(state({ status: 'paused', statusLabel: 'En pause', access: false })?.tone).toBe('pending');
    expect(state({ status: 'canceled', statusLabel: 'Résilié', access: false })?.tone).toBe('neutral');
    expect(state({ status: 'incomplete_expired', statusLabel: 'Souscription expirée', access: false })?.tone).toBe('neutral');
  });

  it('abonnement actif sans accès confirmé par le serveur : en attente, jamais positif', () => {
    expect(state({ access: false })?.tone).toBe('pending');
    expect(state({ status: 'trialing', access: false })?.tone).toBe('pending');
  });
});
