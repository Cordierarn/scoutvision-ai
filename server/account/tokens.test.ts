import { SignJWT, exportJWK, generateKeyPair, type JWK } from 'jose';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TokenError, createTokenVerifier } from './tokens';

const ISSUER = 'https://projet-fictif.supabase.invalid/auth/v1';
const USER = '0f8e3c52-9a1b-4c7d-8e2f-1a2b3c4d5e6f';
const SESSION = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const NOW = Date.parse('2026-12-02T10:00:00Z');

let privateKey: CryptoKey;
let publicJwk: JWK;
let attackerKey: CryptoKey;

beforeAll(async () => {
  const pair = await generateKeyPair('ES256', { extractable: true });
  privateKey = pair.privateKey as CryptoKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: 'cle-1', alg: 'ES256', use: 'sig' };
  attackerKey = (await generateKeyPair('ES256')).privateKey as CryptoKey;
});

const claims = (over: Record<string, unknown> = {}) => ({
  sub: USER, session_id: SESSION, role: 'authenticated', aud: 'authenticated', iss: ISSUER, email: 'scout@exemple.invalid', is_anonymous: false, aal: 'aal1', ...over,
});

async function sign(over: Record<string, unknown> = {}, opts: { key?: CryptoKey | Uint8Array; alg?: string; kid?: string; exp?: number; iat?: number } = {}) {
  const now = Math.floor(NOW / 1000);
  return new SignJWT(claims(over))
    .setProtectedHeader({ alg: opts.alg ?? 'ES256', kid: opts.kid ?? 'cle-1', typ: 'JWT' })
    .setIssuedAt(opts.iat ?? now - 60)
    .setExpirationTime(opts.exp ?? now + 3600)
    .sign(opts.key ?? privateKey);
}

const verifier = (extra: Partial<Parameters<typeof createTokenVerifier>[0]> = {}) =>
  createTokenVerifier({ issuer: ISSUER, jwks: { keys: [publicJwk] }, now: () => NOW, ...extra });

const reason = async (p: Promise<unknown>) => { try { await p; return 'accepté'; } catch (e) { return e instanceof TokenError ? e.reason : 'autre erreur'; } };

