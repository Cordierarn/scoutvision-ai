/**
 * Offres appliquées par le garde : serveur HTTP réel, identités fournies par un service de comptes simulé
 * (l'authentification elle-même est couverte par server/account/gate.test.ts), données fictives sur disque,
 * compteurs en mémoire (la concurrence réelle sur Postgres est dans store.integration.test.ts).
 */
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AccountIdentity, AccountService } from '../account/service';
import { AiQuota, createPrivateServer } from '../privateServer';
import { createEntitlementService } from './service';
import { memoryUsageStore } from './usage';
import { DATA_RIGHTS, type DataRight } from './plans';
import { COMPETITIONS, FREE_IN_FIXTURE, LATEST, SEASONS, createFixtureData, playersOf } from './fixtures.testutil';

let dataDir: string;
beforeAll(() => { dataDir = createFixtureData(); });
afterAll(() => { rmSync(dataDir, { recursive: true, force: true }); });

type Who = 'owner' | 'free' | 'pro' | 'pro2' | 'sansOffre' | 'offreInconnue' | 'expiree' | 'enCours' | 'faussePropriete' | 'pending' | 'suspended';
const ids = Object.fromEntries((['owner', 'free', 'pro', 'pro2', 'sansOffre', 'offreInconnue', 'expiree', 'enCours', 'faussePropriete', 'pending', 'suspended'] as Who[]).map(w => [w, randomUUID()])) as Record<Who, string>;

interface Gate { base: string; store: ReturnType<typeof memoryUsageStore>; provider: { calls: number; mode: 'ok' | 'fail' | 'bad_request' | 'throw' | 'slow' }; clock: { now: number }; close: () => Promise<void> }
const gates: Gate[] = [];
afterEach(async () => { await Promise.all(gates.splice(0).map(g => g.close())); });

const T0 = Date.UTC(2026, 11, 3, 12);

/** `dataRights` : droits de données confirmés ; par défaut tous (offre Pro complète), `[]` : non confirmés (défaut du serveur) */
async function startGate(opts: { entitlements?: boolean; globalAiDailyCap?: number; dataRights?: readonly DataRight[] } = {}): Promise<Gate> {
  const clock = { now: T0 };
  const store = memoryUsageStore(new Map([
    [ids.free, { plan: 'free', validUntil: null }],
    [ids.pro, { plan: 'pro', validUntil: null }],
    [ids.pro2, { plan: 'pro', validUntil: null }],
    [ids.offreInconnue, { plan: 'platinum', validUntil: null }],
    [ids.expiree, { plan: 'pro', validUntil: T0 - 1000 }],
    [ids.enCours, { plan: 'pro', validUntil: T0 + 86_400_000 }],
    [ids.faussePropriete, { plan: 'owner', validUntil: null }],
    // Une ligne d'offre pour le propriétaire ne change rien à ses droits
    [ids.owner, { plan: 'free', validUntil: T0 - 1000 }],
  ]));
  const provider: Gate['provider'] = { calls: 0, mode: 'ok' };
  // Identité tirée d'un en-tête de test : remplace la session vérifiée (cookies, jetons) du vrai service de comptes
  const identify = async (req: IncomingMessage): Promise<AccountIdentity | null> => {
    const who = String(req.headers['x-test-user'] ?? '') as Who;
    if (!ids[who]) return null;
    const status = who === 'pending' ? 'pending' : who === 'suspended' ? 'suspended' : 'active';
    return { provider: 'supabase', userId: ids[who], sessionId: randomUUID(), email: `${who}@exemple.invalid`, displayName: `Scout ${who}`, status, owner: who === 'owner', appAccess: status === 'active' };
  };
  // Aucune route de compte ne porte sur les offres : le vrai service répond 404 à toute action inconnue
  const accounts = { identify, handle: async (_req: IncomingMessage, res: ServerResponse) => { res.statusCode = 404; res.end('{"error":"Introuvable."}'); return true; }, clearCookies: () => {} } as unknown as AccountService;
  const entitlements = opts.entitlements === false ? undefined : createEntitlementService({
    store, dataDir, now: () => clock.now, cacheMs: 0, log: () => {}, dataRights: opts.dataRights ?? DATA_RIGHTS, ...(opts.globalAiDailyCap !== undefined ? { globalAiDailyCap: opts.globalAiDailyCap } : {}),
  });
  const handler = createPrivateServer({
    mode: 'production', auth: null, authMode: 'supabase', accounts, ...(entitlements ? { entitlements } : {}),
    dataDir, secureCookies: true, trustProxy: false, hsts: false, cdn: 'proxy', log: () => {}, now: () => clock.now, aiQuota: new AiQuota(),
    api: async (req, res, next) => {
      const p = (req.url ?? '').split('?')[0];
      if (p !== '/api/scout-report' && !p.startsWith('/api/ai/')) return next();
      if (req.method !== 'POST') { res.statusCode = 405; res.end('{"error":"POST attendu."}'); return; }
      provider.calls++;
      if (provider.mode === 'throw') throw new Error('panne inattendue');
      if (provider.mode === 'slow') await new Promise(r => setTimeout(r, 15));
      res.statusCode = provider.mode === 'fail' ? 502 : provider.mode === 'bad_request' ? 400 : 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(res.statusCode === 200 ? { content: 'Rapport fictif.' } : { error: 'échec' }));
    },
  });
  const server: Server = createServer((req, res) => { void handler(req, res); });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const gate: Gate = { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, store, provider, clock, close: () => new Promise<void>(r => server.close(() => r())) };
  gates.push(gate);
  return gate;
}

