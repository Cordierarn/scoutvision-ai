import { describe, expect, it } from 'vitest';
import {
  AI_ENDPOINT_FEATURES, CUSTOMER_FEATURES, CUSTOMER_FEATURE_IDS, DATA_RIGHTS, DEFAULT_PLAN, ENTITLEMENTS_VERSION, FEATURES, FREE_COMPETITIONS, OWNER_ENTITLEMENTS, OWNER_FEATURE_IDS, PLANS,
  allows, isDataRight, pendingFeatures, publicSummary, resolveEntitlements, upgradeTarget, type FeatureId,
} from './plans';
import { periodsAt } from './usage';

const NOW = Date.UTC(2026, 11, 3, 12);
// Matrice des offres : droits de données confirmés (le cas « non confirmés », par défaut, est testé à part plus bas)
const resolve = (owner: boolean, assignment: { plan: string; validUntil: number | null } | null) => resolveEntitlements({ owner, assignment, now: NOW, rights: DATA_RIGHTS });
const free = resolve(false, null);
const pro = resolve(false, { plan: 'pro', validUntil: null });

describe('catalogue des offres', () => {
  it('version, offres Free et Pro, offre par défaut', () => {
    expect(ENTITLEMENTS_VERSION).toBe(4);
    expect(Object.keys(PLANS)).toEqual(['free', 'pro']);
    expect(DEFAULT_PLAN).toBe('free');
    expect(PLANS.pro.rank).toBeGreaterThan(PLANS.free.rank);
  });

  it('aucune offre ne nomme une fonction du propriétaire ; chaque offre décide de chaque fonction client', () => {
    for (const plan of Object.values(PLANS)) {
      expect(Object.keys(plan.features).sort()).toEqual([...CUSTOMER_FEATURE_IDS].sort());
      for (const id of OWNER_FEATURE_IDS) expect(Object.keys(plan.features)).not.toContain(id);
    }
  });

  it('aucun prix dans le catalogue', () => {
    expect(JSON.stringify(PLANS)).not.toMatch(/€|eur|price|prix|amount|montant/i);
  });

  // Matrice attendue : toute modification d'une règle doit changer ce tableau (et la version)
  it.each<[FeatureId, boolean, boolean]>([
    ['players.read', true, true],
    ['players.bio', true, true],
    ['players.shots', true, true],
    ['players.heatmaps', true, true],
    ['prospects.small_samples', true, true],
    ['teams.analyze', true, true],
    ['teams.networks', true, true],
    ['comparison.use', true, true],
    ['similarity.use', true, true],
    ['prospects.use', true, true],
    ['watchlist.use', true, true],
    ['reports.dossier', true, true],
    ['recruitment.use', false, true],
    ['market.values', false, true],
    ['export.csv', false, true],
    ['export.pdf', false, true],
    ['ai.scout_report', false, true],
    ['ai.compare', false, true],
    ['ai.hunter', false, true],
    ['ai.opposition', false, true],
    ['owner.forecast', false, false],
    ['owner.betting', false, false],
    ['owner.laboratory', false, false],
  ])('%s : Free %s, Pro %s, propriétaire toujours', (feature, inFree, inPro) => {
    expect(allows(free, feature)).toBe(inFree);
    expect(allows(pro, feature)).toBe(inPro);
    expect(allows(OWNER_ENTITLEMENTS, feature)).toBe(true);
  });

  it('la matrice couvre toutes les fonctions du catalogue', () => {
    expect(Object.keys(FEATURES)).toHaveLength(23);
  });

  it('périmètre de données et quotas', () => {
    expect(free.data).toEqual({ seasons: 1, competitions: FREE_COMPETITIONS });
    expect(pro.data).toEqual({ seasons: 'unlimited', competitions: 'all' });
    expect(free.quotas['ai.requests']).toEqual({ day: 0, month: 0 });
    expect(pro.quotas['ai.requests']).toEqual({ day: 20, month: 200 });
    expect(OWNER_ENTITLEMENTS.quotas['ai.requests']).toEqual({ day: 'unlimited', month: 'unlimited' });
    expect(OWNER_ENTITLEMENTS.data).toEqual({ seasons: 'unlimited', competitions: 'all' });
  });

  it('chaque appel IA client dépend d\'une fonction d\'offre ; aucun appel du Labo paris n\'en dépend', () => {
    expect(Object.keys(AI_ENDPOINT_FEATURES).sort()).toEqual(['/api/ai/compare', '/api/ai/hunter', '/api/ai/opposition', '/api/scout-report']);
    expect(Object.keys(AI_ENDPOINT_FEATURES).some(p => p.includes('betting'))).toBe(false);
  });
});

