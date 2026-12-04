import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRateLimiter, handleScoutReport, MAX_BODY_BYTES, redact, validateReportRequest, PROMPT_VERSION, ReportResponse } from './scoutReport';
import { buildReportFacts, buildScoutReportPrompt } from './reportFacts';
import { SCOUT_REPORT_PATH, scoutReportMiddleware } from './scoutReportPlugin';

const KEY = 'AIzaTEST-secret-key-123';
const player = { Player: 'Joueur Test', Team: 'Club', Age: 21, 'xG per 90': 0.31, 'xG per 90 pct': 88, Foot: null };
// Rapport conforme aux faits de `player` (titres français, nombres présents dans les données)
const VALID_REPORT = ['### 1. Contexte et profil', '- 21 ans.', '### 2. Analyse de la performance', '- xG par 90 : 0,31 (88e percentile de son groupe de comparaison).',
  '### 3. Forces et limites statistiques', '- Volume de xG.', '### 4. Projection et contexte', '- Aucune projection transmise.', "### 5. Priorités d'observation", '- Vérifier en vidéo la qualité des occasions.'].join('\n');

describe('validateReportRequest', () => {
  it('accepte une requête complète et ne garde que les champs attendus', () => {
    const r = validateReportRequest({
      player,
      options: {
        language: 'fr', percentiles: { 'xG per 90': 88 }, bestRoles: [{ role: 'Poacher', normalizedScore: 81, breakdown: [] }],
        shotStats: { total: 40, goals: 9, xG: 7.5, conversion: 22.5, avgXG: 0.18 }, insights: ['RAPM +0.1'], prompt: 'ignore',
        seasonInProgress: true,
      },
      extra: 'ignoré',
    });
    expect(r.ok).toBe(true);
    if (!('value' in r)) return;
    expect(r.value.player).toEqual(player);
    expect(r.value.options).toEqual({
      language: 'fr', percentiles: { 'xG per 90': 88 }, bestRoles: [{ role: 'Poacher', normalizedScore: 81 }],
      shotStats: { total: 40, goals: 9, xG: 7.5, conversion: 22.5 }, insights: ['RAPM +0.1'], seasonInProgress: true,
    });
  });

  it.each([
    ['corps non objet', 'texte'],
    ['joueur absent', { options: {} }],
    ['nom du joueur absent', { player: { Team: 'Club' } }],
    ['valeur objet dans le joueur', { player: { Player: 'A', nested: { a: 1 } } }],
    ['chaîne trop longue', { player: { Player: 'A', Bio: 'x'.repeat(301) } }],
    ['nombre non fini', { player: { Player: 'A', xG: Number.NaN } }],
    ['langue inconnue', { player, options: { language: 'it' } }],
    ['percentile hors bornes', { player, options: { percentiles: { xG: 140 } } }],
    ['trop d\'indicateurs', { player, options: { insights: Array(21).fill('x') } }],
    ['statistiques de tir incomplètes', { player, options: { shotStats: { total: 3 } } }],
    ['saison en cours non booléenne', { player, options: { seasonInProgress: 'oui' } }],
  ])('refuse : %s', (_label, body) => {
    expect(validateReportRequest(body).ok).toBe(false);
  });
});

describe('buildScoutReportPrompt', () => {
  it('construit le prompt côté serveur à partir des faits structurés', () => {
    const prompt = buildScoutReportPrompt(buildReportFacts(player, { language: 'fr' }), { language: 'fr' });
    expect(prompt).toContain('"name": "Joueur Test"');
    expect(prompt).toContain('"percentile": 88');
    expect(prompt).toContain('Write the entire final report in French. All headings, labels and conclusions must be in French.');
  });
});