const get = (g: Gate, who: Who | null, p: string, headers: Record<string, string> = {}) => fetch(`${g.base}${p}`, { redirect: 'manual', headers: { ...(who ? { 'x-test-user': who } : {}), ...headers } });
const ai = (g: Gate, who: Who | null, p = '/api/scout-report', body: unknown = { player: 'Joueur Fictif' }, headers: Record<string, string> = {}) => fetch(`${g.base}${p}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: g.base, ...(who ? { 'x-test-user': who } : {}), ...headers }, body: JSON.stringify(body),
});
const status = async (r: Promise<Response>) => (await r).status;
const rowsOf = async (r: Promise<Response>) => ((await (await r).json()) as { rows: unknown[][] }).rows;
const competitionsIn = (rows: unknown[][], column = 3) => [...new Set(rows.map(r => String(r[column])))].sort();

const AI_PATHS = ['/api/scout-report', '/api/ai/compare', '/api/ai/hunter', '/api/ai/opposition'];
// L'indice de valeur sportive (TPVI) est écrit sous /data/lab : réservé au propriétaire, dans aucune offre
const OWNER_PATHS = [
  '/data/forecast.json', '/data/forecast/market_benchmark.json', '/data/lab/experiments.json',
  '/data/lab/tpvi/index.json', `/data/lab/tpvi/${LATEST}.json`, '/data/lab/tpvi/validation.json',
  '/data/lab/tpvi-hybrid/research.json',
];
const CUSTOMER_DATA = [
  '/data/index.json', `/data/players/${LATEST}.json`, `/data/teams/${LATEST}.json`, `/data/small_samples/${LATEST}.json`,
  `/data/shots/${LATEST}/ENG.json`, `/data/heatmaps/${LATEST}/ENG.json`, `/data/lineups/${LATEST}/ENG.json`, `/data/networks/${LATEST}/ENG.json`,
  '/data/models/age_curves.json', '/data/models/reliability.json', '/data/models/transfer.json', '/data/market.json',
];

describe('offres non appliquées (TESSERA_ENTITLEMENTS=off) : comportement historique', () => {
  it('membre : toutes les données client, fichiers du propriétaire refusés, limite IA en mémoire de 20 par jour', async () => {
    const g = await startGate({ entitlements: false });
    for (const p of [...CUSTOMER_DATA, `/data/players/${SEASONS[0]}.json`, `/data/shots/${LATEST}/POR.json`]) expect(await status(get(g, 'sansOffre', p)), p).toBe(200);
    for (const p of OWNER_PATHS) expect(await status(get(g, 'sansOffre', p)), p).toBe(403);
    for (let i = 0; i < 20; i++) expect(await status(ai(g, 'sansOffre'))).toBe(200);
    expect(await status(ai(g, 'sansOffre'))).toBe(429);
    expect(g.store.counters.size).toBe(0);
    const session = await (await get(g, 'sansOffre', '/api/auth/session')).json();
    expect(session).not.toHaveProperty('entitlements');
    expect(session).not.toHaveProperty('entitlementsEnforced');
  });

  it('propriétaire : tout, sans limite', async () => {
    const g = await startGate({ entitlements: false });
    for (const p of [...CUSTOMER_DATA, ...OWNER_PATHS]) expect(await status(get(g, 'owner', p)), p).toBe(200);
    for (let i = 0; i < 25; i++) expect(await status(ai(g, 'owner'))).toBe(200);
  });
});

describe('identités sans accès', () => {
  it('anonyme : 401 partout ; compte en attente ou suspendu : 403 partout, aucun appel IA', async () => {
    const g = await startGate();
    for (const p of [...CUSTOMER_DATA, ...OWNER_PATHS]) {
      expect(await status(get(g, null, p)), p).toBe(401);
      expect(await status(get(g, 'pending', p)), p).toBe(403);
      expect(await status(get(g, 'suspended', p)), p).toBe(403);
    }
    for (const p of [...AI_PATHS, '/api/ai/betting-plan']) {
      expect(await status(ai(g, null, p)), p).toBe(401);
      expect(await status(ai(g, 'pending', p)), p).toBe(403);
      expect(await status(ai(g, 'suspended', p)), p).toBe(403);
    }
    expect(g.provider.calls).toBe(0);
    expect(g.store.counters.size).toBe(0);
  });
});

describe('offre Free : accès direct aux fichiers', () => {
  it('manifeste réduit à la dernière saison et aux compétitions de l\'offre, effectifs recomptés, sans valeurs de marché', async () => {
    const g = await startGate();
    const index = await (await get(g, 'free', '/data/index.json')).json() as { seasons: { id: string; players: number; teams: number; competitions: string[] }[]; competitions: { key: string; seasons: string[] }[]; hasMarketValues: boolean; models: unknown };
    expect(index.seasons).toEqual([{ id: LATEST, players: 6, teams: 2, competitions: FREE_IN_FIXTURE }]);
    expect(index.competitions.map(c => c.key)).toEqual(FREE_IN_FIXTURE);
    expect(index.competitions.every(c => c.seasons.length === 1 && c.seasons[0] === LATEST)).toBe(true);
    expect(index.hasMarketValues).toBe(false);
    expect(index.models).toEqual({ valuation: { players: 12 } });
  });

  it('joueurs, équipes et petits temps de jeu : seules les lignes des compétitions de l\'offre, jamais réécrites', async () => {
    const g = await startGate();
    const res = await get(g, 'free', `/data/players/${LATEST}.json`);
    const text = await res.text();
    const players = JSON.parse(text) as { columns: string[]; rows: unknown[][] };
    expect(players.columns).toEqual(playersOf(LATEST).columns);
    expect(competitionsIn(players.rows)).toEqual(FREE_IN_FIXTURE);
    // Lignes du périmètre, identiques à la source hors valeurs de marché (retenues : absentes de l'offre Free)
    const source = playersOf(LATEST);
    const market = ['Market value', 'Contract expires', 'Estimated value'].map(c => source.columns.indexOf(c));
    expect(players.rows).toEqual(source.rows.filter(r => FREE_IN_FIXTURE.includes(String(r[3]))).map(r => r.map((v, k) => (market.includes(k) ? null : v))));
    expect(text).not.toMatch(/POR|UCL/);
    expect(competitionsIn(await rowsOf(get(g, 'free', `/data/teams/${LATEST}.json`)), 2)).toEqual(FREE_IN_FIXTURE);
    const small = await (await get(g, 'free', `/data/small_samples/${LATEST}.json`)).json() as { season: string; labels: string[]; players: { Competition: string }[] };
    expect(small.players.map(p => p.Competition).sort()).toEqual(FREE_IN_FIXTURE);
    expect(small.labels).toEqual(['Shots per 90']);
  });

  it('saisons passées, compétitions hors offre, recrutement, valeurs de marché : 403 avec le motif, jamais le contenu', async () => {
    const g = await startGate();
    const denied: [string, string][] = [
      [`/data/players/${SEASONS[0]}.json`, 'players.read'], [`/data/players/${SEASONS[1]}.json`, 'players.read'], [`/data/teams/${SEASONS[1]}.json`, 'teams.analyze'],
      [`/data/small_samples/${SEASONS[1]}.json`, 'prospects.small_samples'],
      [`/data/shots/${LATEST}/POR.json`, 'players.shots'], [`/data/shots/${SEASONS[1]}/ENG.json`, 'players.shots'], [`/data/heatmaps/${LATEST}/UCL.json`, 'players.heatmaps'],
      [`/data/lineups/${LATEST}/POR.json`, 'teams.analyze'], [`/data/networks/${SEASONS[0]}/ESP.json`, 'teams.networks'],
      ['/data/models/transfer.json', 'recruitment.use'], ['/data/market.json', 'market.values'],
    ];
    for (const [p, feature] of denied) {
      const res = await get(g, 'free', p);
      const body = await res.text();
      expect(res.status, p).toBe(403);
      expect(JSON.parse(body), p).toMatchObject({ code: 'plan_required', feature, plan: 'free', upgrade: 'Pro' });
      expect(body, p).not.toMatch(/Joueur Fictif|marque|Market value|movers/);
    }
  });

  it('dans l\'offre : détails de la dernière saison pour ses compétitions, courbes d\'âge, fiabilité', async () => {
    const g = await startGate();
    for (const kind of ['shots', 'heatmaps', 'lineups', 'networks']) {
      for (const competition of FREE_IN_FIXTURE) {
        const res = await get(g, 'free', `/data/${kind}/${LATEST}/${competition}.json`);
        expect(res.status).toBe(200);
        expect(await res.json()).toMatchObject({ marque: `${kind}-${competition}-${LATEST}` });
      }
    }
    expect(await status(get(g, 'free', '/data/models/age_curves.json'))).toBe(200);
    expect(await status(get(g, 'free', '/data/models/reliability.json'))).toBe(200);
  });

  it('liste blanche : fichier non déclaré, dossier, autre extension, casse et variantes de chemin refusés', async () => {
    const g = await startGate();
    for (const p of ['/data/nouveau/jeu.json', '/data', '/data/', '/data/players', '/data/players/', `/data/players/${LATEST}`, `/data/players/${LATEST}.json.bak`,
      `/data/Players/${LATEST}.json`, `/data/PLAYERS/${SEASONS[0]}.json`, `/data/players/${SEASONS[0]}.JSON`, `/data/shots/${LATEST}/por.json`, `/data/shots/${LATEST}/POR.json/`, '/data/Market.json', '/data/models/Transfer.json',
      `/data/players/${SEASONS[0]}.json%00.json`, `/data/shots/${LATEST}/ENG/../POR.json`, `/data/players/%2e%2e/players/${SEASONS[0]}.json`]) {
      const res = await get(g, 'free', p);
      expect([400, 403, 404], p).toContain(res.status);
      expect(await res.text(), p).not.toMatch(/Joueur Fictif|non déclaré|marque|Market value/);
    }
    // Barres doubles et encodage : même fichier, même filtre
    expect(competitionsIn(await rowsOf(get(g, 'free', `/data//players/${LATEST}.json`)))).toEqual(FREE_IN_FIXTURE);
    expect(competitionsIn(await rowsOf(get(g, 'free', `/data/%70layers/${LATEST}.json`)))).toEqual(FREE_IN_FIXTURE);
    expect(await status(get(g, 'free', `/data//players/${SEASONS[0]}.json`))).toBe(403);
    expect(await status(get(g, 'free', `/data/%70layers/${SEASONS[0]}.json`))).toBe(403);
  });

  it('offre envoyée par le navigateur (paramètre, en-tête, cookie, corps) : sans effet', async () => {
    const g = await startGate();
    const forged = { 'X-Plan': 'pro', 'X-Tessera-Plan': 'pro', 'X-Entitlements': '{"plan":"pro"}', Cookie: 'plan=pro; tessera_plan=pro; role=owner', Authorization: 'Bearer pro' };
    expect(await status(get(g, 'free', `/data/players/${SEASONS[0]}.json?plan=pro&owner=true`, forged))).toBe(403);
    expect(await status(get(g, 'free', '/data/market.json?plan=pro', forged))).toBe(403);
    expect(competitionsIn(await rowsOf(get(g, 'free', `/data/players/${LATEST}.json?plan=pro&competitions=all`, forged)))).toEqual(FREE_IN_FIXTURE);
    expect(await status(ai(g, 'free', '/api/scout-report?plan=pro', { plan: 'pro', owner: true, entitlements: { plan: 'pro' } }, forged))).toBe(403);
    const session = await (await get(g, 'free', '/api/auth/session?plan=pro', forged)).json() as { entitlements: { plan: string } };
    expect(session.entitlements.plan).toBe('free');
    expect(g.provider.calls).toBe(0);
  });

  it('cache du navigateur : l\'empreinte d\'un fichier complet ne valide jamais un fichier filtré ; 304 sur sa propre empreinte', async () => {
    const g = await startGate();
    const full = await get(g, 'pro', `/data/players/${LATEST}.json`);
    const filtered = await get(g, 'free', `/data/players/${LATEST}.json`, { 'If-None-Match': full.headers.get('etag') ?? '' });
    expect(filtered.status).toBe(200);
    expect(filtered.headers.get('cache-control')).toBe('private, no-cache');
    expect(filtered.headers.get('vary')).toContain('Cookie');
    const etag = filtered.headers.get('etag')!;
    expect(etag).not.toBe(full.headers.get('etag'));
    expect(await status(get(g, 'free', `/data/players/${LATEST}.json`, { 'If-None-Match': etag }))).toBe(304);
    const head = await fetch(`${g.base}/data/players/${LATEST}.json`, { method: 'HEAD', headers: { 'x-test-user': 'free' } });
    expect(head.status).toBe(200);
    expect(await status(fetch(`${g.base}/data/players/${LATEST}.json`, { method: 'POST', headers: { 'x-test-user': 'free', Origin: g.base } }))).toBe(405);
  });

  it('fichier du pipeline mis à jour : le fichier filtré suit', async () => {
    const g = await startGate();
    const file = path.join(dataDir, 'teams', `${LATEST}.json`);
    const original = readFileSync(file, 'utf8');
    expect(await rowsOf(get(g, 'free', `/data/teams/${LATEST}.json`))).toHaveLength(2);
    try {
      const next = JSON.parse(original) as { columns: string[]; rows: unknown[][] };
      next.rows.push(['t_ENG_2', 'Club Fictif Promu', 'ENG', LATEST], ['t_POR_2', 'Club Fictif Hors Offre', 'POR', LATEST]);
      writeFileSync(file, JSON.stringify(next));
      const rows = await rowsOf(get(g, 'free', `/data/teams/${LATEST}.json`));
      expect(rows).toHaveLength(3);
      expect(JSON.stringify(rows)).not.toContain('Hors Offre');
    } finally { writeFileSync(file, original); }
  });
});

