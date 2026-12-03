import { storageNamespaceFor } from './account/service';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, request, Server } from 'node:http';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AddressInfo } from 'node:net';
import { AuthConfig, LoginLimiter, createSessionToken, hashPassword, loadAuthConfig } from './auth';
import { createPrivateServer, PrivateServerOptions, safeNext } from './privateServer';

// Tout est synthétique : build factice, données factices (« Attaquant Fixture »), identifiants de test
const PASSWORD = 'mot-de-passe-de-test-synthétique';
const DATA = JSON.stringify({ columns: ['Player'], rows: [['Attaquant Fixture']] });
let root: string;
let auth: AuthConfig;
let server: Server;
let base: string;
let apiCalls = 0;
let cdnCalls: string[] = [];
let limiter: LoginLimiter;

function start(overrides: Partial<PrivateServerOptions> = {}) {
  limiter = new LoginLimiter(5, 15 * 60 * 1000, 50);
  const handler = createPrivateServer({
    mode: 'production', auth, distDir: path.join(root, 'dist'), dataDir: path.join(root, 'data'),
    secureCookies: true, trustProxy: true, hsts: true, cdn: 'proxy', limiter, log: () => {},
    api: (req, res, next) => {
      if ((req.url ?? '').startsWith('/api/scout-report')) { apiCalls++; res.statusCode = 200; res.end('{"report":"ok"}'); return; }
      next();
    },
    fetchImpl: (async (url: string) => {
      cdnCalls.push(String(url));
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'content-type': 'image/webp' } });
    }) as typeof fetch,
    ...overrides,
  });
  return new Promise<void>(resolve => {
    server = createServer((req, res) => { void handler(req, res); });
    server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; resolve(); });
  });
}

beforeAll(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'sv-private-'));
  mkdirSync(path.join(root, 'dist/assets'), { recursive: true });
  mkdirSync(path.join(root, 'dist/.vite'), { recursive: true });
  mkdirSync(path.join(root, 'data/players'), { recursive: true });
  writeFileSync(path.join(root, 'dist/index.html'), '<html>APPLICATION PRIVÉE</html>');
  writeFileSync(path.join(root, 'dist/login.html'), '<html>CONNEXION</html>');
  writeFileSync(path.join(root, 'dist/logo.svg'), '<svg/>');
  writeFileSync(path.join(root, 'dist/assets/main-1.js'), 'console.log("app")');
  writeFileSync(path.join(root, 'dist/assets/login-1.js'), 'console.log("login")');
  writeFileSync(path.join(root, 'dist/assets/shared-1.js'), 'console.log("react")');
  writeFileSync(path.join(root, 'dist/assets/style-1.css'), 'body{}');
  // Fichiers du thème et des polices (phase 5C.1) : déclarés par la page de connexion dans le manifeste
  writeFileSync(path.join(root, 'dist/assets/boot-1.js'), 'document.documentElement.dataset.theme="dark"');
  writeFileSync(path.join(root, 'dist/assets/PoliceFixture-1.woff2'), Buffer.from('wOF2-fixture'));
  writeFileSync(path.join(root, 'dist/assets/PoliceHorsManifeste-1.woff2'), Buffer.from('wOF2-fixture'));
  writeFileSync(path.join(root, 'dist/.vite/manifest.json'), JSON.stringify({
    'index.html': { file: 'assets/main-1.js', src: 'index.html', isEntry: true, imports: ['_shared'] },
    'login.html': { file: 'assets/login-1.js', src: 'login.html', isEntry: true, imports: ['_shared'], assets: ['assets/boot-1.js', 'assets/PoliceFixture-1.woff2'] },
    _shared: { file: 'assets/shared-1.js', css: ['assets/style-1.css'] },
  }));
  writeFileSync(path.join(root, 'data/players/2026-27.json'), DATA);
  writeFileSync(path.join(root, 'secret.txt'), 'hors du dossier de données');
  auth = loadAuthConfig({
    SCOUTVISION_AUTH_USER: 'proprietaire',
    SCOUTVISION_AUTH_PASSWORD_HASH: await hashPassword(PASSWORD, { N: 2 ** 14, r: 8, p: 1 }),
    SCOUTVISION_SESSION_SECRET: Buffer.alloc(32, 3).toString('base64url'),
  })!;
  await start();
});

