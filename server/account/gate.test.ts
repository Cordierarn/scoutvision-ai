/**
 * Garde d'accès et comptes Supabase : serveur HTTP réel, jetons ES256 réels (JWKS local), service
 * d'authentification et base simulés. Tout est fictif (adresses @exemple.invalid, données « Fixture »).
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SignJWT, exportJWK, generateKeyPair, type JWK } from 'jose';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword, loadAuthConfig, type AuthConfig } from '../auth';
import type { AuthMode } from '../config';
import { createPrivateServer, requestOrigin, sameOriginRequest } from '../privateServer';
import type { AuthBackend, AuthTokens } from './backend';
import { createAccountService, storageNamespaceFor } from './service';
import { createPkceFlowStore, memoryFlowTable, type PkceMaterial } from './pkceFlows';
import type { AccountState, AccountStore } from './store';
import { TokenError, createTokenVerifier } from './tokens';

const ISSUER = 'https://projet-fictif.supabase.invalid/auth/v1';
const LEGACY_PASSWORD = 'mot-de-passe-historique-fictif';
const PASSWORD = 'Mot2passe-fictif-solide';
const DATA = JSON.stringify({ columns: ['Player'], rows: [['Attaquant Fixture']] });

let privateKey: CryptoKey;
let attackerKey: CryptoKey;
let publicJwk: JWK;
let root: string;
let legacy: AuthConfig;

const nowS = () => Math.floor(Date.now() / 1000);
type Amr = { method: string; timestamp: number }[];
const sign = (sub: string, sessionId: string,  opts: { exp?: number; key?: CryptoKey; amr?: Amr; extra?: Record<string, unknown> } = {}) => new SignJWT({ sub, session_id: sessionId, role: 'authenticated', aud: 'authenticated', iss: ISSUER, email: 'x@exemple.invalid', is_anonymous: false, amr: opts.amr ?? [{ method: 'password', timestamp: nowS() }], ...opts.extra })
  .setProtectedHeader({ alg: 'ES256', kid: 'cle-1' }).setIssuedAt(nowS() - 10).setExpirationTime(opts.exp ?? nowS() + 3600).sign(opts.key ?? privateKey);

// ============================================
// SERVICE D'AUTHENTIFICATION ET BASE SIMULÉS
// ============================================

interface Account { id: string; email: string; password: string; emailConfirmed: boolean; blocked: boolean; displayName: string; status: AccountState['status']; owner: boolean }

class World {
  accounts = new Map<string, Account>();           // par id
  activeSessions = new Set<string>();
  refreshTokens = new Map<string, { userId: string; sessionId: string }>();
  /** Méthode d'authentification de chaque session (amr), conservée par les rafraîchissements comme chez Supabase */
  sessionAmr = new Map<string, Amr>();
  /** Révocation des autres sessions refusée par le service (panne) */
  signOutOthersFails = false;
  linkHashes = new Map<string, { userId: string; type: 'email' | 'recovery' }>();
  calls = { refresh: 0, signUp: 0, signOut: [] as { scope: string }[], resend: 0, recover: 0, updatePassword: 0, state: 0, exchange: 0 };
  /** Comme Supabase en flux PKCE : dernier envoi par adresse (URL de retour et vérificateur attendu) */
  lastMail = new Map<string, { redirectTo: string; verifier: string; kind: 'signup' | 'recovery' }>();
  /** Codes d'autorisation émis par /verify (lien cliqué) : usage unique, flux expiré au bout de 5 minutes */
  authCodes = new Map<string, { userId: string; verifier: string; kind: 'signup' | 'recovery'; expired: boolean }>();
  flowTable = memoryFlowTable();
  /** Envoi d'un lien PKCE : vérificateur créé « par le SDK » et rangé dans son stockage, URL de retour mémorisée */
  pkceMail(email: string, redirectTo: string | undefined, kind: 'signup' | 'recovery'): PkceMaterial {
    const verifier = randomBytes(32).toString('base64url');
    const sdkFlowId = randomBytes(16).toString('hex');
    this.lastMail.set(email, { redirectTo: redirectTo ?? '', verifier, kind });
    return { sdkFlowId, entries: { [`tessera-flow-${sdkFlowId}-code-verifier`]: kind === 'recovery' ? `${verifier}/recovery` : verifier } };
  }
  /** Lien de l'e-mail ouvert : Supabase vérifie, confirme l'adresse (inscription) et redirige vers l'URL de retour avec ?code= */
  clickLink(email: string, opts: { expired?: boolean } = {}): string {
    const mail = this.lastMail.get(email)!;
    const a = this.byEmail(email)!;
    if (mail.kind === 'signup') a.emailConfirmed = true;
    const code = randomUUID();
    this.authCodes.set(code, { userId: a.id, verifier: mail.verifier, kind: mail.kind, expired: !!opts.expired });
    const u = new URL(mail.redirectTo);
    u.searchParams.set('code', code);
    return `${u.pathname}${u.search}`;
  }
  storeFails = false;
  expiredAccess = false;
  /** Adresses ayant reçu un e-mail récemment : comme Supabase Auth, un nouvel envoi est alors refusé (429) */
  recentMail = new Set<string>();
  mail(email: string): { ok: true; value: null } | { ok: false; code: 'rate_limited' } {
    if (this.recentMail.has(email)) return { ok: false, code: 'rate_limited' };
    this.recentMail.add(email);
    return { ok: true, value: null };
  }

  add(over: Partial<Account> = {}): Account {
    const a: Account = { id: randomUUID(), email: `${randomBytes(4).toString('hex')}@exemple.invalid`, password: PASSWORD, emailConfirmed: true, blocked: false, displayName: 'Scout Fictif', status: 'active', owner: false, ...over };
    this.accounts.set(a.id, a);
    return a;
  }
  byEmail(email: string) { return [...this.accounts.values()].find(a => a.email === email); }

  async issue(userId: string, sessionId: string = randomUUID(), method = 'password'): Promise<AuthTokens> {
    this.activeSessions.add(sessionId);
    if (!this.sessionAmr.has(sessionId)) this.sessionAmr.set(sessionId, [{ method, timestamp: nowS() }]);
    const refreshToken = randomBytes(16).toString('hex');
    this.refreshTokens.set(refreshToken, { userId, sessionId });
    const exp = this.expiredAccess ? nowS() - 120 : nowS() + 3600;
    return { accessToken: await sign(userId, sessionId, { exp, amr: this.sessionAmr.get(sessionId)! }), refreshToken, expiresAt: exp };
  }

  backend(): AuthBackend {
    return {
      signUp: async (email, password, _name, redirectTo) => {
        this.calls.signUp++;
        const existing = this.byEmail(email);
        const pkce = this.pkceMail(email, redirectTo, 'signup');
        if (!existing) { this.add({ email, password, emailConfirmed: false, status: 'pending' }); this.mail(email); }
        // Compte existant non confirmé : nouvel envoi, soumis au délai par adresse ; confirmé : réponse masquée
        else if (!existing.emailConfirmed) { const r = this.mail(email); if (!r.ok) return r; }
        return { ok: true, value: { confirmationRequired: true, pkce } };
      },
      signIn: async (email, password) => {
        const a = this.byEmail(email);
        if (!a || a.password !== password) return { ok: false, code: 'invalid_credentials' };
        if (!a.emailConfirmed) return { ok: false, code: 'email_not_confirmed' };
        return { ok: true, value: await this.issue(a.id) };
      },
      refresh: async refreshToken => {
        this.calls.refresh++;
        await new Promise(r => setTimeout(r, 20));
        const s = this.refreshTokens.get(refreshToken);
        if (!s || !this.activeSessions.has(s.sessionId)) return { ok: false, code: 'session_invalid' };
        this.refreshTokens.delete(refreshToken);              // jeton de rafraîchissement à usage unique (rotation)
        this.expiredAccess = false;
        return { ok: true, value: await this.issue(s.userId, s.sessionId) };
      },
      signOut: async (_token, scope) => {
        this.calls.signOut.push({ scope });
        if (scope === 'others' && this.signOutOthersFails) return { ok: false, code: 'unavailable' };
        if (scope !== 'others') this.activeSessions.clear();
        return { ok: true, value: null };
      },
      resendConfirmation: async (email, redirectTo) => {
        this.calls.resend++;
        const pkce = this.pkceMail(email, redirectTo, 'signup');
        const a = this.byEmail(email);
        const r = a && !a.emailConfirmed ? this.mail(email) : { ok: true as const, value: null };
        return r.ok ? { ok: true, value: { pkce } } : r;
      },
      requestPasswordReset: async (email, redirectTo) => {
        this.calls.recover++;
        const pkce = this.pkceMail(email, redirectTo, 'recovery');
        const r = this.byEmail(email) ? this.mail(email) : { ok: true as const, value: null };
        return r.ok ? { ok: true, value: { pkce } } : r;
      },
      exchangeCode: async (code, pkce) => {
        this.calls.exchange++;
        const c = this.authCodes.get(code);
        if (!c) return { ok: false, code: 'link_invalid' };
        this.authCodes.delete(code);                       // code à usage unique
        const verifier = Object.values(pkce.entries)[0]?.split('/')[0];
        if (verifier !== c.verifier) return { ok: false, code: 'link_invalid' };   // mauvais vérificateur (bad_code_verifier)
        if (c.expired) return { ok: false, code: 'link_expired' };                  // flow_state_expired
        return { ok: true, value: await this.issue(c.userId, randomUUID(), c.kind === 'recovery' ? 'recovery' : 'email/signup') };
      },
      verifyEmailLink: async (hash, type) => {
        const link = this.linkHashes.get(hash);
        if (!link || link.type !== type) return { ok: false, code: 'link_invalid' };
        this.linkHashes.delete(hash);
        if (type === 'email') this.accounts.get(link.userId)!.emailConfirmed = true;
        return { ok: true, value: await this.issue(link.userId, randomUUID(), 'otp') };
      },
      updatePassword: async () => { this.calls.updatePassword++; return { ok: true, value: null }; },
    };
  }

  store(): AccountStore {
    return {
      state: async (userId, sessionId) => {
        this.calls.state++;
        if (this.storeFails) throw new Error('base indisponible');
        const a = this.accounts.get(userId);
        if (!a) return null;
        return { email: a.email, emailConfirmed: a.emailConfirmed, blocked: a.blocked, sessionActive: this.activeSessions.has(sessionId), displayName: a.displayName, status: a.status, owner: a.owner };
      },
      updateDisplayName: async (userId, name) => { this.accounts.get(userId)!.displayName = name; },
    };
  }
}

