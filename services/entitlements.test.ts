/** Droits de l'offre côté navigateur : lecture de la réponse du serveur et fonctions proposées (comptes fictifs) */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { can, currentEntitlements, lockedMessage, parseEntitlements, scopeSummary, setEntitlements } from './entitlements';
import { DATA_RIGHTS, PLANS, publicSummary, resolveEntitlements } from '../server/entitlements/plans';
import { checkSession } from './authService';
import { dataLoader } from './dataLoader';
import { exportToCSV } from '../utils/exportUtils';
import type { PlayerData } from '../types';

const NOW = Date.UTC(2026, 0, 15, 12);
// Droits de données confirmés par défaut dans ces tests ; `rights: []` : non confirmés (défaut du serveur)
const summaryOf = (plan: string | null, rights: readonly ('transfermarkt')[] = DATA_RIGHTS) => publicSummary(resolveEntitlements({ owner: false, assignment: plan ? { plan, validUntil: null } : null, now: NOW, rights }), []);
const reply = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));

afterEach(() => { setEntitlements(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('parseEntitlements : réponse du serveur', () => {
  it('lit le résumé produit par le serveur pour chaque offre, sans rien ajouter', () => {
    for (const plan of ['free', 'pro'] as const) {
      const e = parseEntitlements(JSON.parse(JSON.stringify(summaryOf(plan))));
      expect(e?.plan).toBe(plan);
      expect(e?.label).toBe(PLANS[plan].label);
      expect(e?.features).toEqual(PLANS[plan].features);
    }
    const free = parseEntitlements(JSON.parse(JSON.stringify(summaryOf('free'))));
    expect(free?.data).toEqual({ seasons: 1, competitions: ['ENG', 'ESP', 'FRA', 'GER', 'ITA'] });
    expect(free?.upgrade).toEqual({ eligible: true, plan: 'pro', label: PLANS.pro.label });
    expect(parseEntitlements(JSON.parse(JSON.stringify(summaryOf('pro'))))?.data).toEqual({ seasons: null, competitions: null });
  });

  it('forme inattendue : null, jamais des droits par défaut', () => {
    for (const bad of [null, undefined, 'pro', 42, [], {}, { plan: 'pro' }, { plan: 'pro', label: 'Pro' }, { plan: 'pro', label: 'Pro', features: [] }, { plan: 1, label: 'x', features: {} }]) {
      expect(parseEntitlements(bad)).toBeNull();
    }
  });

  it('une fonction n\'est accordée que par la valeur true', () => {
    const e = parseEntitlements({ plan: 'free', label: 'Free', features: { 'export.csv': 'true', 'export.pdf': 1, 'players.read': true } });
    expect(e?.features).toEqual({ 'export.csv': false, 'export.pdf': false, 'players.read': true });
  });

  it('quotas : limite absente lue comme sans limite, période inconnue lue comme journalière', () => {
    const e = parseEntitlements({ plan: 'pro', label: 'Pro', features: {}, quotas: [{ id: 'ai.requests', label: 'Requêtes IA', period: 'month', limit: 200, used: 3, remaining: 197, resetsAt: '2026-02-01T00:00:00.000Z' }, { id: 'x', period: 'siècle' }, 'bruit'] });
    expect(e?.quotas).toEqual([
      { id: 'ai.requests', label: 'Requêtes IA', period: 'month', limit: 200, used: 3, remaining: 197, resetsAt: '2026-02-01T00:00:00.000Z' },
      { id: 'x', label: '', period: 'day', limit: null, used: 0, remaining: null, resetsAt: '' },
    ]);
  });
});

describe('can, lockedMessage, scopeSummary', () => {
  it('sans droits remis (offres non appliquées) : toutes les fonctions client sont proposées', () => {
    expect(currentEntitlements()).toBeNull();
    expect(can('export.csv')).toBe(true);
    expect(can('recruitment.use')).toBe(true);
    expect(scopeSummary()).toBeNull();
  });

  it('offre Free : fonctions absentes non proposées, message qui nomme l\'offre supérieure', () => {
    setEntitlements(parseEntitlements(JSON.parse(JSON.stringify(summaryOf('free')))));
    expect(can('players.read')).toBe(true);
    expect(can('comparison.use')).toBe(true);
    for (const f of ['export.csv', 'export.pdf', 'recruitment.use', 'market.values', 'ai.scout_report'] as const) expect(can(f)).toBe(false);
    expect(lockedMessage('Export CSV')).toBe(`Export CSV : fonction incluse dans l'offre ${PLANS.pro.label}, absente de l'offre ${PLANS.free.label}.`);
    expect(scopeSummary()).toBe('saison en cours, 5 compétitions');
  });

  it('offre Pro : tout est proposé, périmètre complet', () => {
    setEntitlements(parseEntitlements(JSON.parse(JSON.stringify(summaryOf('pro')))));
    for (const f of Object.keys(PLANS.pro.features) as (keyof typeof PLANS.pro.features)[]) expect(can(f)).toBe(true);
    expect(scopeSummary()).toBeNull();
  });

  it('fonction retenue faute de droit de données : indisponible pour le moment, sans renvoi vers une autre offre', () => {
    for (const plan of ['free', 'pro'] as const) {
      setEntitlements(parseEntitlements(JSON.parse(JSON.stringify(summaryOf(plan, [])))));
      expect(currentEntitlements()?.pending).toEqual(['recruitment.use', 'market.values', 'players.bio']);
      expect(can('recruitment.use')).toBe(false);
      expect(can('market.values')).toBe(false);
      expect(lockedMessage('Recrutement', currentEntitlements(), 'recruitment.use')).toBe('Recrutement : fonction indisponible pour le moment.');
    }
    // Une fonction simplement absente de l'offre garde son message
    setEntitlements(parseEntitlements(JSON.parse(JSON.stringify(summaryOf('free', [])))));
    expect(lockedMessage('Export CSV', currentEntitlements(), 'export.csv')).toContain(`offre ${PLANS.pro.label}`);
    // Résumé d'un serveur plus ancien (sans `pending`) : liste vide
    expect(parseEntitlements({ plan: 'pro', label: 'Pro', features: {} })?.pending).toEqual([]);
    expect(parseEntitlements({ plan: 'pro', label: 'Pro', features: {}, pending: ['a', 1, null] })?.pending).toEqual(['a']);
  });

  it('fonction inconnue du résumé : refusée', () => {
    setEntitlements({ plan: 'free', label: 'Free', features: {}, data: { seasons: null, competitions: null }, quotas: null, upgrade: { eligible: false, plan: null, label: null }, pending: [] });
    expect(can('players.read')).toBe(false);
    expect(lockedMessage('Recrutement')).toBe('Recrutement : fonction absente de l\'offre Free.');
  });
});

describe('checkSession : droits de l\'offre', () => {
  const base = { authenticated: true, user: 'client@exemple.invalid', role: 'member', provider: 'supabase', appAccess: true, storageNamespace: 'u-abc' };

  it('offres appliquées : les droits remis par le serveur sont dans la session', async () => {
    vi.stubGlobal('fetch', reply({ ...base, entitlementsEnforced: true, entitlements: summaryOf('free') }));
    const r = await checkSession();
    expect(r.status === 'authenticated' && r.session.entitlements?.plan).toBe('free');
  });

  it('offres appliquées mais droits absents ou illisibles : erreur, jamais un accès complet par défaut', async () => {
    for (const entitlements of [null, undefined, 'pro', { plan: 'pro' }]) {
      vi.stubGlobal('fetch', reply({ ...base, entitlementsEnforced: true, entitlements }));
      expect((await checkSession()).status).toBe('error');
    }
  });

  it('offres non appliquées : aucun droit en session, même si le corps en contient', async () => {
    vi.stubGlobal('fetch', reply({ ...base, entitlements: summaryOf('free') }));
    const r = await checkSession();
    expect(r.status === 'authenticated' && r.session.entitlements).toBeNull();
  });
});

describe('fonctions hors de l\'offre : rien n\'est demandé ni produit', () => {
  it('modèle de transfert et valeurs de marché : aucun appel réseau', async () => {
    setEntitlements(parseEntitlements(JSON.parse(JSON.stringify(summaryOf('free')))));
    const fetchSpy = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
    expect(await dataLoader.loadTransferModel()).toBeNull();
    expect(await dataLoader.loadMarketValues()).toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('export CSV : aucun fichier créé, le motif est affiché', () => {
    setEntitlements(parseEntitlements(JSON.parse(JSON.stringify(summaryOf('free')))));
    const alertSpy = vi.fn();
    vi.stubGlobal('alert', alertSpy);
    const createUrl = vi.fn(() => 'blob:x');
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: createUrl }));
    exportToCSV([{ Player: 'Joueur Fictif', Team: 'Club Fictif' } as unknown as PlayerData], 'export');
    expect(createUrl).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith(lockedMessage('Export CSV'));
  });
});
