import { rmSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DATASET_RULES, FIELD_FEATURES, createDatasetGate, filterColumnar, withheldFields, withholdColumns, type DataDecision, type DatasetGate } from './datasets';
import { CUSTOMER_FEATURE_IDS, DATA_RIGHTS, FEATURES, resolveEntitlements, type Entitlements } from './plans';
import { LATEST, SEASONS, createFixtureData, playersOf } from './fixtures.testutil';

let dataDir: string;
let gate: DatasetGate;
beforeAll(() => { dataDir = createFixtureData(); gate = createDatasetGate({ dataDir }); });
afterAll(() => { rmSync(dataDir, { recursive: true, force: true }); });

// Offre Pro complète : droits de données confirmés
const pro = resolveEntitlements({ owner: false, assignment: { plan: 'pro', validUntil: null }, now: 0, rights: DATA_RIGHTS });
/** Offre hypothétique (future offre intermédiaire) : mêmes droits que Pro, périmètre modifié */
const withScope = (data: Entitlements['data'], features: Partial<Entitlements['features']> = {}): Entitlements => ({ ...pro, data, features: { ...pro.features, ...features } });
const json = async (d: DataDecision) => {
  if (d.kind !== 'generated') throw new Error(`fichier généré attendu, reçu ${d.kind}`);
  const file = await d.file();
  return file ? JSON.parse(file.body.toString('utf8')) : null;
};

describe('filtre des fichiers colonnes / lignes', () => {
  it('garde les lignes des compétitions permises, colonnes intactes', () => {
    const data = { columns: ['Player', 'Competition'], rows: [['Joueur Fictif A', 'ENG'], ['Joueur Fictif B', 'POR'], ['Joueur Fictif C', null]], extra: 1 };
    expect(filterColumnar(data, new Set(['ENG']))).toEqual({ columns: ['Player', 'Competition'], rows: [['Joueur Fictif A', 'ENG']], extra: 1 });
  });
  it('sans colonne de compétition : aucune ligne remise', () => {
    expect(filterColumnar({ columns: ['Player'], rows: [['Joueur Fictif A']] }, new Set(['ENG'])).rows).toEqual([]);
  });
});

describe('règles des jeux de données', () => {
  it('chaque règle dépend d\'une fonction client du catalogue', () => {
    for (const rule of DATASET_RULES) {
      expect(CUSTOMER_FEATURE_IDS).toContain(rule.feature);
      expect(FEATURES[rule.feature].enforcement).toBe('dataset');
    }
  });
  it('aucune règle ne remet un fichier du propriétaire', () => {
    for (const p of ['/forecast.json', '/forecast/replays/index.json', '/forecast/suggestions/index.json', '/lab/experiments.json', '/lab/coaches.json']) {
      expect(DATASET_RULES.some(r => r.pattern.test(p)), p).toBe(false);
    }
  });
});