// ============================================
// SERVEUR DE TEST
// ============================================

interface Gate { base: string; world: World; close: () => Promise<void> }
const servers: Gate[] = [];

async function startGate(mode: AuthMode, opts: { signupOpen?: boolean; stateCacheMs?: number; keysDown?: () => boolean; now?: () => number } = {}): Promise<Gate> {
  const world = new World();
  const secureCookies = true;
  const verifyToken = createTokenVerifier({ issuer: ISSUER, jwks: { keys: [publicJwk] } });
  const accounts = mode === 'legacy' ? undefined : createAccountService({
    mode, backend: world.backend(), store: world.store(),
    // Panne simulée des clés publiques du projet (JWKS injoignable)
    verify: async token => { if (opts.keysDown?.()) throw new TokenError('unavailable'); return verifyToken(token); },
    ...(opts.now ? { now: opts.now } : {}),
    flows: createPkceFlowStore(world.flowTable),
    secureCookies, trustProxy: false, signupOpen: !!opts.signupOpen, stateCacheMs: opts.stateCacheMs ?? 0, log: () => {},
    sameOrigin: req => sameOriginRequest(req, { trustProxy: false }), requestOrigin: req => requestOrigin(req, { trustProxy: false }),
  });
  const handler = createPrivateServer({
    mode: 'production', auth: legacy, authMode: mode, ...(accounts ? { accounts } : {}),
    distDir: path.join(root, 'dist'), dataDir: path.join(root, 'data'), secureCookies, trustProxy: false, hsts: false, cdn: 'proxy', log: () => {},
    api: (req, res, next) => { if ((req.url ?? '').startsWith('/api/ai/')) { res.statusCode = 200; res.end('{"ok":true}'); return; } next(); },
  });
  const server: Server = createServer((req, res) => { void handler(req, res); });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const gate = { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, world, close: () => new Promise<void>(r => server.close(() => r())) };
  servers.push(gate);
  return gate;
}

/** Bocal à cookies minimal : Set-Cookie appliqués (Max-Age=0 supprime) */
class Jar {
  cookies = new Map<string, string>();
  raw: string[] = [];
  apply(res: Response) {
    for (const c of res.headers.getSetCookie()) {
      this.raw.push(c);
      const [pair] = c.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq), value = pair.slice(eq + 1);
      if (/Max-Age=0\b/.test(c)) this.cookies.delete(name); else this.cookies.set(name, value);
    }
  }
  header() { return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '); }
}

function client(gate: Gate) {
  const jar = new Jar();
  const req = async (p: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; cookie?: string } = {}) => {
    const res = await fetch(`${gate.base}${p}`, {
      method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'), redirect: 'manual',
      headers: { ...(init.body !== undefined ? { 'Content-Type': 'application/json', Origin: gate.base } : {}), Cookie: init.cookie ?? jar.header(), ...init.headers },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    jar.apply(res);
    return res;
  };
  const login = (email: string, password = PASSWORD) => req('/api/account/login', { body: { email, password } });
  /** Le temps passe : le jeton d'accès de la session courante est remplacé par un jeton expiré de la même session */
  const expireAccess = async () => {
    const payload = JSON.parse(Buffer.from(jar.cookies.get('__Host-tv_at')!.split('.')[1], 'base64url').toString('utf8'));
    jar.cookies.set('__Host-tv_at', await sign(payload.sub, payload.session_id, { exp: nowS() - 120, amr: payload.amr }));
  };
  return { jar, req, login, expireAccess };
}

beforeAll(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true });
  privateKey = pair.privateKey as CryptoKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: 'cle-1', alg: 'ES256' };
  attackerKey = (await generateKeyPair('ES256')).privateKey as CryptoKey;
  root = mkdtempSync(path.join(tmpdir(), 'tessera-gate-'));
  for (const d of ['dist', 'data/players', 'data/forecast', 'data/lab']) mkdirSync(path.join(root, d), { recursive: true });
  writeFileSync(path.join(root, 'dist/index.html'), '<html>APPLICATION PRIVÉE</html>');
  writeFileSync(path.join(root, 'dist/login.html'), '<html>PAGES PUBLIQUES DE CONNEXION</html>');
  writeFileSync(path.join(root, 'data/players/2026-27.json'), DATA);
  writeFileSync(path.join(root, 'data/forecast.json'), DATA);
  writeFileSync(path.join(root, 'data/lab/experiments.json'), DATA);
  legacy = loadAuthConfig({
    SCOUTVISION_AUTH_USER: 'proprietaire', SCOUTVISION_AUTH_PASSWORD_HASH: await hashPassword(LEGACY_PASSWORD, { N: 2 ** 14, r: 8, p: 1 }),
    SCOUTVISION_SESSION_SECRET: Buffer.alloc(32, 7).toString('base64url'),
  })!;
});
afterEach(async () => { while (servers.length) await servers.pop()!.close(); });
afterAll(() => rmSync(root, { recursive: true, force: true }));