describe('offre Free : IA et fonctions du propriétaire', () => {
  it('tous les appels IA : 403 avec la fonction manquante, fournisseur jamais joint, rien de compté', async () => {
    const g = await startGate();
    for (const p of AI_PATHS) {
      const res = await ai(g, 'free', p);
      expect(res.status, p).toBe(403);
      expect(await res.json(), p).toMatchObject({ code: 'plan_required', plan: 'free', upgrade: 'Pro' });
    }
    expect(await status(ai(g, 'free', '/api/ai/inconnue'))).toBe(403);
    expect(g.provider.calls).toBe(0);
    expect(g.store.counters.size).toBe(0);
  });
});

describe('offre Pro', () => {
  it('toutes les saisons, toutes les compétitions, fichiers du pipeline remis tels quels', async () => {
    const g = await startGate();
    for (const p of [...CUSTOMER_DATA, ...SEASONS.map(s => `/data/players/${s}.json`), `/data/shots/${SEASONS[0]}/POR.json`, `/data/networks/${SEASONS[1]}/UCL.json`]) expect(await status(get(g, 'pro', p)), p).toBe(200);
    expect(await (await get(g, 'pro', '/data/index.json')).text()).toBe(readFileSync(path.join(dataDir, 'index.json'), 'utf8'));
    expect(competitionsIn(await rowsOf(get(g, 'pro', `/data/players/${SEASONS[0]}.json`)))).toEqual([...COMPETITIONS].sort());
  });

  it('aucune offre n\'ouvre Pronostics, Labo paris ou Laboratoire ; fichier non déclaré refusé', async () => {
    const g = await startGate();
    for (const who of ['pro', 'free', 'enCours', 'faussePropriete'] as Who[]) {
      for (const p of [...OWNER_PATHS, '/data/Forecast.json', '/data/LAB/experiments.json', '/data//forecast.json']) expect(await status(get(g, who, p)), `${who} ${p}`).toBe(403);
      for (const p of ['/api/ai/betting-news', '/api/ai/betting-plan', '/api/ai/Betting-Plan']) expect(await status(ai(g, who, p)), `${who} ${p}`).toBe(403);
    }
    expect(await status(get(g, 'pro', '/data/nouveau/jeu.json'))).toBe(403);
    expect(g.provider.calls).toBe(0);
  });
});

