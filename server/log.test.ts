import { describe, expect, it } from 'vitest';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { errorFields, formatLog, redact, requestIdFor } from './log';
import { createPrivateServer } from './privateServer';

const req = (headers: Record<string, string>) => ({ headers } as unknown as IncomingMessage);

describe('identifiant de requête', () => {
  it('repris du proxy de confiance s\'il est bien formé, sinon UUID neuf', () => {
    expect(requestIdFor(req({ 'x-request-id': 'b1c2d3e4-0000-4000-8000-000000000001' }), true)).toBe('b1c2d3e4-0000-4000-8000-000000000001');
    for (const bad of ['court', 'a b c d e f g h', 'x'.repeat(200), 'abc\ndefghij', '<script>xx</script>']) {
      expect(requestIdFor(req({ 'x-request-id': bad }), true)).toMatch(/^[0-9a-f-]{36}$/);
    }
    // Sans proxy de confiance, un en-tête du client n'est jamais repris
    expect(requestIdFor(req({ 'x-request-id': 'b1c2d3e4-0000-4000-8000-000000000001' }), false)).not.toBe('b1c2d3e4-0000-4000-8000-000000000001');
  });
});

describe('masquage', () => {
  it('une seule ligne, bornée', () => {
    expect(redact('a\nb\r\nc\u2028d')).toBe('a b c d');
    expect(redact('x'.repeat(600))).toHaveLength(501);
  });

  it('e-mails, jetons, clés, cookies, URL de base et paramètres sensibles', () => {
    const cases: Array<[string, string]> = [
      ['pour joueur@exemple.test', 'pour [e-mail]'],
      ['jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlZmljdGl2ZQ', 'jwt [jeton]'],
      ['Authorization: Bearer abcdefghijklmnop', 'Authorization: Bearer [masqué]'],
      ['clé sk_test_abcdefghij et rk_live_abcdefghij', 'clé [clé] et [clé]'],
      ['secret whsec_abcdefghij', 'secret [clé]'],
      ['supabase sb_secret_abcdefghij', 'supabase [clé]'],
      ['anthropic sk-ant-abcdefghij', 'anthropic [clé]'],
      ['cookie __Host-tv_at=abc.def; Path=/', 'cookie __Host-tv_at=[masqué]; Path=/'],
      ['échec postgres://u:motdepasse@hote:5432/base', 'échec [url-base]'],
      ['/auth/confirm?f=abcdef&x=1', '/auth/confirm?f=[masqué]&x=1'],
      ['/api?code=123&token_hash=zz', '/api?code=[masqué]&token_hash=[masqué]'],
    ];
    for (const [input, expected] of cases) expect(redact(input)).toBe(expected);
  });

  it('texte ordinaire inchangé (piles d\'appels, chemins)', () => {
    const line = 'at handle (/app/dist-server/production.js:12:34) GET /features 200';
    expect(redact(line)).toBe(line);
  });
});

describe('ligne JSON', () => {
  it('niveau, événement, champs masqués, champs absents omis', () => {
    const line = JSON.parse(formatLog('error', 'http.unhandled_error', { request_id: 'r-12345678', path: '/x', message: 'pour joueur@exemple.test', vide: undefined, n: 3 }));
    expect(line).toEqual({ level: 'error', event: 'http.unhandled_error', request_id: 'r-12345678', path: '/x', message: 'pour [e-mail]', n: 3 });
  });

  it('exception : nom, message, pile réduite et masquée', () => {
    const e = new Error('refus pour joueur@exemple.test');
    const f = errorFields(e);
    expect(f.error).toBe('Error');
    expect(JSON.parse(formatLog('error', 'x', f)).message).toBe('refus pour [e-mail]');
    expect(String(f.stack)).not.toMatch(/\n/);
  });
});

describe('garde d\'accès : identifiant de requête et journal d\'erreur', () => {
  it('X-Request-Id sur chaque réponse ; /healthz GET seulement ; erreur non interceptée en JSON masqué, sans paramètres', async () => {
    const logs: string[] = [];
    const gate = createPrivateServer({
      mode: 'production', auth: null, dataDir: '/inexistant', secureCookies: true, trustProxy: true, hsts: false, cdn: 'proxy',
      log: m => logs.push(m),
      readiness: () => { throw new Error('panne pour joueur@exemple.test'); },
    });
    const server = createServer((rq, rs) => { void gate(rq, rs); });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const health = await fetch(`${base}/healthz`, { headers: { 'X-Request-Id': 'heroku-0000-0000-0001' } });
      expect(health.headers.get('x-request-id')).toBe('heroku-0000-0000-0001');
      expect(health.headers.get('cache-control')).toBe('no-store');
      const post = await fetch(`${base}/healthz`, { method: 'POST' });
      expect(post.status).toBe(405);
      expect(post.headers.get('allow')).toBe('GET, HEAD');
      const failed = await fetch(`${base}/readyz?f=secret-du-lien`, { headers: { 'X-Request-Id': 'heroku-0000-0000-0002' } });
      expect(failed.status).toBe(500);
      expect(await failed.json()).toEqual({ error: 'Erreur serveur.' });
    } finally {
      server.close();
    }
    expect(logs).toHaveLength(1);
    expect(JSON.parse(logs[0])).toEqual({
      level: 'error', event: 'http.unhandled_error', request_id: 'heroku-0000-0000-0002', method: 'GET', path: '/readyz', error: 'Error', message: 'panne pour [e-mail]',
    });
  });
});