const legacyLogin = async (gate: Gate) => {
  const res = await fetch(`${gate.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: gate.base }, body: JSON.stringify({ username: 'proprietaire', password: LEGACY_PASSWORD }) });
  return res.headers.getSetCookie()[0].split(';')[0];
};

// ============================================
// MODE LEGACY (production actuelle)
// ============================================

describe('mode legacy (défaut) : comptes historiques seuls', () => {
  it('parcours Supabase inexistants ; jetons Supabase ignorés ; /compte reste privé', async () => {
    const gate = await startGate('legacy');
    const c = client(gate);
    expect((await c.req('/api/account/config')).status).toBe(404);
    expect((await c.req('/api/account/login', { body: { email: 'a@exemple.invalid', password: PASSWORD } })).status).toBe(404);
    expect((await c.req('/auth/confirm?token_hash=abcdefgh123&type=email')).status).toBe(404);
    const forged = `__Host-tv_at=${await sign(randomUUID(), randomUUID())}`;
    expect((await c.req('/data/players/2026-27.json', { cookie: forged })).status).toBe(401);
    const page = await c.req('/compte', { cookie: forged, headers: { Accept: 'text/html' } });
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toMatch(/^\/login/);
  });

  it('propriétaire historique : application et ressources réservées servies', async () => {
    const gate = await startGate('legacy');
    const cookie = await legacyLogin(gate);
    for (const p of ['/data/players/2026-27.json', '/data/forecast.json', '/data/lab/experiments.json']) {
      expect((await fetch(`${gate.base}${p}`, { headers: { Cookie: cookie } })).status).toBe(200);
    }
  });
});

// ============================================
// MODE SUPABASE_TEST : essais isolés
// ============================================

describe('mode supabase_test : parcours actifs, aucun accès à l\'application', () => {
  it('inscription fermée par défaut', async () => {
    const gate = await startGate('supabase_test');
    const c = client(gate);
    expect(await (await c.req('/api/account/config')).json()).toEqual({ mode: 'supabase_test', signupOpen: false, passwordMinLength: 10 });
    const res = await c.req('/api/account/signup', { body: { email: 'nouveau@exemple.invalid', password: PASSWORD } });
    expect(res.status).toBe(403);
    expect(gate.world.calls.signUp).toBe(0);
  });

  it('compte Supabase connecté (même actif et propriétaire) : aucune donnée ni page de l\'application ; comptes historiques inchangés', async () => {
    const gate = await startGate('supabase_test');
    const owner = gate.world.add({ owner: true });
    const c = client(gate);
    expect((await c.login(owner.email)).status).toBe(200);
    expect(await (await c.req('/api/account/me')).json()).toMatchObject({ authenticated: true, owner: true, appAccess: false, mode: 'supabase_test' });
    expect((await c.req('/data/players/2026-27.json')).status).toBe(401);
    expect((await c.req('/data/forecast.json')).status).toBe(401);
    expect((await c.req('/api/ai/compare', { body: {} })).status).toBe(401);
    expect((await c.req('/', { headers: { Accept: 'text/html' } })).headers.get('location')).toMatch(/^\/login/);
    expect(await (await c.req('/api/auth/session')).json()).toEqual({ authenticated: false });
    // Pages du compte publiques (bundle de connexion), application privée
    expect(await (await c.req('/compte')).text()).toContain('PAGES PUBLIQUES DE CONNEXION');
    // Comptes historiques : toujours l'autorité de l'application
    const legacyCookie = await legacyLogin(gate);
    expect((await fetch(`${gate.base}/data/players/2026-27.json`, { headers: { Cookie: legacyCookie } })).status).toBe(200);
  });
});

// ============================================
// MODE SUPABASE : autorisations
// ============================================

describe('mode supabase : autorisation côté serveur', () => {
  it('anonyme : 302 vers /compte/connexion avec retour, 401 sur données, CDN et API', async () => {
    const gate = await startGate('supabase');
    const c = client(gate);
    const nav = await c.req('/equipes?saison=2026', { headers: { Accept: 'text/html' } });
    expect(nav.status).toBe(302);
    expect(nav.headers.get('location')).toBe(`/compte/connexion?next=${encodeURIComponent('/equipes?saison=2026')}`);
    expect((await c.req('/login')).headers.get('location')).toBe('/compte/connexion');
    for (const p of ['/data/players/2026-27.json', '/cdn/images/players/x.webp']) expect((await c.req(p)).status).toBe(401);
    expect((await c.req('/api/ai/compare', { body: {} })).status).toBe(401);
  });

  it('propriétaire historique : son cookie ne donne plus rien ; connexion par identifiant désactivée', async () => {
    const legacyGate = await startGate('legacy');
    const legacyCookie = await legacyLogin(legacyGate);
    const gate = await startGate('supabase');
    expect((await fetch(`${gate.base}/data/players/2026-27.json`, { headers: { Cookie: legacyCookie } })).status).toBe(401);
    const res = await fetch(`${gate.base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: gate.base }, body: JSON.stringify({ username: 'proprietaire', password: LEGACY_PASSWORD }) });
    expect(res.status).toBe(410);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('compte en attente (inscription) : page du compte seulement', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add({ status: 'pending' });
    const c = client(gate);
    expect(await (await c.login(a.email)).json()).toMatchObject({ authenticated: true, status: 'pending', appAccess: false });
    expect((await c.req('/data/players/2026-27.json')).status).toBe(403);
    expect((await c.req('/api/ai/compare', { body: {} })).status).toBe(403);
    expect((await c.req('/cdn/images/players/x.webp')).status).toBe(403);
    expect((await c.req('/', { headers: { Accept: 'text/html' } })).headers.get('location')).toBe('/compte');
    expect(await (await c.req('/api/auth/session')).json()).toMatchObject({ authenticated: true, appAccess: false });
  });

  it.each([
    ['adresse non confirmée', { emailConfirmed: false }],
    ['compte suspendu', { status: 'suspended' as const }],
  ])('%s : aucun accès aux données', async (_l, over) => {
    const gate = await startGate('supabase');
    const a = gate.world.add(over);
    const c = client(gate);
    // Connexion par jetons émis directement (le service refuserait l'adresse non confirmée)
    const tokens = await gate.world.issue(a.id);
    const cookie = `__Host-tv_at=${tokens.accessToken}; __Host-tv_rt=${tokens.refreshToken}`;
    expect((await c.req('/data/players/2026-27.json', { cookie })).status).toBe(403);
    expect(await (await c.req('/api/account/me', { cookie })).json()).toMatchObject({ appAccess: false });
  });

  it('compte banni ou supprimé : aucune identité, cookies effacés', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add({ blocked: true });
    const c = client(gate);
    const tokens = await gate.world.issue(a.id);
    const res = await c.req('/data/players/2026-27.json', { cookie: `__Host-tv_at=${tokens.accessToken}` });
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie().join(' ')).toMatch(/__Host-tv_at=;.*Max-Age=0/);
  });

  it('membre actif : application et données ; Pronostics, Labo paris et Laboratoire refusés ; espace de stockage propre', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    const c = client(gate);
    await c.login(a.email);
    expect((await c.req('/data/players/2026-27.json')).status).toBe(200);
    expect(await (await c.req('/', { headers: { Accept: 'text/html' } })).text()).toContain('APPLICATION PRIVÉE');
    for (const p of ['/data/forecast.json', '/data/Forecast.json', '/data/lab/experiments.json', '/data//lab/experiments.json']) expect([p, (await c.req(p)).status]).toEqual([p, 403]);
    for (const p of ['/api/ai/betting-news', '/api/ai/betting-plan']) expect([p, (await c.req(p, { body: {} })).status]).toEqual([p, 403]);
    expect((await c.req('/api/ai/compare', { body: {} })).status).toBe(200);
    expect(await (await c.req('/api/auth/session')).json()).toEqual({
      authenticated: true, user: 'Scout Fictif', role: 'member', provider: 'supabase', appAccess: true, storageNamespace: storageNamespaceFor('supabase', a.id),
    });
  });

  it('propriétaire (table des propriétaires) : ressources réservées servies', async () => {
    const gate = await startGate('supabase');
    const o = gate.world.add({ owner: true });
    const c = client(gate);
    await c.login(o.email);
    for (const p of ['/data/forecast.json', '/data/lab/experiments.json', '/data/players/2026-27.json']) expect((await c.req(p)).status).toBe(200);
    expect((await c.req('/api/ai/betting-news', { body: {} })).status).toBe(200);
    expect(await (await c.req('/api/auth/session')).json()).toMatchObject({ role: 'owner', provider: 'supabase' });
  });

  it('membre : limite IA quotidienne (comme le compte pro historique)', async () => {
    const gate = await startGate('supabase');
    const c = client(gate);
    await c.login(gate.world.add().email);
    let last = 0;
    for (let i = 0; i < 21; i++) last = (await c.req('/api/ai/compare', { body: {} })).status;
    expect(last).toBe(429);
  });
});

