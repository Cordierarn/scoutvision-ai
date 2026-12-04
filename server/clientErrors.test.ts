import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { CLIENT_ERRORS_PATH, clientErrorsMiddleware, parseClientError } from './clientErrors';
import type { ClientErrorReport, Monitor } from './monitoring';

describe('parseClientError', () => {
  it('rapport valide : chemin réduit (ni paramètres ni fragment)', () => {
    expect(parseClientError({ kind: 'error', message: ' TypeError: x ', stack: 'at a (b:1:2)', path: '/joueurs?x=1#partage=abc' }))
      .toEqual({ kind: 'error', message: 'TypeError: x', stack: 'at a (b:1:2)', path: '/joueurs' });
  });

  it.each([
    null, [], 'texte', { kind: 'autre', message: 'x' }, { kind: 'error' }, { kind: 'error', message: '' },
    { kind: 'error', message: 'x'.repeat(501) }, { kind: 'error', message: 'x', stack: 3 }, { kind: 'error', message: 'x', path: 'https://ailleurs.invalid/' },
  ])('rapport invalide refusé (%#)', body => {
    expect(parseClientError(body)).toBeNull();
  });
});

describe('POST /api/client-errors (serveur HTTP réel)', () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>(resolve => (server ? server.close(() => resolve()) : resolve())));

  async function start(limit = 20) {
    const received: ClientErrorReport[] = [];
    const logs: string[] = [];
    const monitor: Monitor = { enabled: true, captureException() {}, captureClientError: r => { received.push(r); }, async flush() {} };
    const middleware = clientErrorsMiddleware({ monitor, log: m => logs.push(m), rateLimit: { limit, windowMs: 60_000 } });
    server = createServer((req, res) => { void middleware(req, res, () => { res.statusCode = 404; res.end('next'); }); });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
    const post = (body: string, type = 'application/json') => fetch(`${base}${CLIENT_ERRORS_PATH}`, { method: 'POST', headers: { 'Content-Type': type }, body });
    return { base, post, received, logs };
  }

  it('204 sans contenu, transmis au suivi, une ligne de journal', async () => {
    const { post, received, logs } = await start();
    const res = await post(JSON.stringify({ kind: 'error', message: 'TypeError: boum', path: '/' }));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    expect(received).toEqual([{ kind: 'error', message: 'TypeError: boum', path: '/' }]);
    expect(JSON.parse(logs[0])).toEqual({ level: 'warn', event: 'client.error', kind: 'error', path: '/', message: 'TypeError: boum' });
  });

  it('journal : une seule ligne, sans adresse e-mail ni jeton (message fourni par le navigateur)', async () => {
    const { post, logs } = await start();
    const message = 'Erreur\n{"level":"info","event":"faux"} pour joueur@exemple.test avec Bearer abcdefghijklmnop';
    expect((await post(JSON.stringify({ kind: 'error', message, path: '/' }))).status).toBe(204);
    expect(logs).toHaveLength(1);
    expect(logs[0]).not.toMatch(/\n/);
    const line = JSON.parse(logs[0]);
    expect(line.event).toBe('client.error');
    expect(line.message).not.toMatch(/joueur@exemple\.test|abcdefghijklmnop/);
    expect(line.message).toContain('[e-mail]');
  });

  it('405, 415, 400, 413 ; autres chemins passés au suivant', async () => {
    const { base, post, received } = await start();
    expect((await fetch(`${base}${CLIENT_ERRORS_PATH}`)).status).toBe(405);
    expect((await post('{}', 'text/plain')).status).toBe(415);
    expect((await post('{pas du json')).status).toBe(400);
    expect((await post(JSON.stringify({ kind: 'error' }))).status).toBe(400);
    expect((await post(JSON.stringify({ kind: 'error', message: 'x', stack: 'y'.repeat(9000) }))).status).toBe(413);
    expect(await (await fetch(`${base}/api/autre`)).text()).toBe('next');
    expect(received).toEqual([]);
  });

  it('débit limité par client', async () => {
    const { post } = await start(2);
    const body = JSON.stringify({ kind: 'error', message: 'x' });
    expect([(await post(body)).status, (await post(body)).status, (await post(body)).status]).toEqual([204, 204, 429]);
  });
});