afterAll(() => { server?.close(); rmSync(root, { recursive: true, force: true }); });

const origin = () => ({ Origin: base, 'Content-Type': 'application/json' });
const get = (p: string, headers: Record<string, string> = {}) => fetch(`${base}${p}`, { headers, redirect: 'manual' });
const login = (username: string, password: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/auth/login`, { method: 'POST', headers: { ...origin(), ...headers }, body: JSON.stringify({ username, password }) });
async function cookie(): Promise<string> {
  const res = await login('proprietaire', PASSWORD);
  expect(res.status).toBe(200);
  return res.headers.get('set-cookie')!.split(';')[0];
}

describe('connexion', () => {
  it('login valide : 200, cookie de session, aucune donnée secrète dans la réponse', async () => {
    const res = await login('proprietaire', PASSWORD);
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(JSON.parse(body)).toEqual({ authenticated: true, user: 'proprietaire', role: 'owner' });
    expect(body).not.toMatch(/scrypt|hash|secret/i);
    const set = res.headers.get('set-cookie')!;
    expect(set).toMatch(/^__Host-sv_session=[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+;/);
    ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=604800'].forEach(f => expect(set).toContain(f));
  });

  it('identifiant ou mot de passe invalide : même 401 « Identifiants incorrects. »', async () => {
    const a = await login('admin', PASSWORD, { 'X-Forwarded-For': '203.0.113.1' });
    const b = await login('proprietaire', 'mauvais', { 'X-Forwarded-For': '203.0.113.1' });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(await a.json()).toEqual(await b.json());
    expect(a.headers.get('set-cookie')).toBeNull();
  });

  it('origine étrangère, absente ou cross-site : 403', async () => {
    expect((await login('proprietaire', PASSWORD, { Origin: 'https://evil.example' })).status).toBe(403);
    const noOrigin = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    expect(noOrigin.status).toBe(403);
    expect((await login('proprietaire', PASSWORD, { 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403);
  });

  it('rate limit : 5 échecs par adresse puis 429 avec Retry-After, autre adresse non bloquée', async () => {
    const ip = { 'X-Forwarded-For': '198.51.100.7' };
    for (let i = 0; i < 5; i++) expect((await login('proprietaire', `faux-${i}`, ip)).status).toBe(401);
    const blocked = await login('proprietaire', PASSWORD, ip);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await login('proprietaire', PASSWORD, { 'X-Forwarded-For': '198.51.100.8' })).status).toBe(200);
    // Entrées de gauche inventées par le client : même adresse (celle ajoutée par le proxy), toujours bloquée
    expect((await login('proprietaire', PASSWORD, { 'X-Forwarded-For': '203.0.113.99, 198.51.100.7' })).status).toBe(429);
  });

  it('rafale simultanée : au plus 5 vérifications pour une adresse, le reste en 429', async () => {
    const ip = { 'X-Forwarded-For': '198.51.100.20' };
    const statuses = await Promise.all(Array.from({ length: 20 }, (_, i) => login('proprietaire', `faux-${i}`, ip).then(r => r.status)));
    expect(statuses.filter(s => s === 401).length).toBeLessThanOrEqual(5);
    expect(statuses.filter(s => s === 429).length).toBeGreaterThanOrEqual(15);
  });

  it('requête mal formée : 400 / 415 / 405', async () => {
    expect((await fetch(`${base}/api/auth/login`, { method: 'POST', headers: origin(), body: 'pas du json' })).status).toBe(400);
    expect((await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'text/plain' }, body: '{}' })).status).toBe(415);
    expect((await get('/api/auth/login')).status).toBe(405);
  });
});

describe('session', () => {
  it('session valide, absente, expirée', async () => {
    const c = await cookie();
    // Propriétaire historique : espace de stockage local d'origine ('') conservé
    expect(await (await get('/api/auth/session', { Cookie: c })).json()).toEqual({ authenticated: true, user: 'proprietaire', role: 'owner', provider: 'legacy', appAccess: true, storageNamespace: '' });
    expect(await (await get('/api/auth/session')).json()).toEqual({ authenticated: false });
    const expired = createSessionToken(auth, Date.now() - 8 * 24 * 3600 * 1000).token;
    expect(await (await get('/api/auth/session', { Cookie: `__Host-sv_session=${expired}` })).json()).toEqual({ authenticated: false });
    expect((await get('/data/players/2026-27.json', { Cookie: `__Host-sv_session=${expired}` })).status).toBe(401);
  });

  it('logout : cookie effacé et jeton révoqué immédiatement', async () => {
    const c = await cookie();
    const res = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Origin: base, Cookie: c } });
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(await (await get('/api/auth/session', { Cookie: c })).json()).toEqual({ authenticated: false });
    expect((await get('/data/players/2026-27.json', { Cookie: c })).status).toBe(401);
  });
});

describe('garde d\'accès', () => {
  it('route privée sans cookie : redirection vers /login (navigation) ou 401 (fichiers)', async () => {
    const home = await get('/', { Accept: 'text/html' });
    expect(home.status).toBe(302);
    expect(home.headers.get('location')).toBe('/login');
    const deep = await get('/joueurs?saison=2026-27', { Accept: 'text/html' });
    expect(deep.headers.get('location')).toBe(`/login?next=${encodeURIComponent('/joueurs?saison=2026-27')}`);
    const app = await get('/assets/main-1.js');
    expect(app.status).toBe(401);
    expect(await app.text()).not.toContain('console.log("app")');
    expect((await get('/index.html')).status).toBe(302);
  });

  it('page de connexion et ses fichiers publics, rien d\'autre', async () => {
    expect(await (await get('/login')).text()).toContain('CONNEXION');
    for (const p of ['/assets/login-1.js', '/assets/shared-1.js', '/assets/style-1.css', '/logo.svg', '/healthz']) expect((await get(p)).status).toBe(200);
    expect((await get('/.vite/manifest.json')).status).toBe(401);
  });

  it('thème et polices avant la connexion : seuls les fichiers déclarés par la page de connexion, servis par l\'application', async () => {
    const boot = await get('/assets/boot-1.js');
    expect(boot.status).toBe(200);
    expect(boot.headers.get('content-type')).toContain('javascript');
    const font = await get('/assets/PoliceFixture-1.woff2');
    expect(font.status).toBe(200);
    expect(font.headers.get('content-type')).toBe('font/woff2');
    // Une police absente du manifeste de la page de connexion reste privée, comme tout autre fichier du build
    expect((await get('/assets/PoliceHorsManifeste-1.woff2')).status).toBe(401);
    expect((await get('/assets/PoliceHorsManifeste-1.woff2', { Cookie: await cookie() })).status).toBe(200);
  });

  it('données JSON sans cookie : 401 sans le contenu ; avec cookie : 200', async () => {
    const anon = await get('/data/players/2026-27.json');
    expect(anon.status).toBe(401);
    expect(await anon.text()).not.toContain('Attaquant Fixture');
    const c = await cookie();
    const ok = await get('/data/players/2026-27.json', { Cookie: c });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('cache-control')).toBe('private, no-cache');
    expect(await ok.text()).toBe(DATA);
    // l'application elle-même, avec cookie
    expect(await (await get('/', { Cookie: c, Accept: 'text/html' })).text()).toContain('APPLICATION PRIVÉE');
  });

  it('chemins détournés : jamais hors du dossier de données ni du build', async () => {
    const c = await cookie();
    for (const p of ['/data/../secret.txt', '/data/%2e%2e/secret.txt', '/data/players/..%2f..%2fsecret.txt', '/data/.release.json', '/%2e%2e/secret.txt', '/data/players/2026-27.json%00']) {
      const res = await get(p, { Cookie: c });
      expect([400, 401, 404]).toContain(res.status);
      expect(await res.text()).not.toContain('hors du dossier');
    }
  });

  it('rapport Gemini sans cookie : 401, l\'endpoint n\'est jamais atteint', async () => {
    apiCalls = 0;
    const res = await fetch(`${base}/api/scout-report`, { method: 'POST', headers: origin(), body: '{}' });
    expect(res.status).toBe(401);
    expect(apiCalls).toBe(0);
    const c = await cookie();
    const cross = await fetch(`${base}/api/scout-report`, { method: 'POST', headers: { ...origin(), Origin: 'https://evil.example', Cookie: c }, body: '{}' });
    expect(cross.status).toBe(403);
    expect(apiCalls).toBe(0);
    const ok = await fetch(`${base}/api/scout-report`, { method: 'POST', headers: { ...origin(), Cookie: c }, body: '{}' });
    expect(ok.status).toBe(200);
    expect(apiCalls).toBe(1);
    expect((await fetch(`${base}/api/futur-endpoint`, { method: 'POST', headers: { ...origin(), Cookie: c }, body: '{}' })).status).toBe(404);
  });

  it('proxy /cdn : session exigée, photos et logos seulement', async () => {
    cdnCalls = [];
    expect((await get('/cdn/images/players/abc123.webp')).status).toBe(401);
    expect(cdnCalls).toHaveLength(0);
    const c = await cookie();
    const ok = await get('/cdn/images/players/abc123.webp', { Cookie: c });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/webp');
    expect(cdnCalls).toEqual(['https://cdn.pitchapi.dev/images/players/abc123.webp']);
    for (const p of ['/cdn/images/other/x.webp', '/cdn/images/players/x.json', '/cdn/https://evil.example/x.webp', '/cdn/images/players/a%2F..%2Fb.webp']) {
      expect([400, 404]).toContain((await get(p, { Cookie: c })).status);
    }
    expect(cdnCalls).toHaveLength(1);
  });

  it('en-têtes de sécurité sur toutes les réponses', async () => {
    const res = await get('/login', { 'X-Forwarded-Proto': 'https' });
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
    // Polices auto-hébergées : plus aucune origine tierce pour les styles ni les polices
    const csp = Object.fromEntries(res.headers.get('content-security-policy')!.split('; ').map(d => [d.split(' ')[0], d.split(' ').slice(1)]));
    expect(csp['font-src']).toEqual(["'self'"]);
    expect(csp['style-src']).toEqual(["'self'", "'unsafe-inline'"]);
    expect(csp['script-src']).toEqual(["'self'"]);
    expect(res.headers.get('content-security-policy')).not.toMatch(/googleapis|gstatic/);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('referrer-policy')).toBe('same-origin');
    expect(res.headers.get('permissions-policy')).toContain('camera=()');
    expect(res.headers.get('strict-transport-security')).toContain('max-age=31536000');
    expect(res.headers.get('cache-control')).toBe('no-store');
    // HSTS seulement en HTTPS
    expect((await get('/login', { 'X-Forwarded-Proto': 'http' })).headers.get('strict-transport-security')).toBeNull();
  });

  it('connecté : /login renvoie vers la destination interne demandée, jamais vers un autre site', async () => {
    const c = await cookie();
    expect((await get('/login?next=%2Fequipes', { Cookie: c })).headers.get('location')).toBe('/equipes');
    expect((await get('/login?next=%2F%2Fevil.example', { Cookie: c })).headers.get('location')).toBe('/');
    expect(safeNext('https://evil.example')).toBe('/');
    expect(safeNext('/\\evil.example')).toBe('/');
    expect(safeNext('/data/players/2026-27.json')).toBe('/');
    expect(safeNext('/?saison=2026-27')).toBe('/?saison=2026-27');
    // Tabulation, retour à la ligne, espace : le navigateur les retirerait et ferait « //site »
    for (const v of ['/.//evil.example', '/a/..//evil.example/x', '/%2e//evil.example', '/%2E%2E//evil.example', '/x/%2e%2e/%2e%2e//evil.example']) expect(safeNext(v), v).toBe('/');
    expect((await get('/login?next=%2F.%2F%2Fevil.example', { Cookie: c })).headers.get('location')).toBe('/');
    for (const v of ['/\t/evil.example/x', '/\n/evil.example', '/ /evil.example', '/\x0b/evil.example', '/%09/evil.example'.replace('%09', '\t')]) expect(safeNext(v)).toBe('/');
    expect((await get('/login?next=%2F%09%2Fevil.example%2Fx', { Cookie: c })).headers.get('location')).toBe('/');
  });
});

describe('mode développement', () => {
  it('sans session : liste blanche (client Vite, sources de la page de connexion), tout le reste refusé', async () => {
    server.close();
    await start({ mode: 'dev' });
    // Le harnais répond 404 quand la requête passe à Vite (next) : 404 = transmis, 302 / 401 = refusé
    for (const p of ['/@vite/client', '/@react-refresh', '/login.tsx', '/components/auth/LoginPage.tsx', '/styles/index.css', '/node_modules/.vite/deps/react.js']) {
      expect((await get(p, { Accept: '*/*' })).status, p).toBe(404);
    }
    for (const p of ['/@id/@/public/data/index.json?import', `/@id/${root}/data/players/2026-27.json?import`, '/@id/@/dist/.vite/manifest.json?import',
      '/.screens/02-fiche-joueur.png', '/ScoutVision_rapports_2026.json', '/package.json', '/.env.local', '/public/data.old/x.json',
      '/.scoutvision-sync/run-1/data/index.json', '/node_modules/.vite/../../public/data/index.json', '/components/../public/data/index.json']) {
      expect([302, 400, 401], p).toContain((await get(p, { Accept: '*/*' })).status);
    }
    // Navigation vers une source autorisée : page de connexion, jamais le fichier
    expect((await get('/login.tsx', { Accept: 'text/html' })).status).toBe(302);
    server.close();
    await start();
  });
});

describe('derrière le proxy Heroku', () => {
  it('HTTP redirigé vers HTTPS (GET), refusé pour les mutations ; HTTPS servi normalement', async () => {
    server.close();
    await start({ httpsRedirect: true });
    // fetch ne laisse pas fixer Host : requête http brute, comme la reçoit le dyno derrière le routeur
    const { request } = await import('node:http');
    const r = await new Promise<{ status: number; location?: string }>((resolve, reject) => {
      const u = new URL(base);
      const x = request({ host: u.hostname, port: u.port, path: '/data/players/2026-27.json?x=1', headers: { Host: 'scoutvision-test.herokuapp.com', 'X-Forwarded-Proto': 'http' } },
        res => { res.resume(); resolve({ status: res.statusCode!, location: res.headers.location }); });
      x.on('error', reject); x.end();
    });
    expect(r.status).toBe(301);
    expect(r.location).toBe('https://scoutvision-test.herokuapp.com/data/players/2026-27.json?x=1');
    const post = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { ...origin(), 'X-Forwarded-Proto': 'http' }, body: '{}' });
    expect(post.status).toBe(403);
    expect((await get('/login', { 'X-Forwarded-Proto': 'https' })).status).toBe(200);
    // Origine attendue construite avec le schéma du proxy : https://<hôte>
    const ok = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https', Origin: `https://${new URL(base).host}`, 'X-Forwarded-For': '203.0.113.50' }, body: JSON.stringify({ username: 'proprietaire', password: PASSWORD }) });
    expect(ok.status).toBe(200);
    server.close();
    await start();
  });

  it('données pas encore installées (premier démarrage) : 503 après connexion, 401 sans session', async () => {
    server.close();
    await start({ dataReady: () => false });
    expect((await get('/data/players/2026-27.json')).status).toBe(401);
    const c = await cookie();
    const res = await get('/data/players/2026-27.json', { Cookie: c });
    expect(res.status).toBe(503);
    expect(res.headers.get('retry-after')).toBe('10');
    expect((await get('/healthz')).status).toBe(200);
    expect(await (await get('/healthz')).text()).toBe('ok');
    server.close();
    await start();
  });

  it('adresse du client : entrée de droite de X-Forwarded-For (celle ajoutée par le routeur)', async () => {
    const { clientIp } = await import('./privateServer');
    const req = (xff: string) => ({ headers: { 'x-forwarded-for': xff }, socket: { remoteAddress: '10.0.0.1' } }) as never;
    expect(clientIp(req('198.51.100.1, 203.0.113.7'), true)).toBe('203.0.113.7');
    expect(clientIp(req('203.0.113.7'), true)).toBe('203.0.113.7');
    expect(clientIp(req('198.51.100.1, 203.0.113.7'), false)).toBe('10.0.0.1');
    // proxy de confiance mais en-tête vide ou absent : adresse de la socket
    expect(clientIp(req(' , '), true)).toBe('10.0.0.1');
    expect(clientIp({ headers: {}, socket: { remoteAddress: '10.0.0.1' } } as never, true)).toBe('10.0.0.1');
  });
});