// ============================================
// SESSIONS : cookies, rafraîchissement, révocation
// ============================================

describe('sessions Supabase', () => {
  it('cookies HttpOnly, Secure, SameSite=Lax, préfixe __Host-, Path=/ ; jamais de jeton dans le corps', async () => {
    const gate = await startGate('supabase');
    const c = client(gate);
    const res = await c.login(gate.world.add().email);
    const cookies = res.headers.getSetCookie();
    expect(cookies.map(x => x.split('=')[0]).sort()).toEqual(['__Host-tv_at', '__Host-tv_rt']);
    for (const x of cookies) expect(x).toMatch(/Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
    const body = await res.text();
    expect(body).not.toMatch(/eyJ|refresh|access_token/);
  });

  it('jeton d\'accès expiré : rafraîchi par le serveur, nouveaux cookies, accès maintenu', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    const c = client(gate);
    await c.login(a.email);
    await c.expireAccess();
    const before = c.jar.cookies.get('__Host-tv_rt');
    const res = await c.req('/data/players/2026-27.json');
    expect(res.status).toBe(200);
    expect(gate.world.calls.refresh).toBe(1);
    expect(c.jar.cookies.get('__Host-tv_rt')).not.toBe(before);
    expect((await c.req('/data/players/2026-27.json')).status).toBe(200);
    expect(gate.world.calls.refresh).toBe(1);
  });

  it('requêtes simultanées (onglets) avec un jeton expiré : un seul rafraîchissement', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    const c = client(gate);
    await c.login(a.email);
    await c.expireAccess();
    const cookie = c.jar.header();
    const statuses = await Promise.all(Array.from({ length: 5 }, () => fetch(`${gate.base}/data/players/2026-27.json`, { headers: { Cookie: cookie } }).then(r => r.status)));
    expect(statuses).toEqual([200, 200, 200, 200, 200]);
    expect(gate.world.calls.refresh).toBe(1);
  });

  it('rafraîchissement refusé (session révoquée) : 401 et cookies effacés', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    const c = client(gate);
    await c.login(a.email);
    await c.expireAccess();
    gate.world.activeSessions.clear();
    const res = await c.req('/data/players/2026-27.json');
    expect(res.status).toBe(401);
    expect(c.jar.cookies.size).toBe(0);
  });

  it('session révoquée ailleurs (déconnexion partout, mot de passe changé) : refusée alors que le jeton est encore valide', async () => {
    const gate = await startGate('supabase');
    const c = client(gate);
    await c.login(gate.world.add().email);
    expect((await c.req('/data/players/2026-27.json')).status).toBe(200);
    gate.world.activeSessions.clear();          // ligne supprimée de auth.sessions
    expect((await c.req('/data/players/2026-27.json')).status).toBe(401);
    expect(c.jar.cookies.size).toBe(0);
  });

  it('déconnexion : révocation au service, cookies effacés, ancien jeton refusé tout de suite (même avec cache)', async () => {
    const gate = await startGate('supabase', { stateCacheMs: 60_000 });
    const c = client(gate);
    await c.login(gate.world.add().email);
    const stolen = c.jar.header();
    const res = await c.req('/api/auth/logout', { method: 'POST', headers: { Origin: gate.base } });
    expect(res.status).toBe(200);
    expect(gate.world.calls.signOut).toEqual([{ scope: 'local' }]);
    expect(c.jar.cookies.size).toBe(0);
    gate.world.activeSessions.add('reactivee-pour-le-test');   // même si la base répondait encore « active »
    expect((await fetch(`${gate.base}/data/players/2026-27.json`, { headers: { Cookie: stolen } })).status).toBe(401);
  });

  it('déconnexion avec un jeton d\'accès expiré : session quand même révoquée au service (jeton de rafraîchissement inutilisable ensuite)', async () => {
    const gate = await startGate('supabase');
    const c = client(gate);
    await c.login(gate.world.add().email);
    await c.expireAccess();
    const stolen = c.jar.header();
    await c.req('/api/auth/logout', { method: 'POST', headers: { Origin: gate.base } });
    expect(gate.world.calls.signOut).toEqual([{ scope: 'local' }]);
    expect(gate.world.activeSessions.size).toBe(0);
    expect((await fetch(`${gate.base}/data/players/2026-27.json`, { headers: { Cookie: stolen } })).status).toBe(401);
  });

  it('déconnexion de tous les appareils : portée globale transmise au service', async () => {
    const gate = await startGate('supabase');
    const c = client(gate);
    await c.login(gate.world.add().email);
    await c.req('/api/account/logout', { body: { scope: 'global' } });
    expect(gate.world.calls.signOut).toEqual([{ scope: 'global' }]);
  });

  it.each([
    ['jeton forgé (autre clé)', async () => `__Host-tv_at=${await sign(randomUUID(), randomUUID(), { key: attackerKey })}`],
    ['cookie modifié', async () => `__Host-tv_at=${(await sign(randomUUID(), randomUUID())).slice(0, -4)}AAAA`],
    ['cookie malformé', async () => '__Host-tv_at=pas-un-jeton'],
    ['jeton valide d\'un compte inconnu', async () => `__Host-tv_at=${await sign(randomUUID(), randomUUID())}`],
  ])('%s : 401, cookies effacés', async (_l, cookie) => {
    const gate = await startGate('supabase');
    const res = await fetch(`${gate.base}/data/players/2026-27.json`, { headers: { Cookie: await cookie() } });
    expect(res.status).toBe(401);
  });

  it('base indisponible : accès refusé (jamais accordé par défaut), cookies conservés', async () => {
    const gate = await startGate('supabase');
    const c = client(gate);
    await c.login(gate.world.add().email);
    gate.world.storeFails = true;
    const res = await c.req('/data/players/2026-27.json');
    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie()).toEqual([]);
    gate.world.storeFails = false;
    expect((await c.req('/data/players/2026-27.json')).status).toBe(200);
  });
});

// ============================================
// PARCOURS : inscription, confirmation, récupération
// ============================================