describe('résolution des droits', () => {
  it.each([
    ['sans attribution', null, 'free', 'default'],
    ['offre inconnue du catalogue', { plan: 'platinum', validUntil: null }, 'free', 'unknown_plan'],
    ['« owner » écrit comme une offre', { plan: 'owner', validUntil: null }, 'free', 'unknown_plan'],
    ['nom hérité d\'un prototype', { plan: 'constructor', validUntil: null }, 'free', 'unknown_plan'],
    ['attribution expirée', { plan: 'pro', validUntil: NOW - 1 }, 'free', 'expired'],
    ['échéance atteinte à l\'instant', { plan: 'pro', validUntil: NOW }, 'free', 'expired'],
    ['attribution en cours', { plan: 'pro', validUntil: NOW + 1 }, 'pro', 'assignment'],
    ['attribution sans échéance', { plan: 'pro', validUntil: null }, 'pro', 'assignment'],
    ['Free attribuée', { plan: 'free', validUntil: null }, 'free', 'assignment'],
  ] as const)('%s → %s (%s)', (_label, assignment, plan, source) => {
    const e = resolve(false, assignment);
    expect(e.plan).toBe(plan);
    expect(e.source).toBe(source);
    expect(e.owner).toBe(false);
    for (const id of OWNER_FEATURE_IDS) expect(allows(e, id)).toBe(false);
  });

  it('propriétaire : tous les droits, quelle que soit l\'attribution (absente, Free, expirée, inconnue)', () => {
    for (const assignment of [null, { plan: 'free', validUntil: null }, { plan: 'pro', validUntil: NOW - 1 }, { plan: 'inconnue', validUntil: null }]) {
      expect(resolve(true, assignment)).toBe(OWNER_ENTITLEMENTS);
    }
    expect(Object.values(OWNER_ENTITLEMENTS.features).every(Boolean)).toBe(true);
  });

  it('les droits du propriétaire ne sont pas modifiables', () => {
    expect(Object.isFrozen(OWNER_ENTITLEMENTS)).toBe(true);
  });

  it('montée en gamme : Free vers Pro ; aucune pour Pro et pour le propriétaire', () => {
    expect(upgradeTarget(free)).toBe('pro');
    expect(upgradeTarget(pro)).toBeNull();
    expect(upgradeTarget(OWNER_ENTITLEMENTS)).toBeNull();
  });
});

describe('résumé remis au navigateur', () => {
  it('compte client : offre, fonctions client, périmètre, quotas, montée en gamme ; rien sur les fonctions du propriétaire', () => {
    const s = publicSummary(free, []);
    expect(s).toMatchObject({ version: ENTITLEMENTS_VERSION, plan: 'free', label: 'Free', data: { seasons: 1, competitions: [...FREE_COMPETITIONS] }, upgrade: { eligible: true, plan: 'pro', label: 'Pro' } });
    expect(Object.keys(s.features).sort()).toEqual([...CUSTOMER_FEATURE_IDS].sort());
    expect(JSON.stringify(s)).not.toMatch(/owner|forecast|betting|laboratory|source|assign/i);
  });

  it('Pro : périmètre sans limite (null), aucune montée en gamme', () => {
    expect(publicSummary(pro, null)).toMatchObject({ plan: 'pro', data: { seasons: null, competitions: null }, quotas: null, upgrade: { eligible: false, plan: null } });
  });

  it('propriétaire : fonctions du propriétaire nommées, aucune montée en gamme', () => {
    const s = publicSummary(OWNER_ENTITLEMENTS, []);
    expect(s.plan).toBe('owner');
    expect(s.features['owner.forecast']).toBe(true);
    expect(s.upgrade.eligible).toBe(false);
  });
});

