import { describe, expect, it } from 'vitest';
import type { ClientEntitlements, ClientQuota } from '../../../services/entitlements';
import { describeQuotas, documentTitle, formatReset, statusNotice, statusOf, STATUS_VIEW } from './accountView';

const PARIS = { timeZone: 'Europe/Paris' };
const nbsp = (s: string | null) => (s ?? '').replace(/[  ]/g, ' ');
const quota = (patch: Partial<ClientQuota> = {}): ClientQuota => ({ id: 'ai.requests', label: 'Analyses IA', period: 'day', limit: 20, used: 3, remaining: 17, resetsAt: '2026-12-04T23:00:00.000Z', ...patch });
const plan = (patch: Partial<ClientEntitlements> = {}): ClientEntitlements => ({
  plan: 'pro', label: 'Pro', features: {}, data: { seasons: null, competitions: null }, quotas: [], upgrade: { eligible: false, plan: null, label: null }, pending: [], ...patch,
} as ClientEntitlements);

describe('statut du compte', () => {
  it('quatre statuts connus du serveur, chacun avec son libellé et son ton', () => {
    expect(STATUS_VIEW).toEqual({
      unverified: { label: 'Adresse e-mail non confirmée', tone: 'warning' },
      pending: { label: 'En attente d\'activation', tone: 'pending' },
      active: { label: 'Actif', tone: 'positive' },
      suspended: { label: 'Suspendu', tone: 'negative' },
    });
  });

  it('statut absent : traité comme en attente, jamais comme actif', () => {
    expect(statusOf({})).toBe('pending');
    expect(statusOf({ status: 'suspended' })).toBe('suspended');
  });

  it('message selon le statut : en attente, suspendu, phase d\'essai ; rien pour un compte actif', () => {
    expect(statusNotice({ status: 'pending' })).toEqual({ kind: 'info', text: 'Votre compte est créé. L\'accès aux données football est ouvert après validation par l\'équipe.' });
    expect(statusNotice({ status: 'suspended', mode: 'supabase' })).toEqual({ kind: 'error', text: 'Ce compte est suspendu : l\'accès à l\'application est fermé.' });
    expect(statusNotice({ status: 'active', mode: 'supabase_test' })).toEqual({ kind: 'info', text: 'Comptes en phase d\'essai : l\'application reste accessible par la connexion habituelle.' });
    expect(statusNotice({ status: 'active', mode: 'supabase' })).toBeNull();
    expect(statusNotice({ status: 'unverified' })).toBeNull();
    // Suspendu en phase d'essai : le message de suspension, pas celui de l'essai
    expect(statusNotice({ status: 'suspended', mode: 'supabase_test' })?.kind).toBe('error');
  });
});

describe('quotas remis par le serveur', () => {
  it('jour puis mois sous un seul titre : reste, limite et date de remise à zéro du serveur', () => {
    const groups = describeQuotas(plan({ quotas: [
      quota({ period: 'month', limit: 200, used: 41, remaining: 159, resetsAt: '2026-12-31T23:00:00.000Z' }),
      quota(),
    ] }), PARIS);
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ id: 'ai.requests', label: 'Analyses IA' });
    expect(groups[0].lines.map(l => ({ ...l, resetsAt: nbsp(l.resetsAt) }))).toEqual([
      { key: 'ai.requests-day', period: 'day', label: 'Aujourd\'hui', valueText: '17 sur 20 restantes', used: 3, limit: 20, remaining: 17, spent: false, resetsAt: '5 décembre 2026 à 00:00' },
      { key: 'ai.requests-month', period: 'month', label: 'Ce mois-ci', valueText: '159 sur 200 restantes', used: 41, limit: 200, remaining: 159, spent: false, resetsAt: '1 janvier 2027 à 00:00' },
    ]);
  });

  it('les nombres affichés sont ceux du serveur : le reste n\'est pas recalculé à partir de la consommation', () => {
    const [line] = describeQuotas(plan({ quotas: [quota({ used: 3, remaining: 12 })] }), PARIS)[0].lines;
    expect(line.valueText).toBe('12 sur 20 restantes');
    expect(line.remaining).toBe(12);
  });

  it('limite atteinte signalée ; reste absent lu comme zéro', () => {
    expect(describeQuotas(plan({ quotas: [quota({ used: 20, remaining: 0 })] }), PARIS)[0].lines[0]).toMatchObject({ valueText: '0 sur 20 restantes', spent: true });
    expect(describeQuotas(plan({ quotas: [quota({ remaining: null })] }), PARIS)[0].lines[0]).toMatchObject({ valueText: '0 sur 20 restantes', spent: true });
  });

  it('grands nombres au format fr-FR', () => {
    const [line] = describeQuotas(plan({ quotas: [quota({ period: 'month', limit: 2000, used: 500, remaining: 1500 })] }), PARIS)[0].lines;
    expect(nbsp(line.valueText)).toBe('1 500 sur 2 000 restantes');
  });

  it('rien d\'affiché sans limite, avec une limite nulle, sans offre ou pour le propriétaire', () => {
    expect(describeQuotas(plan({ plan: 'free', label: 'Free', quotas: [quota({ limit: 0, remaining: 0 }), quota({ period: 'month', limit: null, remaining: null })] }))).toEqual([]);
    expect(describeQuotas(plan({ quotas: null }))).toEqual([]);
    expect(describeQuotas(null)).toEqual([]);
    expect(describeQuotas(plan({ plan: 'owner', label: 'Propriétaire', quotas: [quota()] }))).toEqual([]);
  });

  it('date de remise à zéro : celle du serveur ou rien, jamais une date inventée', () => {
    expect(nbsp(formatReset('2026-12-04T23:00:00.000Z', 'Europe/Paris'))).toBe('5 décembre 2026 à 00:00');
    expect(nbsp(formatReset('2026-12-04T23:00:00.000Z', 'UTC'))).toBe('4 décembre 2026 à 23:00');
    expect(formatReset('bientôt')).toBeNull();
    expect(formatReset('')).toBeNull();
    expect(describeQuotas(plan({ quotas: [quota({ resetsAt: 'bientôt' })] }), PARIS)[0].lines[0].resetsAt).toBeNull();
  });
});

describe('titre de l\'onglet', () => {
  it('nom de la page puis Tessera', () => {
    expect(documentTitle('Connexion')).toBe('Connexion · Tessera');
    expect(documentTitle('Mon compte')).toBe('Mon compte · Tessera');
  });
});