describe('parcours des comptes', () => {
  it('inscription ouverte : 202 identique pour une adresse nouvelle ou existante (pas d\'énumération) ; compte en attente', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    const c = client(gate);
    const existing = gate.world.add();
    const a = await c.req('/api/account/signup', { body: { email: 'nouveau@exemple.invalid', password: PASSWORD, displayName: 'Nouveau' } });
    const b = await c.req('/api/account/signup', { body: { email: existing.email, password: PASSWORD } });
    expect([a.status, b.status]).toEqual([202, 202]);
    expect(await a.json()).toEqual(await b.json());
    expect(gate.world.byEmail('nouveau@exemple.invalid')?.status).toBe('pending');
  });

  it.each([
    [{ email: 'pas-une-adresse', password: PASSWORD }, /Adresse e-mail invalide/],
    [{ email: 'a@exemple.invalid', password: 'court1' }, /trop court/],
    [{ email: 'a@exemple.invalid', password: 'seulementdeslettres' }, /trop simple/],
    [{ email: 'scoutfictif@exemple.invalid', password: 'scoutfictif-2026' }, /ne doit pas contenir votre adresse/],
  ])('inscription : validation (%#)', async (body, message) => {
    const gate = await startGate('supabase', { signupOpen: true });
    const res = await client(gate).req('/api/account/signup', { body });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(message);
  });

  it('inscription : limite par adresse IP', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    const c = client(gate);
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await c.req('/api/account/signup', { body: { email: `n${i}@exemple.invalid`, password: PASSWORD } })).status);
    expect(statuses).toEqual([202, 202, 202, 202, 202, 429]);
  });

  it('connexion : les réussites ne comptent pas dans la limite par e-mail (plusieurs appareils)', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) statuses.push((await client(gate).login(a.email)).status);
    expect(statuses.every(x => x === 200)).toBe(true);
  });

  it('connexion : identifiants faux = message unique ; adresse non confirmée signalée ; limite par adresse', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    const u = gate.world.add({ emailConfirmed: false });
    const c = client(gate);
    const wrong = await c.login(a.email, 'mauvais-mot-2-passe');
    const unknown = await c.login('inconnu@exemple.invalid');
    expect([wrong.status, unknown.status]).toEqual([401, 401]);
    expect((await wrong.json()).error).toBe((await unknown.json()).error);
    expect((await c.login(u.email)).status).toBe(403);
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await c.login(a.email, 'mauvais')).status;
    expect(last).toBe(429);
  });

  it('renvoi du lien et récupération : 202 identique que l\'adresse existe ou non', async () => {
    const gate = await startGate('supabase');
    const c = client(gate);
    const a = gate.world.add();
    const r1 = await c.req('/api/account/recover', { body: { email: a.email } });
    const r2 = await c.req('/api/account/recover', { body: { email: 'inconnu@exemple.invalid' } });
    const r3 = await c.req('/api/account/resend', { body: { email: 'inconnu@exemple.invalid' } });
    expect([r1.status, r2.status, r3.status]).toEqual([202, 202, 202]);
    expect(await r1.json()).toEqual(await r2.json());
  });

  it('délai d\'envoi par adresse de Supabase (429 amont) : réponse identique à une adresse inconnue (pas d\'énumération)', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    const c = client(gate);
    const known = gate.world.add();
    const pending = gate.world.add({ emailConfirmed: false, status: 'pending' });
    gate.world.mail(pending.email);    // e-mail de confirmation déjà envoyé à l'inscription
    // 5 demandes : sous la limite propre à Tessera (5 par heure et par adresse IP), seul le délai amont joue
    const responses: Record<string, { status: number; body: unknown }> = {};
    for (const [label, path, email] of [
      ['récupération connue', '/api/account/recover', known.email], ['récupération connue (dans le délai)', '/api/account/recover', known.email],
      ['récupération inconnue', '/api/account/recover', 'inconnu@exemple.invalid'],
      ['renvoi en attente (dans le délai)', '/api/account/resend', pending.email],
      ['renvoi inconnu', '/api/account/resend', 'autre-inconnu@exemple.invalid'],
    ] as const) {
      const res = await c.req(path, { body: { email } });
      responses[label] = { status: res.status, body: await res.json() };
    }
    const signupAgain = await c.req('/api/account/signup', { body: { email: pending.email, password: PASSWORD } });
    const signupNew = await c.req('/api/account/signup', { body: { email: 'tout-nouveau@exemple.invalid', password: PASSWORD } });
    expect(new Set(Object.values(responses).map(r => JSON.stringify(r))).size).toBe(1);
    expect(responses['récupération connue (dans le délai)'].status).toBe(202);
    expect([signupAgain.status, signupNew.status]).toEqual([202, 202]);
    expect(await signupAgain.json()).toEqual(await signupNew.json());
  });

  it('lien de confirmation : session posée, adresse confirmée, redirection fixe (paramètre « next » ignoré)', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add({ emailConfirmed: false, status: 'pending' });
    gate.world.linkHashes.set('hash-confirmation-fictif', { userId: a.id, type: 'email' });
    const c = client(gate);
    const res = await c.req('/auth/confirm?token_hash=hash-confirmation-fictif&type=email&next=https://evil.example/');
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/compte?confirme=1#');
    expect(c.jar.cookies.has('__Host-tv_at')).toBe(true);
    expect(gate.world.accounts.get(a.id)!.emailConfirmed).toBe(true);
    // Lien à usage unique
    const again = await client(gate).req('/auth/confirm?token_hash=hash-confirmation-fictif&type=email');
    expect(again.headers.get('location')).toBe('/compte/connexion?lien=invalide#');
  });

  it.each([
    '/auth/confirm?token_hash=inconnu-fictif-123&type=email',
    '/auth/confirm?token_hash=hash-fictif-1234&type=magiclink',
    '/auth/confirm?token_hash=%3Cscript%3E&type=email',
    '/auth/confirm',
  ])('lien invalide ou expiré : redirection vers la connexion avec message (%s)', async url => {
    const gate = await startGate('supabase');
    const res = await client(gate).req(url);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/compte/connexion?lien=invalide#');
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('récupération : lien → session → nouveau mot de passe → autres sessions révoquées', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    gate.world.linkHashes.set('hash-recuperation-fictif', { userId: a.id, type: 'recovery' });
    const c = client(gate);
    const res = await c.req('/auth/confirm?token_hash=hash-recuperation-fictif&type=recovery');
    expect(res.headers.get('location')).toBe('/compte/nouveau-mot-de-passe#');
    expect((await c.req('/api/account/password', { body: { password: 'court' } })).status).toBe(400);
    expect((await c.req('/api/account/password', { body: { password: 'Nouveau-mot2passe-fictif' } })).status).toBe(200);
    expect(gate.world.calls.updatePassword).toBe(1);
    expect(gate.world.calls.signOut).toEqual([{ scope: 'others' }]);
  });

  it('nouveau mot de passe sans session : 401', async () => {
    const gate = await startGate('supabase');
    expect((await client(gate).req('/api/account/password', { body: { password: 'Nouveau-mot2passe-fictif' } })).status).toBe(401);
  });

  it('profil : nom affiché nettoyé et enregistré ; identité jamais lue dans la requête', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    const other = gate.world.add({ displayName: 'Autre Fictif' });
    const c = client(gate);
    await c.login(a.email);
    const res = await c.req('/api/account/profile', { body: { displayName: '  Nouveau\u0000 Nom  ', userId: other.id, owner: true } });
    expect(res.status).toBe(200);
    expect(gate.world.accounts.get(a.id)!.displayName).toBe('Nouveau Nom');
    expect(gate.world.accounts.get(other.id)!.displayName).toBe('Autre Fictif');
    expect(gate.world.accounts.get(a.id)!.owner).toBe(false);
  });
});

// ============================================
// CSRF, MODE CHOISI PAR LE SERVEUR, RETOUR ARRIÈRE
// ============================================

