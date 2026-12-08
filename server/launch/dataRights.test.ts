/**
 * Registre des droits (docs/launch/data-rights.json, phase 5F) : cohérence avec le catalogue des droits, le garde des
 * fichiers /data et les portes de lancement ; classement de chaque colonne des fichiers remis.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyColumn, unclassifiedColumns, validateRegistry, type RightsRegistry } from './dataRights';
import { CUSTOMER_FEATURE_IDS, CUSTOMER_FEATURES, type FeatureDefinition } from '../entitlements/plans';
import { DATASET_RULES, FIELD_FEATURES } from '../entitlements/datasets';
import { playersOf, teamsOf } from '../entitlements/fixtures.testutil';
import type { GateManifest } from './gates';

const ROOT = path.resolve(__dirname, '../..');
const registry = () => JSON.parse(readFileSync(path.join(ROOT, 'docs/launch/data-rights.json'), 'utf8')) as RightsRegistry;
const gates = () => JSON.parse(readFileSync(path.join(ROOT, 'docs/launch/launch-gates.json'), 'utf8')) as GateManifest;
const exists = (p: string) => existsSync(path.join(ROOT, p));
const ctx = () => ({ fieldFeatures: FIELD_FEATURES, gateIds: new Set(gates().gates.map(g => g.id)), fileExists: exists });
const item = (id: string) => registry().items.find(i => i.id === id)!;

describe('registre des droits : cohérence', () => {
  it('registre valide et cohérent avec le serveur', () => {
    expect(validateRegistry(registry(), ctx())).toEqual([]);
  });

  it('aucun CLEAR sans preuve ; seules les polices (OFL) et la part Wikidata (CC0) sont CLEAR', () => {
    expect(registry().items.filter(i => i.status === 'CLEAR').map(i => i.id).sort()).toEqual(['fonts.ofl', 'wikidata.birth-dates']);
    const r = registry();
    r.items.find(i => i.id === 'pitchapi.identity')!.status = 'CLEAR';
    expect(validateRegistry(r, ctx())).toContain('fiche pitchapi.identity : CLEAR sans preuve');
  });

  it('chaque fonction soumise à un droit de données est décrite par une fiche GATE', () => {
    const gated = CUSTOMER_FEATURE_IDS.filter(id => (CUSTOMER_FEATURES[id] as FeatureDefinition).rights);
    for (const id of gated) expect(registry().items.some(i => i.feature === id && i.decision.includes('GATE')), id).toBe(true);
  });

  it('un champ retenu par le serveur sans fiche, ou une fiche GATE qui ne retient rien : erreur', () => {
    expect(validateRegistry(registry(), { ...ctx(), fieldFeatures: { ...FIELD_FEATURES, 'Champ fictif': 'market.values' } })).toContain('champ retenu Champ fictif absent du registre');
    const { Height: _h, ...withoutHeight } = FIELD_FEATURES;
    expect(validateRegistry(registry(), { ...ctx(), fieldFeatures: withoutHeight })).toContain('fiche transfermarkt.biography : colonne Height non retenue par le serveur (FIELD_FEATURES)');
  });

  it('Transfermarkt : jamais libre, jamais remis à un client sans porte juridique manuelle ; restrictions existantes inchangées', () => {
    const tm = registry().items.filter(i => i.source === 'transfermarkt');
    expect(tm.map(i => i.id).sort()).toEqual(['transfermarkt.age', 'transfermarkt.biography', 'transfermarkt.market']);
    expect(item('transfermarkt.market')).toMatchObject({ feature: 'market.values', decision: ['GATE'], exposure: { free: 'withheld', pro: 'withheld', ai: 'withheld' } });
    expect(item('transfermarkt.biography')).toMatchObject({ feature: 'players.bio', decision: ['GATE'], exposure: { free: 'withheld', pro: 'withheld' } });
    expect(item('transfermarkt.age').decision).toContain('MANUAL LEGAL GATE');
    const r = registry();
    r.items.find(i => i.id === 'transfermarkt.age')!.decision = ['KEEP'];
    expect(validateRegistry(r, ctx())).toContain('fiche transfermarkt.age : donnée Transfermarkt remise sans porte juridique manuelle');
  });

  it('décision du propriétaire du produit : photos, logos, données PitchAPI et modèles Tessera gardés (aucun REMOVE)', () => {
    for (const id of ['pitchapi.identity', 'pitchapi.player-metrics', 'pitchapi.events', 'pitchapi.player-photos', 'pitchapi.club-logos', 'tessera.percentiles', 'tessera.impact-models', 'tessera.client-indicators']) {
      expect(item(id).decision, id).toContain('KEEP');
      expect(item(id).exposure.pro, id).toBe('delivered');
    }
    for (const i of registry().items) expect(i.decision, i.id).not.toContain('REMOVE');
  });

  it('chaque jeu de données remis aux clients est classé (fichiers colonnes par leurs colonnes, les autres par un chemin)', () => {
    const paths = registry().items.flatMap(i => i.datasets ?? []);
    for (const rule of DATASET_RULES) {
      if (rule.mixed === 'columnar' || rule.mixed === 'small_samples') continue;
      expect(paths.some(p => rule.pattern.test(p)), String(rule.pattern)).toBe(true);
    }
  });
});

describe('registre des droits : classement des colonnes', () => {
  it('colonnes des fichiers de test (joueurs, équipes) : une fiche chacune', () => {
    expect(unclassifiedColumns(registry(), [...playersOf('2026-27').columns, ...teamsOf('2026-27').columns])).toEqual([]);
    expect(classifyColumn(registry(), 'Height')).toEqual(['transfermarkt.biography']);
    expect(classifyColumn(registry(), 'Age')).toEqual(['transfermarkt.age']);
    expect(classifyColumn(registry(), 'xG per 90')).toEqual(['pitchapi.player-metrics']);
    expect(classifyColumn(registry(), 'xG per 90 pct')).toEqual(['tessera.percentiles']);
    expect(classifyColumn(registry(), 'Image')).toEqual(['pitchapi.player-photos']);
    expect(classifyColumn(registry(), 'Colonne inventée')).toEqual([]);
  });

  // Données privées : présentes après `npm run data:pull`, absentes en CI (dépôt public)
  const dataDir = path.join(ROOT, 'public/data');
  const hasData = existsSync(path.join(dataDir, 'players'));
  it.skipIf(!hasData)('vraies données : chaque colonne des fichiers joueurs, équipes et petits temps de jeu a une fiche et une seule', () => {
    const columns = new Set<string>();
    const json = (rel: string) => JSON.parse(readFileSync(path.join(dataDir, rel), 'utf8'));
    for (const dir of ['players', 'teams']) for (const f of readdirSync(path.join(dataDir, dir))) for (const c of json(`${dir}/${f}`).columns as string[]) columns.add(c);
    for (const f of existsSync(path.join(dataDir, 'small_samples')) ? readdirSync(path.join(dataDir, 'small_samples')) : []) {
      for (const p of json(`small_samples/${f}`).players as Record<string, unknown>[]) for (const k of Object.keys(p)) columns.add(k);
    }
    expect(columns.size).toBeGreaterThan(100);
    expect(unclassifiedColumns(registry(), columns)).toEqual([]);
  }, 30_000); // environ 90 Mo de JSON à lire : à froid, plus que les 5 s par défaut
});