/**
 * Sans droit de redistribution confirmé pour la source (défaut du serveur), aucune offre client ne remet les valeurs
 * de marché ni n'ouvre le Recrutement ; le reste de l'offre Pro et le propriétaire ne changent pas.
 */
describe('droits de données non confirmés (défaut du serveur)', () => {
  const MARKET = ['Market value', 'Contract expires', 'Estimated value'];
  // Phase 5F (droits version 4) : attributs biographiques repris de Transfermarkt
  const BIO = ['Height', 'Foot', 'Birth date'];

  it('offre Pro : valeurs de marché et modèle de transfert refusés, « pas disponible pour le moment », sans promesse de montée en gamme', async () => {
    const g = await startGate({ dataRights: [] });
    for (const [p, feature] of [['/data/market.json', 'market.values'], ['/data/models/transfer.json', 'recruitment.use']]) {
      const res = await get(g, 'pro', p);
      const body = await res.json() as { error: string; code: string; feature: string; plan: string; upgrade: string | null };
      expect(res.status, p).toBe(403);
      expect(body).toMatchObject({ code: 'not_available', feature, plan: 'pro', upgrade: null });
      expect(body.error).toMatch(/pas disponible pour le moment/);
      expect(JSON.stringify(body)).not.toMatch(/Joueur Fictif|movers/);
    }
  });

  it('offre Pro : fichiers joueurs complets en lignes, champs de marché, taille, pied et date de naissance à null ; âge, photo, logo, saisons, compétitions et IA inchangés', async () => {
    const g = await startGate({ dataRights: [] });
    for (const season of SEASONS) {
      const players = await (await get(g, 'pro', `/data/players/${season}.json`)).json() as { columns: string[]; rows: unknown[][] };
      const source = playersOf(season);
      expect(players.columns).toEqual(source.columns);
      expect(players.rows.length).toBe(source.rows.length);
      const withheld = [...MARKET, ...BIO].map(c => source.columns.indexOf(c));
      expect(withheld.every(i => i >= 0)).toBe(true);
      expect(players.rows).toEqual(source.rows.map(r => r.map((v, k) => (withheld.includes(k) ? null : v))));
      for (const kept of ['Age', 'Image', 'Team logo']) {
        const i = source.columns.indexOf(kept);
        expect(players.rows.every(r => r[i] !== null), kept).toBe(true);
      }
    }
    // Free sans droit confirmé : mêmes champs retenus, dans son périmètre
    const free = await (await get(g, 'free', `/data/players/${LATEST}.json`)).json() as { columns: string[]; rows: unknown[][] };
    for (const name of BIO) expect(free.rows.every(r => r[free.columns.indexOf(name)] === null), name).toBe(true);
    expect(await status(get(g, 'pro', `/data/shots/${SEASONS[0]}/POR.json`))).toBe(200);
    expect(((await (await get(g, 'pro', '/data/index.json')).json()) as { hasMarketValues: boolean; seasons: unknown[] })).toMatchObject({ hasMarketValues: false });
    expect(await status(ai(g, 'pro', '/api/scout-report'))).toBe(200);
  });

  it('session : fonctions à faux et signalées indisponibles, pour Pro comme pour Free', async () => {
    const g = await startGate({ dataRights: [] });
    for (const who of ['pro', 'free'] as Who[]) {
      const session = await (await get(g, who, '/api/auth/session')).json() as { entitlements: { features: Record<string, boolean>; pending: string[] } };
      expect(session.entitlements.pending).toEqual(['recruitment.use', 'market.values', 'players.bio']);
      expect(session.entitlements.features['recruitment.use']).toBe(false);
      expect(session.entitlements.features['market.values']).toBe(false);
    }
  });

  it('offre Free : le refus d\'une fonction retenue ne promet pas l\'offre Pro ; une fonction simplement hors offre garde son motif', async () => {
    const g = await startGate({ dataRights: [] });
    expect(await (await get(g, 'free', '/data/market.json')).json()).toMatchObject({ code: 'not_available', upgrade: null });
    expect(await (await ai(g, 'free', '/api/scout-report')).json()).toMatchObject({ code: 'plan_required', upgrade: 'Pro' });
  });

  it('propriétaire : fichiers du pipeline tels quels, valeurs de marché comprises', async () => {
    const g = await startGate({ dataRights: [] });
    for (const p of ['/data/market.json', '/data/models/transfer.json', `/data/players/${LATEST}.json`, '/data/index.json']) {
      expect(await (await get(g, 'owner', p)).text(), p).toBe(readFileSync(path.join(dataDir, ...p.slice('/data/'.length).split('/')), 'utf8'));
    }
    const session = await (await get(g, 'owner', '/api/auth/session')).json() as { entitlements: { features: Record<string, boolean>; pending: string[] } };
    expect(session.entitlements.pending).toEqual([]);
    expect(session.entitlements.features['market.values']).toBe(true);
  });

  it('droit confirmé : l\'offre Pro retrouve les fichiers tels quels', async () => {
    const g = await startGate({ dataRights: DATA_RIGHTS });
    for (const p of ['/data/market.json', '/data/models/transfer.json', `/data/players/${LATEST}.json`]) expect(await (await get(g, 'pro', p)).text(), p).toBe(readFileSync(path.join(dataDir, ...p.slice('/data/'.length).split('/')), 'utf8'));
  });
});