describe('protections transverses', () => {
  it.each([
    { Origin: 'https://evil.example' },
    { 'Sec-Fetch-Site': 'cross-site', Origin: 'https://evil.example' },
    {},
  ])('écriture d\'une autre origine refusée (%#)', async headers => {
    const gate = await startGate('supabase', { signupOpen: true });
    const a = gate.world.add();
    for (const p of ['/api/account/login', '/api/account/signup', '/api/account/recover', '/api/account/logout']) {
      const res = await fetch(`${gate.base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify({ email: a.email, password: PASSWORD }) });
      expect([p, res.status]).toEqual([p, 403]);
    }
    expect(gate.world.calls.signUp).toBe(0);
  });

  it('le mode ne se choisit jamais par la requête (paramètre, en-tête, cookie)', async () => {
    const gate = await startGate('legacy');
    const res = await fetch(`${gate.base}/api/account/config?mode=supabase`, { headers: { 'X-Tessera-Auth-Mode': 'supabase', Cookie: 'TESSERA_AUTH_MODE=supabase' } });
    expect(res.status).toBe(404);
  });

  it('retour arrière supabase → legacy : comptes historiques de nouveau seuls, cookies Supabase sans effet', async () => {
    const sb = await startGate('supabase');
    const c = client(sb);
    await c.login(sb.world.add({ owner: true }).email);
    const supabaseCookies = c.jar.header();
    expect((await fetch(`${sb.base}/data/forecast.json`, { headers: { Cookie: supabaseCookies } })).status).toBe(200);
    const back = await startGate('legacy');
    expect((await fetch(`${back.base}/data/forecast.json`, { headers: { Cookie: supabaseCookies } })).status).toBe(401);
    const legacyCookie = await legacyLogin(back);
    expect((await fetch(`${back.base}/data/forecast.json`, { headers: { Cookie: legacyCookie } })).status).toBe(200);
  });
});

// ============================================
// LIENS DES MODÈLES D'E-MAIL PAR DÉFAUT (FLUX PKCE)
// ============================================

describe('liens par défaut de Supabase (flux PKCE, vérificateur gardé par le serveur)', () => {
  const signup = async (gate: Gate, email: string) => {
    const res = await client(gate).req('/api/account/signup', { body: { email, password: PASSWORD } });
    expect(res.status).toBe(202);
  };

  it('inscription : URL de retour avec un identifiant de flux aléatoire seulement ; vérificateur chiffré côté serveur, jamais renvoyé', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    const res = await client(gate).req('/api/account/signup', { body: { email: 'pkce@exemple.invalid', password: PASSWORD } });
    const body = await res.text();
    const mail = gate.world.lastMail.get('pkce@exemple.invalid')!;
    expect(mail.redirectTo).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/auth\/confirm\?f=[A-Za-z0-9_-]{43}$/);
    expect(body).not.toContain(mail.verifier);
    const rows = [...gate.world.flowTable.rows.values()];
    expect(rows).toHaveLength(1);
    expect(rows[0].kind).toBe('signup');
    expect(rows[0].payload).not.toContain(mail.verifier);
    expect([...gate.world.flowTable.rows.keys()][0]).not.toBe(new URL(mail.redirectTo).searchParams.get('f'));
  });

  it('lien de confirmation valide : session posée en cookies HttpOnly, adresse confirmée, redirection fixe avec fragment vide', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    await signup(gate, 'pkce@exemple.invalid');
    const callback = gate.world.clickLink('pkce@exemple.invalid');
    const c = client(gate);
    const res = await c.req(callback);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/compte?confirme=1#');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    for (const x of res.headers.getSetCookie()) expect(x).toMatch(/HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
    expect(c.jar.cookies.has('__Host-tv_at')).toBe(true);
    expect(gate.world.byEmail('pkce@exemple.invalid')!.emailConfirmed).toBe(true);
    expect(await (await c.req('/api/account/me')).json()).toMatchObject({ authenticated: true, status: 'pending', appAccess: false });
    expect(gate.world.flowTable.rows.size).toBe(0);
  });

  it('lien rejoué : refusé sans appel au service ; le code seul ne suffit pas', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    await signup(gate, 'pkce@exemple.invalid');
    const callback = gate.world.clickLink('pkce@exemple.invalid');
    expect((await client(gate).req(callback)).headers.get('location')).toBe('/compte?confirme=1#');
    const replay = await client(gate).req(callback);
    expect(replay.headers.get('location')).toBe('/compte/connexion?lien=utilise#');
    expect(replay.headers.getSetCookie()).toEqual([]);
    expect(gate.world.calls.exchange).toBe(1);
  });

  it.each([
    ['identifiant de flux inconnu (bien formé)', (code: string) => `/auth/confirm?f=${'A'.repeat(43)}&code=${code}`, '/compte/connexion?lien=utilise#'],
    ['identifiant de flux malformé', (code: string) => `/auth/confirm?f=court&code=${code}`, '/compte/connexion?lien=invalide#'],
    ['code sans identifiant de flux', (code: string) => `/auth/confirm?code=${code}`, '/compte/connexion?lien=invalide#'],
  ])('rappel forgé (%s) : refusé, aucun échange', async (_l, url, location) => {
    const gate = await startGate('supabase', { signupOpen: true });
    await signup(gate, 'pkce@exemple.invalid');
    const code = new URL(`http://x${gate.world.clickLink('pkce@exemple.invalid')}`).searchParams.get('code')!;
    const res = await client(gate).req(url(code));
    expect(res.headers.get('location')).toBe(location);
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(gate.world.calls.exchange).toBe(0);
  });

  it('code d\'un autre flux (identifiant valide, code étranger) : échange refusé par le vérificateur, flux consommé', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    await signup(gate, 'victime@exemple.invalid');
    await signup(gate, 'attaquant@exemple.invalid');
    const victim = new URL(`http://x${gate.world.clickLink('victime@exemple.invalid')}`);
    const attacker = new URL(`http://x${gate.world.clickLink('attaquant@exemple.invalid')}`);
    const res = await client(gate).req(`/auth/confirm?f=${victim.searchParams.get('f')}&code=${attacker.searchParams.get('code')}`);
    expect(res.headers.get('location')).toBe('/compte/connexion?lien=invalide#');
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('flux expiré chez Supabase (lien ouvert après 5 minutes) : adresse confirmée, pas de session, invitation à se connecter', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    await signup(gate, 'pkce@exemple.invalid');
    const res = await client(gate).req(gate.world.clickLink('pkce@exemple.invalid', { expired: true }));
    expect(res.headers.get('location')).toBe('/compte/connexion?confirme=1#');
    expect(res.headers.getSetCookie()).toEqual([]);
    expect(gate.world.byEmail('pkce@exemple.invalid')!.emailConfirmed).toBe(true);
  });

  it('nouvel envoi du lien : nouveau flux, l\'ancien lien ne sert plus', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    await signup(gate, 'pkce@exemple.invalid');
    const first = gate.world.lastMail.get('pkce@exemple.invalid')!.redirectTo;
    gate.world.recentMail.clear();
    expect((await client(gate).req('/api/account/resend', { body: { email: 'pkce@exemple.invalid' } })).status).toBe(202);
    expect(gate.world.lastMail.get('pkce@exemple.invalid')!.redirectTo).not.toBe(first);
    const res = await client(gate).req(gate.world.clickLink('pkce@exemple.invalid'));
    expect(res.headers.get('location')).toBe('/compte?confirme=1#');
  });

  it('récupération : lien → session → nouveau mot de passe ; autres sessions révoquées', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    const c = client(gate);
    expect((await c.req('/api/account/recover', { body: { email: a.email } })).status).toBe(202);
    expect([...gate.world.flowTable.rows.values()][0].kind).toBe('recovery');
    const res = await c.req(gate.world.clickLink(a.email));
    expect(res.headers.get('location')).toBe('/compte/nouveau-mot-de-passe#');
    expect((await c.req('/api/account/password', { body: { password: 'Nouveau-mot2passe-fictif' } })).status).toBe(200);
    expect(gate.world.calls.signOut).toEqual([{ scope: 'others' }]);
  });

  it('récupération expirée chez Supabase : vers « mot de passe oublié » avec message, aucune session', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    await client(gate).req('/api/account/recover', { body: { email: a.email } });
    const res = await client(gate).req(gate.world.clickLink(a.email, { expired: true }));
    expect(res.headers.get('location')).toBe('/compte/mot-de-passe-oublie?lien=expire#');
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it('erreur renvoyée par Supabase (lien déjà utilisé ou expiré) : flux retiré, message adapté, aucun échange', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    await client(gate).req('/api/account/recover', { body: { email: a.email } });
    const f = new URL(gate.world.lastMail.get(a.email)!.redirectTo).searchParams.get('f');
    const res = await client(gate).req(`/auth/confirm?f=${f}&error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid`);
    expect(res.headers.get('location')).toBe('/compte/mot-de-passe-oublie?lien=expire#');
    expect(gate.world.flowTable.rows.size).toBe(0);
    expect(gate.world.calls.exchange).toBe(0);
  });

  it('pas de redirection ouverte : paramètres de destination ignorés ; arrivée sans paramètre (ancien lien à fragment) : fragment effacé', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    await signup(gate, 'pkce@exemple.invalid');
    const callback = gate.world.clickLink('pkce@exemple.invalid');
    const res = await client(gate).req(`${callback}&next=https://evil.example/&redirect_to=https://evil.example/`);
    expect(res.headers.get('location')).toBe('/compte?confirme=1#');
    const bare = await client(gate).req('/auth/confirm');
    expect(bare.headers.get('location')).toBe('/compte/connexion?lien=invalide#');
  });

  it('mode supabase_test : un lien valide ouvre la session du compte, jamais l\'accès aux données', async () => {
    const gate = await startGate('supabase_test');
    const a = gate.world.add({ owner: true });
    const c = client(gate);
    await c.req('/api/account/recover', { body: { email: a.email } });
    expect((await c.req(gate.world.clickLink(a.email))).headers.get('location')).toBe('/compte/nouveau-mot-de-passe#');
    expect(await (await c.req('/api/account/me')).json()).toMatchObject({ authenticated: true, owner: true, appAccess: false });
    for (const p of ['/data/players/2026-27.json', '/data/forecast.json', '/data/lab/experiments.json']) expect((await c.req(p)).status).toBe(401);
  });

  it('rappels limités par adresse IP (30 par 10 minutes)', async () => {
    const gate = await startGate('supabase');
    let last = '';
    for (let i = 0; i < 31; i++) last = (await client(gate).req(`/auth/confirm?f=${'B'.repeat(43)}&code=code-forge-${i}`)).headers.get('location') ?? '';
    expect(last).toBe('/compte/connexion?lien=indisponible#');
  });
});