describe('vérification des jetons d\'accès Supabase', () => {
  it('jeton valide : identité, session, adresse', async () => {
    expect(await verifier()(await sign())).toMatchObject({ userId: USER, sessionId: SESSION, email: 'scout@exemple.invalid', aal: 'aal1' });
  });

  it('jeton expiré : « expired » (rafraîchissement possible)', async () => {
    const now = Math.floor(NOW / 1000);
    expect(await reason(verifier()(await sign({}, { iat: now - 7200, exp: now - 3600 })))).toBe('expired');
  });

  it.each([
    ['autre émetteur', { iss: 'https://autre-projet.supabase.invalid/auth/v1' }],
    ['autre audience', { aud: 'service' }],
    ['rôle anon', { role: 'anon' }],
    ['rôle service_role', { role: 'service_role' }],
    ['session anonyme', { is_anonymous: true }],
    ['sub non uuid', { sub: 'admin' }],
    ['session_id absent', { session_id: undefined }],
    ['session_id non uuid', { session_id: '1' }],
  ])('refusé : %s', async (_l, over) => {
    expect(await reason(verifier()(await sign(over as Record<string, unknown>)))).toBe('invalid');
  });

  it('signature d\'une autre clé (jeton forgé) : refusé', async () => {
    expect(await reason(verifier()(await sign({}, { key: attackerKey })))).toBe('invalid');
  });

  it('contenu modifié après signature (cookie altéré) : refusé', async () => {
    const [h, , s] = (await sign()).split('.');
    const forged = Buffer.from(JSON.stringify({ ...claims({ sub: '11111111-2222-4333-8444-555555555555' }), exp: Math.floor(NOW / 1000) + 3600, iat: Math.floor(NOW / 1000) })).toString('base64url');
    expect(await reason(verifier()(`${h}.${forged}.${s}`))).toBe('invalid');
  });

  it('alg « none » : refusé', async () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const body = Buffer.from(JSON.stringify({ ...claims(), exp: Math.floor(NOW / 1000) + 3600, iat: Math.floor(NOW / 1000) })).toString('base64url');
    expect(await reason(verifier()(`${header}.${body}.`))).toBe('invalid');
  });

  it('confusion d\'algorithme (HS256 signé avec la clé publique) : refusé sans secret configuré', async () => {
    const confused = await sign({}, { alg: 'HS256', key: new TextEncoder().encode(JSON.stringify(publicJwk)) });
    expect(await reason(verifier()(confused))).toBe('invalid');
  });

  it('HS256 : accepté seulement avec le secret configuré ; mauvais secret refusé', async () => {
    const secret = 'secret-hs256-fictif-de-trente-deux-octets-au-moins';
    const token = await sign({}, { alg: 'HS256', key: new TextEncoder().encode(secret) });
    const withSecret = createTokenVerifier({ issuer: ISSUER, jwtSecret: secret, now: () => NOW });
    expect((await withSecret(token)).userId).toBe(USER);
    const wrong = createTokenVerifier({ issuer: ISSUER, jwtSecret: 'un-autre-secret-fictif-de-trente-deux-octets', now: () => NOW });
    expect(await reason(wrong(token))).toBe('invalid');
  });

  it.each(['', 'abc', 'a.b', 'a.b.c.d', 'x'.repeat(9000), '%%%.%%%.%%%'])('chaîne malformée refusée (%#)', async token => {
    expect(await reason(verifier()(token))).toBe('invalid');
  });

  it('clé inconnue (kid absent du jeu de clés) : « invalid », jamais « unavailable »', async () => {
    expect(await reason(verifier()(await sign({}, { kid: 'cle-inconnue' })))).toBe('invalid');
  });

  it('méthodes d\'authentification (amr) : objets { method, timestamp } ou chaînes ; valeurs étrangères ignorées', async () => {
    const t = Math.floor(NOW / 1000) - 30;
    expect((await verifier()(await sign({ amr: [{ method: 'recovery', timestamp: t }, 'password', { method: 7 }, null, { method: 'otp', timestamp: 'hier' }] }))).amr)
      .toEqual([{ method: 'recovery', timestamp: t }, { method: 'password', timestamp: 0 }, { method: 'otp', timestamp: 0 }]);
    expect((await verifier()(await sign({ amr: 'recovery' }))).amr).toEqual([]);
    expect((await verifier()(await sign())).amr).toEqual([]);
  });

  it('aucune clé configurée : erreur de construction', () => {
    expect(() => createTokenVerifier({ issuer: ISSUER })).toThrow(/aucune clé/);
  });
});

describe('clés publiques du projet injoignables (JWKS distant)', () => {
  let server: Server;
  let status = 200;
  let base = '';
  beforeAll(async () => {
    server = createServer((_req, res) => {
      res.statusCode = status;
      res.setHeader('Content-Type', 'application/json');
      res.end(status === 200 ? JSON.stringify({ keys: [publicJwk] }) : '{"message":"panne"}');
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>(r => server.close(() => r())));

  it('service en erreur (500) : « unavailable » pour un jeton pourtant valide ; rétabli : accepté', async () => {
    const token = await sign();
    status = 500;
    expect(await reason(createTokenVerifier({ issuer: ISSUER, jwksUrl: `${base}/jwks.json`, now: () => NOW })(token))).toBe('unavailable');
    status = 200;
    expect((await createTokenVerifier({ issuer: ISSUER, jwksUrl: `${base}/jwks.json`, now: () => NOW })(token)).userId).toBe(USER);
  });

  it('service injoignable (connexion refusée) : « unavailable »', async () => {
    const closed = createServer();
    await new Promise<void>(r => closed.listen(0, '127.0.0.1', r));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>(r => closed.close(() => r()));
    expect(await reason(createTokenVerifier({ issuer: ISSUER, jwksUrl: `http://127.0.0.1:${port}/jwks.json`, now: () => NOW })(await sign()))).toBe('unavailable');
  });

  it('clés jointes : un jeton forgé reste « invalid » et un jeton expiré « expired »', async () => {
    status = 200;
    const verify = createTokenVerifier({ issuer: ISSUER, jwksUrl: `${base}/jwks.json`, now: () => NOW });
    const now = Math.floor(NOW / 1000);
    expect(await reason(verify(await sign({}, { key: attackerKey })))).toBe('invalid');
    expect(await reason(verify(await sign({}, { iat: now - 7200, exp: now - 3600 })))).toBe('expired');
  });
});