describe('attribution absente, inconnue, expirée, en cours', () => {
  it.each<[Who, string, number]>([
    ['sansOffre', 'free', 403], ['offreInconnue', 'free', 403], ['expiree', 'free', 403], ['faussePropriete', 'free', 403], ['enCours', 'pro', 200],
  ])('%s → offre %s', async (who, plan, pastSeason) => {
    const g = await startGate();
    const session = await (await get(g, who, '/api/auth/session')).json() as { role: string; entitlements: { plan: string; features: Record<string, boolean> } };
    expect(session.entitlements.plan).toBe(plan);
    expect(session.role).toBe('member');
    expect(JSON.stringify(session.entitlements.features)).not.toContain('owner.');
    expect(await status(get(g, who, `/data/players/${SEASONS[0]}.json`))).toBe(pastSeason);
    expect(await status(get(g, who, '/data/forecast.json'))).toBe(403);
  });

  it('une attribution qui expire pendant la session : Free à la requête suivante', async () => {
    const g = await startGate();
    expect(await status(get(g, 'enCours', '/data/market.json'))).toBe(200);
    g.clock.now = T0 + 86_400_000 + 1;
    expect(await status(get(g, 'enCours', '/data/market.json'))).toBe(403);
    expect(await status(ai(g, 'enCours'))).toBe(403);
  });
});