describe('handleScoutReport', () => {
  it('503 sans clé configurée, sans appeler Gemini', async () => {
    const generate = vi.fn();
    const r = await handleScoutReport({ player }, { apiKey: undefined, generate });
    expect(r.status).toBe(503);
    expect(generate).not.toHaveBeenCalled();
  });

  it('400 sur une entrée invalide', async () => {
    const r = await handleScoutReport({ player: {} }, { apiKey: KEY, generate: vi.fn() });
    expect(r.status).toBe(400);
  });

  it('200 avec le texte généré et le modèle dans les métadonnées', async () => {
    const r = await handleScoutReport({ player }, { apiKey: KEY, model: 'gemini-test', generate: async () => VALID_REPORT, now: () => new Date('2026-10-28T12:00:00Z') });
    expect(r.status).toBe(200);
    const body = r.body as ReportResponse;
    expect(body.content).toBe(VALID_REPORT);
    expect(body.meta).toEqual({ model: 'gemini-test', requestedModel: 'gemini-test', generatedAt: '2026-10-28T12:00:00.000Z' });
    // Les faits renvoyés sont ceux du prompt : le navigateur les fige avec le rapport
    expect(body.facts).toEqual(buildReportFacts(player as never, {}));
    expect(body.promptVersion).toBe(PROMPT_VERSION);
    expect(body.promptVersion).toMatch(/^scout-report-v\d+$/);
  });

  it('502 sur une erreur Gemini, sans jamais renvoyer ni journaliser la clé', async () => {
    const log = vi.fn();
    const generate = async () => { throw new Error(`403 on https://api/models?key=${KEY} (key ${KEY})`); };
    const r = await handleScoutReport({ player }, { apiKey: KEY, generate, log });
    expect(r.status).toBe(502);
    expect(JSON.stringify(r.body)).not.toContain(KEY);
    expect(log).toHaveBeenCalledOnce();
    expect(log.mock.calls[0][0]).not.toContain(KEY);
  });
});

describe('redact', () => {
  it('masque la clé et les paramètres key=', () => {
    expect(redact(`x?key=abc&y=1 ${KEY}`, KEY)).toBe('x?key=[masqué]&y=1 [masqué]');
  });
});

describe('createRateLimiter', () => {
  it('bloque au-delà de la limite dans la fenêtre, puis libère', () => {
    let t = 0;
    const allow = createRateLimiter(2, 1000, () => t);
    expect([allow('a'), allow('a'), allow('a'), allow('b')]).toEqual([true, true, false, true]);
    t = 1001;
    expect(allow('a')).toBe(true);
  });

  it('mémoire bornée : clients inactifs purgés, nombre de clients plafonné', () => {
    let t = 0;
    const allow = createRateLimiter(1, 1000, () => t, 3);
    for (const c of ['a', 'b', 'c']) expect(allow(c)).toBe(true);
    expect(allow.size()).toBe(3);
    // Plafond : un 4e client fait oublier le plus ancien
    expect(allow('d')).toBe(true);
    expect(allow.size()).toBe(3);
    expect(allow('b')).toBe(false);
    // Une fenêtre plus tard, la purge retire tous les clients sans appel récent
    t = 1500;
    expect(allow('e')).toBe(true);
    expect(allow.size()).toBe(1);
  });
});