describe('périmètres d\'offres futures', () => {
  it('deux saisons, toutes les compétitions : fichiers tels quels pour ces saisons, manifeste réduit, saison plus ancienne refusée', async () => {
    const e = withScope({ seasons: 2, competitions: 'all' });
    expect(await gate.decide(e, `/data/players/${LATEST}.json`)).toEqual({ kind: 'static' });
    expect(await gate.decide(e, `/data/players/${SEASONS[1]}.json`)).toEqual({ kind: 'static' });
    expect(await gate.decide(e, `/data/players/${SEASONS[0]}.json`)).toMatchObject({ kind: 'denied', reason: 'season' });
    expect(await gate.decide(e, `/data/shots/${SEASONS[0]}/ENG.json`)).toMatchObject({ kind: 'denied', reason: 'season' });
    const index = await json(await gate.decide(e, '/data/index.json'));
    expect(index.seasons.map((s: { id: string }) => s.id)).toEqual(SEASONS.slice(1));
    expect(index.seasons[0].players).toBe(12);
    expect(index.competitions.every((c: { seasons: string[] }) => c.seasons.length === 2)).toBe(true);
    expect(index.hasMarketValues).toBe(true);
    expect(await gate.decide(e, '/data/market.json')).toEqual({ kind: 'static' });
  });

  it('toutes les saisons, une seule compétition : fichiers filtrés, fichiers globaux non filtrables refusés', async () => {
    const e = withScope({ seasons: 'unlimited', competitions: ['POR'] });
    const players = await json(await gate.decide(e, `/data/players/${SEASONS[0]}.json`));
    expect(players.rows).toHaveLength(3);
    expect(players.rows.every((r: unknown[]) => r[3] === 'POR')).toBe(true);
    expect(await gate.decide(e, `/data/shots/${SEASONS[0]}/POR.json`)).toEqual({ kind: 'static' });
    expect(await gate.decide(e, `/data/shots/${SEASONS[0]}/ENG.json`)).toMatchObject({ kind: 'denied', reason: 'competition' });
    expect(await gate.decide(e, '/data/market.json')).toMatchObject({ kind: 'denied', reason: 'competition', feature: 'market.values' });
    expect(await gate.decide(e, '/data/models/transfer.json')).toMatchObject({ kind: 'denied', reason: 'competition', feature: 'recruitment.use' });
    const index = await json(await gate.decide(e, '/data/index.json'));
    expect(index.seasons.map((s: { players: number; teams: number; competitions: string[] }) => [s.players, s.teams, s.competitions])).toEqual([[3, 1, ['POR']], [3, 1, ['POR']], [3, 1, ['POR']]]);
    expect(index.hasMarketValues).toBe(false);
  });

  it('aucune saison, ou base joueurs retirée : rien n\'est remis', async () => {
    const none = withScope({ seasons: 0, competitions: 'all' });
    expect(await gate.decide(none, `/data/players/${LATEST}.json`)).toMatchObject({ kind: 'denied', reason: 'season' });
    expect((await json(await gate.decide(none, '/data/index.json'))).seasons).toEqual([]);
    const noPlayers = withScope({ seasons: 'unlimited', competitions: 'all' }, { 'players.read': false });
    expect(await gate.decide(noPlayers, '/data/index.json')).toMatchObject({ kind: 'denied', reason: 'feature', feature: 'players.read' });
    expect(await gate.decide(noPlayers, `/data/players/${LATEST}.json`)).toMatchObject({ kind: 'denied', feature: 'players.read' });
    expect(await gate.decide(noPlayers, '/data/models/age_curves.json')).toMatchObject({ kind: 'denied', feature: 'players.read' });
  });

  it('fichier source absent : fichier généré null (404), jamais d\'erreur', async () => {
    const e = withScope({ seasons: 'unlimited', competitions: ['POR'] });
    const d = await gate.decide(e, '/data/players/2019-20.json');
    expect(d.kind).toBe('generated');
    expect(d.kind === 'generated' ? await d.file() : 'x').toBeNull();
  });

  it('fichier filtré gardé en mémoire : même empreinte d\'une requête à l\'autre, différente d\'un périmètre à l\'autre', async () => {
    const etag = async (competitions: string[]) => {
      const d = await gate.decide(withScope({ seasons: 'unlimited', competitions }), `/data/players/${LATEST}.json`);
      return d.kind === 'generated' ? (await d.file())?.etag : null;
    };
    expect(await etag(['ENG'])).toBe(await etag(['ENG']));
    expect(await etag(['ENG'])).not.toBe(await etag(['ESP']));
    expect(await etag(['ENG', 'ESP'])).toBe(await etag(['ESP', 'ENG']));
  });
});

/**
 * Non-régression : le pipeline recopie valeur de marché, contrat et valeur estimée dans chaque fichier joueurs.
 * Refuser /data/market.json ne suffisait pas : une offre sans valeurs de marché les lisait dans /data/players/*.json.
 */