describe('propriétaire', () => {
  it('tout, sans offre, sans quota, sans dépendre de la base des offres', async () => {
    const g = await startGate({ globalAiDailyCap: 0 });
    g.store.fail = true;
    for (const p of [...CUSTOMER_DATA, ...OWNER_PATHS, ...SEASONS.map(s => `/data/players/${s}.json`), '/data/nouveau/jeu.json']) expect(await status(get(g, 'owner', p)), p).toBe(200);
    expect(await (await get(g, 'owner', `/data/players/${LATEST}.json`)).text()).toBe(readFileSync(path.join(dataDir, 'players', `${LATEST}.json`), 'utf8'));
    for (let i = 0; i < 30; i++) expect(await status(ai(g, 'owner', AI_PATHS[i % AI_PATHS.length]))).toBe(200);
    expect(await status(ai(g, 'owner', '/api/ai/betting-plan'))).toBe(200);
    const session = await (await get(g, 'owner', '/api/auth/session')).json() as { role: string; entitlements: { plan: string; features: Record<string, boolean>; quotas: unknown[]; upgrade: { eligible: boolean } } };
    expect(session.role).toBe('owner');
    expect(session.entitlements).toMatchObject({ plan: 'owner', quotas: [], upgrade: { eligible: false } });
    expect(Object.values(session.entitlements.features).every(Boolean)).toBe(true);
  });

  it('usage du propriétaire compté pour le suivi du coût, hors du total des clients', async () => {
    const g = await startGate();
    for (let i = 0; i < 3; i++) await ai(g, 'owner');
    expect(g.store.counters.get(`${ids.owner}|ai.requests|D:2026-12-03`)).toBe(3);
    expect(g.store.totals.size).toBe(0);
  });
});