// ============================================
// AUDIT DE SÉCURITÉ AVANT BASCULE (PHASE 3.4)
// ============================================

describe('audit : identité et privilèges', () => {
  it('aucune revendication du jeton ni métadonnée du compte ne donne de droit : seul l\'uuid lu en base compte', async () => {
    const gate = await startGate('supabase');
    const pending = gate.world.add({ status: 'pending' });
    const member = gate.world.add();
    for (const a of [pending, member]) {
      const sessionId = randomUUID();
      gate.world.activeSessions.add(sessionId);
      // Jeton authentique (signé par le projet) portant des revendications de privilège fabriquées
      const token = await sign(a.id, sessionId, { extra: {
        email: 'proprietaire@exemple.invalid', owner: true, account_status: 'active',
        app_metadata: { role: 'owner', owner: true, provider: 'email' }, user_metadata: { role: 'owner', owner: true, account_status: 'active', is_owner: true },
      } });
      const cookie = `__Host-tv_at=${token}`;
      const me = await (await client(gate).req('/api/account/me', { cookie })).json();
      expect(me).toMatchObject({ owner: false, status: a.status, appAccess: a.status === 'active' });
      expect((await client(gate).req('/data/forecast.json', { cookie })).status).toBe(403);
      expect((await client(gate).req('/data/players/2026-27.json', { cookie })).status).toBe(a.status === 'active' ? 200 : 403);
    }
  });

  it('même adresse e-mail que le propriétaire dans le jeton, autre uuid : aucun droit', async () => {
    const gate = await startGate('supabase');
    const owner = gate.world.add({ owner: true });
    const other = gate.world.add({ status: 'pending' });
    const sessionId = randomUUID();
    gate.world.activeSessions.add(sessionId);
    const cookie = `__Host-tv_at=${await sign(other.id, sessionId, { extra: { email: owner.email } })}`;
    expect(await (await client(gate).req('/api/account/me', { cookie })).json()).toMatchObject({ owner: false, appAccess: false });
    expect((await client(gate).req('/data/forecast.json', { cookie })).status).toBe(403);
  });

  it('inscription et profil : champs de privilège envoyés par le client ignorés', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    const c = client(gate);
    const res = await c.req('/api/account/signup', { body: { email: 'ambitieux@exemple.invalid', password: PASSWORD, displayName: 'Ambitieux', owner: true, role: 'owner', account_status: 'active', status: 'active', appAccess: true } });
    expect(res.status).toBe(202);
    const created = gate.world.byEmail('ambitieux@exemple.invalid')!;
    expect(created).toMatchObject({ owner: false, status: 'pending', emailConfirmed: false });
    created.emailConfirmed = true;
    await c.login('ambitieux@exemple.invalid');
    const profile = await c.req('/api/account/profile', { body: { displayName: 'Ambitieux', owner: true, status: 'active', account_status: 'active', role: 'owner', userId: randomUUID() } });
    expect(await profile.json()).toMatchObject({ owner: false, status: 'pending', appAccess: false });
    expect(gate.world.byEmail('ambitieux@exemple.invalid')).toMatchObject({ owner: false, status: 'pending' });
    expect((await c.req('/data/players/2026-27.json')).status).toBe(403);
  });
});