describe('champs retenus : valeurs de marché recopiées dans les fichiers joueurs', () => {
  const free = resolveEntitlements({ owner: false, assignment: null, now: 0 });
  const MARKET = ['Market value', 'Contract expires', 'Estimated value'];
  const BIO = ['Birth date', 'Foot', 'Height'];
  const column = (data: { columns: string[]; rows: unknown[][] }, name: string) => data.rows.map(r => r[data.columns.indexOf(name)]);

  it('chaque champ retenu dépend d\'une fonction client ; Pro ne retient rien, Free retient les trois champs de marché', () => {
    for (const feature of Object.values(FIELD_FEATURES)) expect(CUSTOMER_FEATURE_IDS).toContain(feature);
    expect(withheldFields(pro)).toEqual([]);
    expect(withheldFields({ ...free, features: { ...free.features, 'players.bio': true } }).sort()).toEqual([...MARKET].sort());
  });

  it('version 4 (phase 5F) : taille, pied et date de naissance retenus sans players.bio ; âge, photo et logo jamais retenus', () => {
    expect(Object.entries(FIELD_FEATURES).filter(([, f]) => f === 'players.bio').map(([k]) => k).sort()).toEqual(BIO);
    expect(withheldFields(free).sort()).toEqual([...BIO, ...MARKET].sort());
    for (const kept of ['Age', 'Image', 'Team logo', 'Passport country', 'Player', 'Rating']) expect(FIELD_FEATURES).not.toHaveProperty(kept);
  });

  it('withholdColumns : colonnes conservées, valeurs à null, source non modifiée', () => {
    const source = playersOf(LATEST);
    const out = withholdColumns(source, MARKET);
    expect(out.columns).toEqual(source.columns);
    for (const name of MARKET) expect(column(out, name).every(v => v === null)).toBe(true);
    expect(column(out, 'Minutes played')).toEqual(column(source, 'Minutes played'));
    expect(column(source, 'Market value').every(v => typeof v === 'number')).toBe(true);
    expect(withholdColumns(source, [])).toBe(source);
    expect(withholdColumns(source, ['Colonne absente'])).toBe(source);
  });

  it('offre Free : aucune valeur de marché, aucun contrat, aucune valeur estimée dans le fichier joueurs remis', async () => {
    const players = await json(await gate.decide(free, `/data/players/${LATEST}.json`));
    expect(players.columns).toEqual(playersOf(LATEST).columns);
    expect(players.rows.length).toBeGreaterThan(0);
    for (const name of MARKET) expect(column(players, name).every((v: unknown) => v === null)).toBe(true);
    expect(JSON.stringify(players)).not.toContain('2099-06-30');
    const small = await json(await gate.decide(free, `/data/small_samples/${LATEST}.json`));
    expect(small.players.length).toBeGreaterThan(0);
    expect(small.players.every((p: Record<string, unknown>) => p['Market value'] === null)).toBe(true);
  });

  it('toutes les compétitions mais sans valeurs de marché : fichier joueurs complet en lignes, champs à null, market.json refusé, manifeste sans valeurs de marché', async () => {
    const e = withScope({ seasons: 'unlimited', competitions: 'all' }, { 'market.values': false });
    const players = await json(await gate.decide(e, `/data/players/${SEASONS[0]}.json`));
    expect(players.rows.length).toBe(playersOf(SEASONS[0]).rows.length);
    for (const name of MARKET) expect(column(players, name).every((v: unknown) => v === null)).toBe(true);
    expect(await gate.decide(e, '/data/market.json')).toEqual({ kind: 'denied', reason: 'feature', feature: 'market.values' });
    expect((await json(await gate.decide(e, '/data/index.json'))).hasMarketValues).toBe(false);
    // Fichiers sans champ retenu : tels quels
    expect((await gate.decide(e, `/data/shots/${LATEST}/POR.json`)).kind).toBe('static');
  });

  it('offre Pro : fichier joueurs tel quel, valeurs de marché comprises', async () => {
    expect((await gate.decide(pro, `/data/players/${LATEST}.json`)).kind).toBe('static');
    expect((await gate.decide(pro, '/data/market.json')).kind).toBe('static');
  });

  it('offre Pro sans droit de données confirmé : toutes les lignes, champs de marché à null, valeurs de marché et modèle de transfert refusés', async () => {
    const withheld = resolveEntitlements({ owner: false, assignment: { plan: 'pro', validUntil: null }, now: 0 });
    const players = await json(await gate.decide(withheld, `/data/players/${SEASONS[0]}.json`));
    expect(players.rows.length).toBe(playersOf(SEASONS[0]).rows.length);
    for (const name of MARKET) expect(column(players, name).every((v: unknown) => v === null)).toBe(true);
    expect(await gate.decide(withheld, '/data/market.json')).toEqual({ kind: 'denied', reason: 'feature', feature: 'market.values' });
    expect(await gate.decide(withheld, '/data/models/transfer.json')).toEqual({ kind: 'denied', reason: 'feature', feature: 'recruitment.use' });
    expect((await json(await gate.decide(withheld, '/data/index.json'))).hasMarketValues).toBe(false);
    // Le reste de l'offre Pro n'est pas touché
    expect((await gate.decide(withheld, `/data/shots/${SEASONS[0]}/POR.json`)).kind).toBe('static');
    expect((await gate.decide(withheld, `/data/teams/${SEASONS[0]}.json`)).kind).not.toBe('denied');
  });
});