describe('quota IA (offre Pro : 20 par jour, 200 par mois)', () => {
  it('20 appels puis 429 avec l\'heure de remise à zéro ; le lendemain le compteur repart', async () => {
    const g = await startGate();
    for (let i = 0; i < 20; i++) expect(await status(ai(g, 'pro', AI_PATHS[i % AI_PATHS.length]))).toBe(200);
    const refused = await ai(g, 'pro');
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: 'quota_exhausted', resetsAt: '2026-12-03T23:00:00.000Z' });
    expect(Number(refused.headers.get('retry-after'))).toBe(11 * 3600);
    expect(g.provider.calls).toBe(20);
    g.clock.now = Date.UTC(2026, 11, 3, 23, 0, 1);
    expect(await status(ai(g, 'pro'))).toBe(200);
  });

  it('limite mensuelle : 200 appels sur dix jours, puis refus jusqu\'au mois suivant', async () => {
    const g = await startGate({ globalAiDailyCap: 1000 });
    for (let day = 0; day < 10; day++) {
      g.clock.now = Date.UTC(2026, 11, 3 + day, 12);
      for (let i = 0; i < 20; i++) expect(await status(ai(g, 'pro'))).toBe(200);
    }
    g.clock.now = Date.UTC(2026, 11, 14, 12);
    const refused = await ai(g, 'pro');
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ code: 'quota_exhausted', resetsAt: '2026-12-31T23:00:00.000Z' });
    // Le refus mensuel ne consomme pas le compteur du jour
    expect(g.store.counters.get(`${ids.pro}|ai.requests|D:2026-12-14`) ?? 0).toBe(0);
    g.clock.now = Date.UTC(2027, 0, 1, 12);
    expect(await status(ai(g, 'pro'))).toBe(200);
  });

  it('requêtes simultanées (plusieurs onglets) : jamais plus de 20 appels au fournisseur', async () => {
    const g = await startGate();
    g.provider.mode = 'slow';
    const results = await Promise.all(Array.from({ length: 45 }, (_, i) => status(ai(g, 'pro', AI_PATHS[i % AI_PATHS.length]))));
    expect(results.filter(s => s === 200)).toHaveLength(20);
    expect(results.filter(s => s === 429)).toHaveLength(25);
    expect(g.provider.calls).toBe(20);
  });

  it('échec du fournisseur, requête refusée ou panne du serveur : l\'appel n\'est pas compté et peut être refait', async () => {
    const g = await startGate();
    for (const mode of ['fail', 'bad_request', 'throw'] as const) {
      g.provider.mode = mode;
      for (let i = 0; i < 25; i++) expect(await status(ai(g, 'pro'))).toBe(mode === 'fail' ? 502 : mode === 'bad_request' ? 400 : 500);
    }
    expect(g.store.counters.get(`${ids.pro}|ai.requests|D:2026-12-03`)).toBe(0);
    expect(g.store.totals.get('ai.requests|D:2026-12-03')).toBe(0);
    g.provider.mode = 'ok';
    for (let i = 0; i < 20; i++) expect(await status(ai(g, 'pro'))).toBe(200);
    expect(await status(ai(g, 'pro'))).toBe(429);
  });

  it('seul un POST d\'origine attendue est compté', async () => {
    const g = await startGate();
    expect(await status(get(g, 'pro', '/api/scout-report'))).toBe(405);
    expect(await status(ai(g, 'pro', '/api/scout-report', {}, { Origin: 'https://exemple.invalid' }))).toBe(403);
    expect(g.store.counters.size).toBe(0);
    expect(g.provider.calls).toBe(0);
  });

  it('comptes séparés : le quota de l\'un ne touche pas l\'autre ; résumé de session à jour', async () => {
    const g = await startGate();
    for (let i = 0; i < 20; i++) await ai(g, 'pro');
    expect(await status(ai(g, 'pro'))).toBe(429);
    expect(await status(ai(g, 'pro2'))).toBe(200);
    const quotas = async (who: Who) => ((await (await get(g, who, '/api/auth/session')).json()) as { entitlements: { quotas: { period: string; limit: number; used: number; remaining: number; resetsAt: string }[] } }).entitlements.quotas;
    expect(await quotas('pro')).toEqual([
      { id: 'ai.requests', label: 'Analyses IA', period: 'day', limit: 20, used: 20, remaining: 0, resetsAt: '2026-12-03T23:00:00.000Z' },
      { id: 'ai.requests', label: 'Analyses IA', period: 'month', limit: 200, used: 20, remaining: 180, resetsAt: '2026-12-31T23:00:00.000Z' },
    ]);
    expect((await quotas('pro2')).map(q => q.used)).toEqual([1, 1]);
    expect((await quotas('free')).map(q => [q.limit, q.remaining])).toEqual([[0, 0], [0, 0]]);
  });

  it('plafond global : au-delà, tous les clients sont refusés, le propriétaire non', async () => {
    const g = await startGate({ globalAiDailyCap: 3 });
    expect(await status(ai(g, 'pro'))).toBe(200);
    expect(await status(ai(g, 'pro2'))).toBe(200);
    expect(await status(ai(g, 'enCours'))).toBe(200);
    for (const who of ['pro', 'pro2', 'enCours'] as Who[]) {
      const res = await ai(g, who);
      expect(res.status).toBe(429);
      expect(await res.json()).toMatchObject({ code: 'global_limit' });
    }
    // Un refus global ne consomme pas le quota du compte
    expect(g.store.counters.get(`${ids.pro}|ai.requests|D:2026-12-03`)).toBe(1);
    expect(await status(ai(g, 'owner'))).toBe(200);
    expect(g.provider.calls).toBe(4);
    g.clock.now = Date.UTC(2026, 11, 4, 12);
    expect(await status(ai(g, 'pro'))).toBe(200);
  });

  it('plafond global à zéro : IA coupée pour les clients, sans appel au fournisseur', async () => {
    const g = await startGate({ globalAiDailyCap: 0 });
    expect(await status(ai(g, 'pro'))).toBe(429);
    expect(g.provider.calls).toBe(0);
  });
});