describe('rebond DNS (dev / preview)', () => {
  it('hôte non local refusé avant tout routage ; production non concernée', async () => {
    const { isLoopbackHost } = await import('./privateServer');
    expect(['localhost:3000', '127.0.0.1:4173', 'app.localhost', '[::1]:3000'].every(isLoopbackHost)).toBe(true);
    expect(['attacker.example:3000', '127.0.0.1.attacker.example', '192.168.1.10:3000', undefined].some(h => isLoopbackHost(h as string))).toBe(false);
    server.close();
    await start({ auth: null, mode: 'preview' });                // mode ouvert : le cas le plus exposé
    const res = await new Promise<number>((resolve, reject) => {
      const url = new URL(`${base}/data/players/2026-27.json`);
      import('node:http').then(({ request }) => {
        const r = request({ host: url.hostname, port: url.port, path: url.pathname, headers: { Host: `attacker.example:${url.port}` } }, x => { x.resume(); resolve(x.statusCode!); });
        r.on('error', reject); r.end();
      });
    });
    expect(res).toBe(403);
    expect((await get('/data/players/2026-27.json')).status).toBe(200);   // hôte local : servi (mode ouvert)
    server.close();
    await start();
  });
});

describe('appareil connu', () => {
  it('cookie d\'appareil posé à la connexion, conservé à la déconnexion, sans accès par lui-même', async () => {
    const res = await login('proprietaire', PASSWORD);
    const cookies = res.headers.getSetCookie();
    const device = cookies.find(c => c.startsWith('__Host-sv_device='))!;
    expect(device).toBeDefined();
    ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/'].forEach(f => expect(device).toContain(f));
    const deviceOnly = device.split(';')[0];
    expect((await get('/data/players/2026-27.json', { Cookie: deviceOnly })).status).toBe(401);
    expect(await (await get('/api/auth/session', { Cookie: deviceOnly })).json()).toEqual({ authenticated: false });
    const out = await fetch(`${base}/api/auth/logout`, { method: 'POST', headers: { Origin: base, Cookie: `${cookies[0].split(';')[0]}; ${deviceOnly}` } });
    expect(out.headers.getSetCookie().some(c => c.startsWith('__Host-sv_device='))).toBe(false);
  });
});