describe('audit : matrice des ressources privées par identité (accès HTTP direct)', () => {
  const RESOURCES: { path: string; method?: 'POST'; kind: 'app' | 'data' | 'owner' | 'ai' | 'ownerAi' }[] = [
    { path: '/', kind: 'app' },
    { path: '/index.html', kind: 'app' },
    { path: '/data/players/2026-27.json', kind: 'data' },
    { path: '/api/ai/compare', method: 'POST', kind: 'ai' },
    { path: '/data/forecast.json', kind: 'owner' },
    { path: '/data/Forecast.json', kind: 'owner' },
    { path: '/data//forecast.json', kind: 'owner' },
    { path: '/data/%66orecast.json', kind: 'owner' },
    { path: '/data/forecast.json?x=1', kind: 'owner' },
    { path: '/data/lab/experiments.json', kind: 'owner' },
    { path: '/data/LAB/experiments.json', kind: 'owner' },
    { path: '/api/ai/betting-plan', method: 'POST', kind: 'ownerAi' },
    { path: '/api/ai/betting-news', method: 'POST', kind: 'ownerAi' },
    { path: '/api/AI/Betting-plan', method: 'POST', kind: 'ownerAi' },
  ];
  type Who = 'anonyme' | 'en attente' | 'non confirmé' | 'suspendu' | 'membre' | 'propriétaire' | 'session révoquée' | 'jeton forgé';
  /** Statut attendu : jamais 200 sur une ressource hors du droit de l'identité */
  const expected = (who: Who, kind: typeof RESOURCES[number]['kind']): number[] => {
    if (who === 'anonyme' || who === 'session révoquée' || who === 'jeton forgé') return kind === 'app' ? [302] : [401];
    // Propriétaire : servi ; une variante de casse n'existe simplement pas (404), elle n'est jamais un contournement
    if (who === 'propriétaire') return [200, 404];
    if (kind === 'owner' || kind === 'ownerAi') return [403];
    if (who === 'membre') return [200];
    return kind === 'app' ? [302] : [403];
  };

  it.each<Who>(['anonyme', 'en attente', 'non confirmé', 'suspendu', 'membre', 'propriétaire', 'session révoquée', 'jeton forgé'])('%s', async who => {
    const gate = await startGate('supabase');
    const c = client(gate);
    const account = who === 'en attente' ? gate.world.add({ status: 'pending' })
      : who === 'non confirmé' ? gate.world.add({ emailConfirmed: false })
        : who === 'suspendu' ? gate.world.add({ status: 'suspended' })
          : who === 'propriétaire' ? gate.world.add({ owner: true }) : gate.world.add();
    let cookie: string | undefined;
    if (who === 'jeton forgé') cookie = `__Host-tv_at=${await sign(gate.world.add({ owner: true }).id, randomUUID(), { key: attackerKey })}`;
    else if (who !== 'anonyme') {
      // Session réelle du service (le compte non confirmé ne peut pas se connecter : jeton émis directement)
      const tokens = await gate.world.issue(account.id);
      cookie = `__Host-tv_at=${tokens.accessToken}; __Host-tv_rt=${tokens.refreshToken}`;
      if (who === 'session révoquée') gate.world.activeSessions.clear();
    }
    for (const r of RESOURCES) {
      const res = await c.req(r.path, { ...(r.method ? { body: { matchIds: ['m1'] } } : {}), cookie: cookie ?? '', headers: { Accept: r.kind === 'app' ? 'text/html' : 'application/json' } });
      const body = await res.text();
      expect(expected(who, r.kind), `${who} ${r.method ?? 'GET'} ${r.path} → ${res.status}`).toContain(res.status);
      if (who === 'propriétaire' && !/[A-Z]/.test(r.path)) expect(res.status, `propriétaire ${r.path}`).toBe(200);
      if (res.status !== 200) {
        expect(body, `${who} ${r.path} : contenu servi malgré le refus`).not.toMatch(/Attaquant Fixture|APPLICATION PRIVÉE|"ok":true/);
        if (r.kind === 'app' && who !== 'anonyme' && who !== 'session révoquée' && who !== 'jeton forgé') expect(res.headers.get('location')).toBe('/compte');
      }
    }
  });

  it('chemin détourné (« .. ») : 400 pour le propriétaire, 403 pour un membre s\'il vise une ressource réservée ; jamais de contenu', async () => {
    const gate = await startGate('supabase');
    const member = client(gate);
    await member.login(gate.world.add().email);
    for (const p of ['/data/players/../forecast.json', '/data/players/%2e%2e/forecast.json', '/data/x/..%2fforecast.json', '/assets/../data/lab/experiments.json']) {
      const res = await fetch(`${gate.base}${p}`, { headers: { Cookie: member.jar.header() }, redirect: 'manual' });
      expect([400, 403, 404], `${p} → ${res.status}`).toContain(res.status);
      expect(await res.text()).not.toContain('Attaquant Fixture');
    }
  });
});

describe('audit : changement de mot de passe', () => {
  it('session ouverte par mot de passe : changement refusé (403), aucun appel au service ; le lien d\'e-mail reste la seule voie', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    const c = client(gate);
    await c.login(a.email);
    const res = await c.req('/api/account/password', { body: { password: 'Nouveau-mot2passe-fictif' } });
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe('recovery_required');
    expect(gate.world.calls.updatePassword).toBe(0);
    expect(gate.world.calls.signOut).toEqual([]);
    // La session reste valide : seul le changement de mot de passe est refusé
    expect((await c.req('/data/players/2026-27.json')).status).toBe(200);
  });

  it('session ouverte par un lien de confirmation en flux PKCE (« email/signup ») : changement refusé', async () => {
    const gate = await startGate('supabase', { signupOpen: true });
    const c = client(gate);
    await c.req('/api/account/signup', { body: { email: 'nouveau@exemple.invalid', password: PASSWORD } });
    await c.req(gate.world.clickLink('nouveau@exemple.invalid'));
    expect((await c.req('/api/account/password', { body: { password: 'Nouveau-mot2passe-fictif' } })).status).toBe(403);
    expect(gate.world.calls.updatePassword).toBe(0);
  });

  it('lien de récupération ouvert depuis plus de 15 minutes : changement refusé, même après un rafraîchissement du jeton', async () => {
    let offset = 0;
    const gate = await startGate('supabase', { now: () => Date.now() + offset });
    const a = gate.world.add();
    const c = client(gate);
    await c.req('/api/account/recover', { body: { email: a.email } });
    await c.req(gate.world.clickLink(a.email));
    offset = 14 * 60_000;
    expect((await c.req('/api/account/password', { body: { password: 'court' } })).status).toBe(400);
    offset = 16 * 60_000;
    expect((await c.req('/api/account/password', { body: { password: 'Nouveau-mot2passe-fictif' } })).status).toBe(403);
    await c.expireAccess();
    expect((await c.req('/api/account/password', { body: { password: 'Nouveau-mot2passe-fictif' } })).status).toBe(403);
    expect(gate.world.calls.updatePassword).toBe(0);
  });

  it('date d\'authentification absente, nulle ou future dans le jeton : refusé', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    for (const amr of [[], [{ method: 'recovery', timestamp: 0 }], [{ method: 'recovery', timestamp: nowS() + 3600 }], [{ method: 'RECOVERY', timestamp: nowS() }]] as Amr[]) {
      const sessionId = randomUUID();
      gate.world.activeSessions.add(sessionId);
      const cookie = `__Host-tv_at=${await sign(a.id, sessionId, { amr })}`;
      expect((await client(gate).req('/api/account/password', { body: { password: 'Nouveau-mot2passe-fictif' }, cookie })).status).toBe(403);
    }
    expect(gate.world.calls.updatePassword).toBe(0);
  });

  it('révocation des autres sessions non confirmée par le service : second essai, puis réponse qui le dit', async () => {
    const gate = await startGate('supabase');
    const a = gate.world.add();
    const c = client(gate);
    await c.req('/api/account/recover', { body: { email: a.email } });
    await c.req(gate.world.clickLink(a.email));
    gate.world.signOutOthersFails = true;
    const res = await c.req('/api/account/password', { body: { password: 'Nouveau-mot2passe-fictif' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'password_updated', otherSessionsRevoked: false });
    expect(gate.world.calls.signOut).toEqual([{ scope: 'others' }, { scope: 'others' }]);
  });
});

describe('audit : panne des clés de vérification (JWKS injoignable)', () => {
  it('accès refusé pendant la panne, cookies conservés, session intacte au retour du service', async () => {
    let down = false;
    const gate = await startGate('supabase', { keysDown: () => down });
    const c = client(gate);
    await c.login(gate.world.add().email);
    down = true;
    const during = await c.req('/data/players/2026-27.json');
    expect(during.status).toBe(401);
    expect(during.headers.getSetCookie()).toEqual([]);
    expect(await during.text()).not.toContain('Attaquant Fixture');
    down = false;
    expect((await c.req('/data/players/2026-27.json')).status).toBe(200);
  });

  it('panne au moment du rafraîchissement : nouveaux cookies posés (rotation déjà faite), accès refusé, puis rétabli', async () => {
    // Clés injoignables à partir de la deuxième vérification d'une requête (la première reconnaît le jeton expiré)
    let verifications = -1000;
    const gate = await startGate('supabase', { keysDown: () => verifications++ > 0 });
    const c = client(gate);
    await c.login(gate.world.add().email);
    await c.expireAccess();
    const rtBefore = c.jar.cookies.get('__Host-tv_rt');
    verifications = 0;
    const res = await c.req('/data/players/2026-27.json');
    expect(res.status).toBe(401);
    expect(c.jar.cookies.get('__Host-tv_rt')).toBeDefined();
    expect(c.jar.cookies.get('__Host-tv_rt')).not.toBe(rtBefore);
    verifications = -1000;
    expect((await c.req('/data/players/2026-27.json')).status).toBe(200);
  });
});