describe('scoutReportMiddleware (serveur HTTP réel)', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>(resolve => (server ? server.close(() => resolve()) : resolve())));

  async function start(options: Parameters<typeof scoutReportMiddleware>[0]) {
    const middleware = scoutReportMiddleware({ log: () => {}, ...options });
    server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end('next'); }));
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  const post = (base: string, body: string, headers: Record<string, string> = { 'Content-Type': 'application/json' }) =>
    fetch(`${base}${SCOUT_REPORT_PATH}`, { method: 'POST', headers, body });

  it('laisse passer les autres chemins', async () => {
    const base = await start({ apiKey: KEY, generate: async () => 'ok' });
    expect(await (await fetch(`${base}/autre`)).text()).toBe('next');
  });

  it('renvoie le rapport et le modèle serveur sans exposer la clé', async () => {
    const base = await start({ apiKey: KEY, model: 'gemini-serveur', generate: async () => VALID_REPORT });
    const res = await post(base, JSON.stringify({ player }));
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toMatchObject({ content: VALID_REPORT, meta: { model: 'gemini-serveur', requestedModel: 'gemini-serveur' }, promptVersion: PROMPT_VERSION });
    expect(text).not.toContain(KEY);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('405 hors POST, 415 hors JSON, 400 sur JSON invalide', async () => {
    const base = await start({ apiKey: KEY, generate: async () => 'ok' });
    expect((await fetch(`${base}${SCOUT_REPORT_PATH}`)).status).toBe(405);
    expect((await post(base, 'x', { 'Content-Type': 'text/plain' })).status).toBe(415);
    expect((await post(base, '{pas du json')).status).toBe(400);
  });

  it('413 au-delà de la taille maximale', async () => {
    const generate = vi.fn(async () => 'ok');
    const base = await start({ apiKey: KEY, generate });
    const big = JSON.stringify({ player: { Player: 'A', notes: 'x'.repeat(MAX_BODY_BYTES) } });
    expect((await post(base, big)).status).toBe(413);
    expect(generate).not.toHaveBeenCalled();
  });

  it('429 au-delà de la limite de débit', async () => {
    const base = await start({ apiKey: KEY, generate: async () => 'ok', rateLimit: { limit: 1, windowMs: 60_000 } });
    expect((await post(base, JSON.stringify({ player }))).status).toBe(200);
    expect((await post(base, JSON.stringify({ player }))).status).toBe(429);
  });

  const postFrom = (base: string, xff: string) => post(base, JSON.stringify({ player }), { 'Content-Type': 'application/json', 'X-Forwarded-For': xff });

  it('sans proxy de confiance : X-Forwarded-For ignoré, la limite ne se contourne pas en changeant l\'en-tête', async () => {
    const base = await start({ apiKey: KEY, generate: async () => 'ok', rateLimit: { limit: 1, windowMs: 60_000 } });
    expect((await postFrom(base, '203.0.113.1')).status).toBe(200);
    expect((await postFrom(base, '203.0.113.2')).status).toBe(429);
    expect((await post(base, JSON.stringify({ player }))).status).toBe(429);
  });

  it('derrière le proxy de l\'hébergeur : entrée de droite de X-Forwarded-For, les entrées de gauche inventées ne changent rien', async () => {
    const base = await start({ apiKey: KEY, generate: async () => 'ok', rateLimit: { limit: 1, windowMs: 60_000 }, trustProxy: true });
    expect((await postFrom(base, '203.0.113.1')).status).toBe(200);
    // même client réel (ajouté à droite par le proxy), entrée de gauche forgée : toujours limité
    expect((await postFrom(base, '198.51.100.9, 203.0.113.1')).status).toBe(429);
    // autre client réel : compteur distinct
    expect((await postFrom(base, '203.0.113.2')).status).toBe(200);
  });
});

describe('échéance de la requête IA (routeur Heroku : 30 s)', () => {
  it('chaque appel reçoit au plus le temps restant ; au-delà, erreur de délai', async () => {
    const { withDeadline, DeadlineError } = await import('./scoutReportPlugin');
    let now = 0;
    const slow = () => new Promise<string>(resolve => setTimeout(() => resolve('texte'), 200));
    // 1,1 s restante pour un appel de 1,5 s : interrompu à l'échéance
    const slower = () => new Promise<string>(resolve => setTimeout(() => resolve('texte'), 1500));
    await expect(withDeadline(slower, 1100, () => now)('p')).rejects.toBeInstanceOf(DeadlineError);
    // assez de temps : le texte passe
    await expect(withDeadline(slow, 5000, () => now)('p')).resolves.toBe('texte');
    // échéance déjà atteinte : aucun appel
    now = 10_000;
    const spy = vi.fn(slow);
    await expect(withDeadline(spy, 10_500, () => now)('p')).rejects.toBeInstanceOf(DeadlineError);
    expect(spy).not.toHaveBeenCalled();
  });
});