describe('base des offres indisponible', () => {
  it('compte client : 503 sur les données et l\'IA, jamais d\'accès par défaut ; session sans résumé', async () => {
    const g = await startGate();
    g.store.fail = true;
    for (const who of ['pro', 'free', 'sansOffre'] as Who[]) {
      for (const p of [`/data/players/${LATEST}.json`, '/data/index.json', '/data/market.json']) {
        const res = await get(g, who, p);
        expect(res.status, `${who} ${p}`).toBe(503);
        expect(res.headers.get('retry-after')).toBe('10');
        expect(await res.text()).not.toContain('Joueur Fictif');
      }
      expect(await status(ai(g, who))).toBe(503);
    }
    expect(g.provider.calls).toBe(0);
    expect(await (await get(g, 'pro', '/api/auth/session')).json()).toMatchObject({ authenticated: true, entitlementsEnforced: true, entitlements: null });
    // Fichiers du propriétaire : toujours refusés avant toute lecture des offres
    expect(await status(get(g, 'pro', '/data/forecast.json'))).toBe(403);
  });

  it('panne au moment de réserver l\'appel : 503, fournisseur non joint', async () => {
    const g = await startGate();
    expect(await status(ai(g, 'pro'))).toBe(200);
    const reserve = g.store.reserve;
    g.store.reserve = async () => { throw new Error('base indisponible'); };
    expect(await status(ai(g, 'pro'))).toBe(503);
    g.store.reserve = reserve;
    expect(g.provider.calls).toBe(1);
  });
});

describe('aucune route ne modifie une offre', () => {
  it('toute tentative d\'écriture par HTTP échoue et laisse les attributions intactes', async () => {
    const g = await startGate();
    const before = JSON.stringify([...g.store.assignments.entries()]);
    for (const p of ['/api/account/plan', '/api/account/entitlements', '/api/entitlements', '/api/plan', '/api/auth/session', '/api/billing/subscribe', '/data/index.json']) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await fetch(`${g.base}${p}`, { method, headers: { 'Content-Type': 'application/json', Origin: g.base, 'x-test-user': 'free' }, body: JSON.stringify({ plan: 'pro', userId: ids.pro2, owner: true }) });
        expect(res.status, `${method} ${p}`).toBeGreaterThanOrEqual(400);
      }
    }
    expect(JSON.stringify([...g.store.assignments.entries()])).toBe(before);
    expect(((await (await get(g, 'free', '/api/auth/session')).json()) as { entitlements: { plan: string } }).entitlements.plan).toBe('free');
  });
});