describe('périodes des quotas (heure de Paris)', () => {
  it('jour et mois de Paris, remise à zéro à minuit de Paris', () => {
    const p = periodsAt(Date.UTC(2026, 11, 3, 12));
    expect(p.day.key).toBe('D:2026-12-03');
    expect(p.month.key).toBe('M:2026-12');
    expect(new Date(p.day.resetsAt).toISOString()).toBe('2026-12-03T23:00:00.000Z');
    expect(new Date(p.month.resetsAt).toISOString()).toBe('2026-12-31T23:00:00.000Z');
  });

  it('23 h 30 UTC un 31 décembre : déjà le 1er janvier à Paris', () => {
    const p = periodsAt(Date.UTC(2026, 11, 31, 23, 30));
    expect(p.day.key).toBe('D:2027-01-01');
    expect(p.month.key).toBe('M:2027-01');
    expect(new Date(p.month.resetsAt).toISOString()).toBe('2027-01-31T23:00:00.000Z');
  });

  it('heure d\'été : minuit de Paris vaut 22 h UTC ; jour du changement d\'heure compris', () => {
    expect(new Date(periodsAt(Date.UTC(2026, 6, 14, 10)).day.resetsAt).toISOString()).toBe('2026-07-14T22:00:00.000Z');
    // Nuit du 28 au 29 mars 2026 : passage à l'heure d'été
    expect(new Date(periodsAt(Date.UTC(2026, 2, 28, 12)).day.resetsAt).toISOString()).toBe('2026-03-28T23:00:00.000Z');
    expect(new Date(periodsAt(Date.UTC(2026, 2, 29, 12)).day.resetsAt).toISOString()).toBe('2026-03-29T22:00:00.000Z');
    // Nuit du 24 au 25 octobre 2026 : retour à l'heure d'hiver
    expect(new Date(periodsAt(Date.UTC(2026, 9, 25, 12)).day.resetsAt).toISOString()).toBe('2026-10-25T23:00:00.000Z');
    expect(periodsAt(Date.UTC(2026, 9, 24, 22, 30)).day.key).toBe('D:2026-10-25');
  });

  it('la remise à zéro est toujours dans le futur et ouvre une nouvelle clé', () => {
    for (const at of [Date.UTC(2026, 0, 1), Date.UTC(2026, 2, 29, 0, 59), Date.UTC(2026, 2, 29, 1, 1), Date.UTC(2026, 9, 25, 0, 30), Date.UTC(2028, 1, 29, 22, 59)]) {
      const p = periodsAt(at);
      expect(p.day.resetsAt).toBeGreaterThan(at);
      expect(periodsAt(p.day.resetsAt).day.key).not.toBe(p.day.key);
      expect(periodsAt(p.day.resetsAt - 1).day.key).toBe(p.day.key);
      expect(periodsAt(p.month.resetsAt).month.key).not.toBe(p.month.key);
      expect(periodsAt(p.month.resetsAt - 1).month.key).toBe(p.month.key);
    }
  });
});

/**
 * Pouvoir remettre une donnée n'est pas avoir le droit de la vendre : tant que le droit de redistribution d'une
 * source tierce n'est pas déclaré confirmé (TESSERA_DATA_RIGHTS), aucune offre client n'accorde ce qui en dépend.
 */