describe('mode local ouvert', () => {
  it('sans authentification configurée, la session est signalée ouverte (dev / preview uniquement)', async () => {
    server.close();
    await start({ auth: null, mode: 'preview' });
    expect(await (await get('/api/auth/session')).json()).toEqual({ authenticated: true, user: null, open: true, storageNamespace: '' });
    server.close();
    await start();
  });
});

// ============================================
// COMPTE PRO : toute l'application sauf Pronostics
// ============================================

describe('compte pro', () => {
  const PRO = 'compte-pro-test';
  const PRO_PASSWORD = 'mot-de-passe-pro-synthétique';
  const FORECAST = JSON.stringify({ matches: [{ home: 'Club A', away: 'Club B' }], columns: ['x'], rows: [] });
  let proRoot: string;
  let proServer: Server;
  let proBase: string;
  let aiCalls: Record<string, number>;
  let now: number;

  beforeAll(async () => {
    proRoot = mkdtempSync(path.join(tmpdir(), 'sv-pro-'));
    for (const d of ['dist', 'data/forecast/replays/ENG', 'data/forecast/suggestions', 'data/lab', 'data/players']) mkdirSync(path.join(proRoot, d), { recursive: true });
    writeFileSync(path.join(proRoot, 'dist/index.html'), '<html>APPLICATION PRIVÉE</html>');
    writeFileSync(path.join(proRoot, 'dist/login.html'), '<html>CONNEXION</html>');
    for (const f of ['forecast.json', 'forecast/market_benchmark.json', 'forecast/replays/index.json', 'forecast/replays/summary.json', 'forecast/replays/ENG/2026-27.json', 'forecast/suggestions/index.json']) {
      writeFileSync(path.join(proRoot, 'data', f), FORECAST);
    }
    writeFileSync(path.join(proRoot, 'data/lab/experiments.json'), DATA);
    writeFileSync(path.join(proRoot, 'data/players/2026-27.json'), DATA);
    const proAuth = loadAuthConfig({
      SCOUTVISION_AUTH_USER: 'proprietaire', SCOUTVISION_AUTH_PASSWORD_HASH: await hashPassword(PASSWORD, { N: 2 ** 14, r: 8, p: 1 }),
      SCOUTVISION_PRO_USER: PRO, SCOUTVISION_PRO_PASSWORD_HASH: await hashPassword(PRO_PASSWORD, { N: 2 ** 14, r: 8, p: 1 }),
      SCOUTVISION_SESSION_SECRET: Buffer.alloc(32, 5).toString('base64url'),
    })!;
    aiCalls = {};
    now = Date.parse('2026-11-09T10:00:00Z');
    const handler = createPrivateServer({
      mode: 'production', auth: proAuth, distDir: path.join(proRoot, 'dist'), dataDir: path.join(proRoot, 'data'),
      secureCookies: false, trustProxy: false, hsts: false, cdn: 'proxy', limiter: new LoginLimiter(50, 15 * 60 * 1000, 500), log: () => {},
      now: () => now,
      api: (req, res, next) => {
        const p = (req.url ?? '').split('?')[0];
        if (p === '/api/scout-report' || p.startsWith('/api/ai/')) { aiCalls[p] = (aiCalls[p] ?? 0) + 1; res.statusCode = 200; res.end('{"ok":true,"contenu":"réponse IA"}'); return; }
        next();
      },
    });
    await new Promise<void>(resolve => {
      proServer = createServer((req, res) => { void handler(req, res); });
      proServer.listen(0, '127.0.0.1', () => { proBase = `http://127.0.0.1:${(proServer.address() as AddressInfo).port}`; resolve(); });
    });
  });
  afterAll(() => { proServer?.close(); rmSync(proRoot, { recursive: true, force: true }); });

  const signIn = async (user: string, password: string) => {
    const res = await fetch(`${proBase}/api/auth/login`, { method: 'POST', headers: { Origin: proBase, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: user, password }) });
    expect(res.status).toBe(200);
    return { body: await res.json(), cookie: res.headers.get('set-cookie')!.split(';')[0], header: res.headers.get('set-cookie')! };
  };
  /** Requête brute : le chemin part tel quel (fetch normaliserait « .. » et « // » avant l'envoi) */
  const raw = (rawPath: string, cookie?: string, method = 'GET', body?: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
    const url = new URL(proBase);
    const req = request({ host: url.hostname, port: url.port, path: rawPath, method,
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json', Origin: proBase } : {}) } }, res => {
      let out = '';
      res.on('data', c => { out += c; });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: out }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });

  const INVENTORY = ['/data/forecast.json', '/data/forecast/market_benchmark.json', '/data/forecast/replays/index.json', '/data/forecast/replays/summary.json',
    '/data/forecast/replays/ENG/2026-27.json', '/data/forecast/suggestions/index.json'];
  const VARIANTS = (p: string) => [
    p, `${p}?x=1`, `${p}/`, p.replace('/data/', '/data//'), p.replace('/data/', '//data/'),
    p.replace('/data/', '/data/./'), p.replace('/data/', '/data/lab/../'), p.replace('/data/', '/data/lab/%2e%2e/'),
    encodeURI(p).replace('forecast', '%66orecast'), p.replace('forecast', 'Forecast'), p.replace('forecast', 'FORECAST'),
  ];

  it('connexion pro : rôle « pro » renvoyé, session d\'un jour ; propriétaire : rôle « owner », sept jours', async () => {
    const pro = await signIn(PRO, PRO_PASSWORD);
    expect(pro.body).toEqual({ authenticated: true, user: PRO, role: 'pro' });
    expect(pro.header).toContain('Max-Age=86400');
    const owner = await signIn('proprietaire', PASSWORD);
    expect(owner.body.role).toBe('owner');
    expect(owner.header).toContain(`Max-Age=${7 * 24 * 3600}`);
    const session = await (await fetch(`${proBase}/api/auth/session`, { headers: { Cookie: pro.cookie } })).json();
    // Compte pro : espace de stockage local séparé, dérivé de l'identifiant sans le révéler
    expect(session).toEqual({ authenticated: true, user: PRO, role: 'pro', provider: 'legacy', appAccess: true, storageNamespace: storageNamespaceFor('legacy', PRO) });
    expect(session.storageNamespace).not.toContain(PRO);
  });

  it('pro : 403 sur toute ressource de Pronostics, quelle que soit la forme du chemin, jamais le contenu', async () => {
    const { cookie } = await signIn(PRO, PRO_PASSWORD);
    for (const p of INVENTORY) for (const v of VARIANTS(p)) for (const method of ['GET', 'HEAD']) {
      const res = await raw(v, cookie, method);
      expect([v, method, res.status]).toEqual([v, method, 403]);
      expect(res.body).not.toContain('Club A');
    }
    for (const v of ['/data/forecast', '/data/forecast/', '/data/forecast/inexistant.json', '/public/data/forecast.json']) expect((await raw(v, cookie)).status).toBe(403);
  });

  it('pro : 403 sur l\'assistant du Labo paris, l\'endpoint n\'est jamais atteint', async () => {
    const { cookie } = await signIn(PRO, PRO_PASSWORD);
    for (const p of ['/api/ai/betting-news', '/api/ai/betting-plan', '/api/ai/betting-plan?x=1', '/api/ai//betting-plan', '/api/ai/Betting-plan', '/api/ai/lab/../betting-news']) {
      const res = await raw(p, cookie, 'POST', '{"matchIds":["m1"]}');
      expect([p, res.status]).toEqual([p, 403]);
    }
    expect(aiCalls['/api/ai/betting-news'] ?? 0).toBe(0);
    expect(aiCalls['/api/ai/betting-plan'] ?? 0).toBe(0);
  });

  it('pro : le reste de l\'application reste servi (application, joueurs) ; Laboratoire réservé au propriétaire', async () => {
    const { cookie } = await signIn(PRO, PRO_PASSWORD);
    expect((await raw('/', cookie)).body).toContain('APPLICATION PRIVÉE');
    expect((await raw('/data/players/2026-27.json', cookie)).status).toBe(200);
    // Décision produit (Phase 3) : le Laboratoire, comme Pronostics, est réservé au propriétaire
    expect((await raw('/data/lab/experiments.json', cookie)).status).toBe(403);
    expect((await raw('/data/LAB/experiments.json', cookie)).status).toBe(403);
    const { cookie: owner } = await signIn('proprietaire', PASSWORD);
    expect((await raw('/data/lab/experiments.json', owner)).status).toBe(200);
  });

  it('propriétaire : 200 sur Pronostics et l\'assistant ; sans session : 401 inchangé', async () => {
    const { cookie } = await signIn('proprietaire', PASSWORD);
    for (const p of INVENTORY) {
      const res = await raw(p, cookie);
      expect([p, res.status]).toEqual([p, 200]);
      expect(res.body).toContain('Club A');
      expect((await raw(p)).status).toBe(401);
    }
    expect((await raw('/api/ai/betting-plan', cookie, 'POST', '{}')).status).toBe(200);
  });

  it('pro : 20 appels IA par jour toutes fonctions confondues, puis 429 avec un message en français ; propriétaire sans limite', async () => {
    const { cookie } = await signIn(PRO, PRO_PASSWORD);
    const paths = ['/api/scout-report', '/api/ai/compare', '/api/ai/opposition', '/api/ai/hunter'];
    for (let i = 0; i < 20; i++) expect((await raw(paths[i % paths.length], cookie, 'POST', '{}')).status).toBe(200);
    const over = await raw('/api/ai/compare', cookie, 'POST', '{}');
    expect(over.status).toBe(429);
    expect(JSON.parse(over.body).error).toMatch(/20 .*IA.*aujourd'hui/);
    expect((await raw('/api/scout-report', cookie, 'POST', '{}')).status).toBe(429);
    const again = await signIn(PRO, PRO_PASSWORD);                                   // nouvelle session : même compte, même compteur
    expect((await raw('/api/ai/hunter', again.cookie, 'POST', '{}')).status).toBe(429);
    const owner = await signIn('proprietaire', PASSWORD);
    for (let i = 0; i < 25; i++) expect((await raw('/api/ai/compare', owner.cookie, 'POST', '{}')).status).toBe(200);
    now += 24 * 3600 * 1000;                                                          // jour suivant (heure de Paris) : compteur remis à zéro
    expect((await raw('/api/ai/compare', cookie, 'POST', '{}')).status).toBe(401);  // session pro d'un jour expirée
    const fresh = await signIn(PRO, PRO_PASSWORD);
    expect((await raw('/api/ai/compare', fresh.cookie, 'POST', '{}')).status).toBe(200);
  });
});