describe('droits de données non confirmés (défaut)', () => {
  const RIGHTS_GATED: FeatureId[] = ['recruitment.use', 'market.values', 'players.bio'];
  const at = (plan: string | null, rights?: readonly ('transfermarkt')[]) => resolveEntitlements({ owner: false, assignment: plan ? { plan, validUntil: null } : null, now: NOW, ...(rights ? { rights } : {}) });

  it('sources connues et fonctions concernées', () => {
    expect(DATA_RIGHTS).toEqual(['transfermarkt']);
    expect(isDataRight('transfermarkt')).toBe(true);
    for (const bad of ['', 'Transfermarkt', 'all', '*', null, undefined, 1]) expect(isDataRight(bad)).toBe(false);
    expect(pendingFeatures([])).toEqual(RIGHTS_GATED);
    expect(pendingFeatures(DATA_RIGHTS)).toEqual([]);
    expect(CUSTOMER_FEATURE_IDS.filter(id => (FEATURES[id] as { rights?: string }).rights !== undefined)).toEqual(RIGHTS_GATED);
  });

  it('sans réglage : Pro n\'accorde ni Recrutement ni valeurs de marché ; tout le reste de l\'offre est inchangé', () => {
    const withheld = at('pro');
    for (const id of RIGHTS_GATED) expect(allows(withheld, id)).toBe(false);
    expect(withheld.pending).toEqual(RIGHTS_GATED);
    for (const id of CUSTOMER_FEATURE_IDS.filter(id => !RIGHTS_GATED.includes(id))) expect(allows(withheld, id)).toBe(allows(pro, id));
    expect(withheld.data).toEqual(pro.data);
    expect(withheld.quotas).toEqual(pro.quotas);
    expect(withheld.plan).toBe('pro');
  });

  it('droit confirmé : Pro retrouve les trois fonctions ; Free retrouve seulement taille, pied et date de naissance (comme avant la version 4)', () => {
    for (const id of RIGHTS_GATED) expect(allows(at('pro', DATA_RIGHTS), id)).toBe(true);
    expect(allows(at(null, DATA_RIGHTS), 'players.bio')).toBe(true);
    for (const id of ['recruitment.use', 'market.values'] as const) expect(allows(at(null, DATA_RIGHTS), id)).toBe(false);
    expect(at('pro', DATA_RIGHTS).pending).toEqual([]);
  });

  it('offre Free : seule la fonction retenue de son offre change avec la confirmation ; les fonctions retenues sont signalées pour ne pas promettre une montée en gamme', () => {
    expect({ ...at(null, DATA_RIGHTS).features, 'players.bio': false }).toEqual(at(null).features);
    expect(at(null).pending).toEqual(RIGHTS_GATED);
  });

  it('version 4 (phase 5F) : taille, pied et date de naissance dépendent du droit Transfermarkt, l\'âge et la photo de rien', () => {
    expect(CUSTOMER_FEATURES['players.bio']).toMatchObject({ enforcement: 'dataset', rights: 'transfermarkt' });
    expect(allows(at('pro'), 'players.bio')).toBe(false);
    expect(allows(at(null), 'players.bio')).toBe(false);
    expect(allows(at('pro'), 'players.read')).toBe(true);
  });

  it('le propriétaire n\'est pas concerné', () => {
    const owner = resolveEntitlements({ owner: true, assignment: null, now: NOW });
    expect(owner).toBe(OWNER_ENTITLEMENTS);
    expect(owner.pending).toEqual([]);
    for (const id of RIGHTS_GATED) expect(allows(owner, id)).toBe(true);
  });

  it('résumé remis au navigateur : fonctions à faux et liste des fonctions indisponibles pour le moment', () => {
    const summary = publicSummary(at('pro'), []);
    expect(summary.pending).toEqual(RIGHTS_GATED);
    for (const id of RIGHTS_GATED) expect(summary.features[id]).toBe(false);
    expect(publicSummary(at('pro', DATA_RIGHTS), []).pending).toEqual([]);
    expect(publicSummary(OWNER_ENTITLEMENTS, []).pending).toEqual([]);
  });
});
