import { describe, expect, it } from 'vitest';
import type { TransportRequest } from '@sentry/core';
import { createMonitor, disabledMonitor, scrubEvent, stackParser } from './monitoring';

const DSN = 'https://clefpubliquefictive@o1.ingest.de.sentry.io/4500000000000001';

/** Envoi simulé : enveloppes Sentry capturées, sans réseau */
function capture() {
  const sent: { url: string; body: string }[] = [];
  const makeRequest = async (url: string, request: TransportRequest) => {
    sent.push({ url, body: typeof request.body === 'string' ? request.body : Buffer.from(request.body).toString('utf8') });
    return { statusCode: 200 };
  };
  /** Événements (JSON) contenus dans les enveloppes envoyées */
  const events = () => sent.flatMap(s => s.body.split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(e => e && e.event_id && e.exception));
  return { sent, makeRequest, events };
}

describe('suivi des erreurs désactivé (sans SENTRY_DSN)', () => {
  it('aucun effet, aucune erreur', async () => {
    const monitor = createMonitor(null);
    expect(monitor).toBe(disabledMonitor);
    expect(monitor.enabled).toBe(false);
    monitor.captureException(new Error('x'));
    monitor.captureClientError({ kind: 'error', message: 'y' });
    await expect(monitor.flush()).resolves.toBeUndefined();
  });
});

describe('suivi des erreurs actif (transport simulé)', () => {
  it('erreur serveur : type, message, pile, environnement, version ; envoyée à l\'hôte du DSN', async () => {
    const c = capture();
    const monitor = createMonitor({ dsn: DSN, environment: 'staging', release: 'abc123' }, { makeRequest: c.makeRequest, log: () => {} });
    expect(monitor.enabled).toBe(true);
    monitor.captureException(new TypeError('lecture impossible'), { route: 'gate' });
    await monitor.flush(2000);
    expect(c.sent[0].url).toMatch(/^https:\/\/o1\.ingest\.de\.sentry\.io\/api\/4500000000000001\/envelope\//);
    const [event] = c.events();
    expect(event.environment).toBe('staging');
    expect(event.release).toBe('abc123');
    expect(event.exception.values[0]).toMatchObject({ type: 'TypeError', value: 'lecture impossible' });
    expect(event.exception.values[0].stacktrace.frames.length).toBeGreaterThan(0);
    expect(event.tags).toMatchObject({ source: 'server', route: 'gate' });
  });

  it('jamais de requête, utilisateur, nom de serveur ni fil d\'événements', async () => {
    const c = capture();
    const monitor = createMonitor({ dsn: DSN, environment: 'production' }, { makeRequest: c.makeRequest, log: () => {} });
    monitor.captureException(new Error('boum'));
    await monitor.flush(2000);
    const [event] = c.events();
    expect(event.request).toBeUndefined();
    expect(event.user).toBeUndefined();
    expect(event.server_name).toBeUndefined();
    expect(event.breadcrumbs).toBeUndefined();
    expect(scrubEvent({ request: { url: 'x', cookies: { a: 'b' } }, user: { id: '1' }, server_name: 'web.1', extra: { joueur: 'X' }, contexts: { runtime: { name: 'node' }, os: { name: 'linux' } } }))
      .toEqual({ contexts: { runtime: { name: 'node' } } });
  });

  it('message masqué avant l\'envoi : ni e-mail, ni jeton, ni clé', () => {
    const event = scrubEvent({
      message: 'échec pour joueur@exemple.test',
      exception: { values: [{ type: 'Error', value: 'refus Bearer abcdefghijklmnop clé sk_test_abcdefghij' }] },
    });
    expect(event.message).toBe('échec pour [e-mail]');
    expect(event.exception?.values?.[0].value).toBe('refus Bearer [masqué] clé [clé]');
  });

  it('erreur du navigateur : étiquetée, pile Chromium et Firefox lue, adresses sans origine', async () => {
    const c = capture();
    const monitor = createMonitor({ dsn: DSN, environment: 'production' }, { makeRequest: c.makeRequest, log: () => {} });
    monitor.captureClientError({
      kind: 'unhandledrejection', message: 'TypeError: x is undefined', path: '/',
      stack: 'TypeError: x is undefined\n    at render (https://app.exemple.invalid/assets/index-abc.js:1:2345)\nfoo@https://app.exemple.invalid/assets/index-abc.js:3:4',
    });
    await monitor.flush(2000);
    const [event] = c.events();
    expect(event.tags).toMatchObject({ source: 'browser', kind: 'unhandledrejection', path: '/' });
    const files = event.exception.values[0].stacktrace.frames.map((f: { filename: string }) => f.filename);
    expect(files).toContain('/assets/index-abc.js');
    expect(JSON.stringify(event)).not.toContain('app.exemple.invalid');
  });

  it('panne de l\'envoi (réseau, 4xx/5xx) : aucune exception, un seul avertissement', async () => {
    const logs: string[] = [];
    const failing = createMonitor({ dsn: DSN, environment: 'production' }, { makeRequest: async () => { throw new Error('réseau coupé'); }, log: m => logs.push(m) });
    failing.captureException(new Error('a'));
    failing.captureException(new Error('b'));
    await expect(failing.flush(2000)).resolves.toBeUndefined();
    const refused = createMonitor({ dsn: DSN, environment: 'production' }, { makeRequest: async () => ({ statusCode: 403 }), log: m => logs.push(m) });
    refused.captureException(new Error('c'));
    await refused.flush(2000);
    expect(logs.filter(l => /envoi impossible/.test(l)).length).toBe(2);
  });

  it('valeur non erreur (chaîne, objet) : capturée sans lever', async () => {
    const c = capture();
    const monitor = createMonitor({ dsn: DSN, environment: 'production' }, { makeRequest: c.makeRequest, log: () => {} });
    expect(() => { monitor.captureException('texte'); monitor.captureException({ code: 42 }); monitor.captureException(undefined); }).not.toThrow();
    await monitor.flush(2000);
    expect(c.sent.length).toBeGreaterThan(0);
  });
});

describe('lecture des piles', () => {
  it('Node, Chromium et Firefox', () => {
    const frames = stackParser('Error: x\n    at Object.handle (/app/dist-server/production.js:10:5)\n    at /app/node_modules/postgres/src/index.js:3:1\nf@https://h.invalid/assets/a.js:1:2');
    const byFile = Object.fromEntries(frames.map(f => [f.filename, f]));
    expect(byFile['/app/dist-server/production.js']).toMatchObject({ function: 'Object.handle', lineno: 10, colno: 5, in_app: true });
    expect(byFile['/app/node_modules/postgres/src/index.js'].in_app).toBe(false);
    expect(byFile['/assets/a.js']).toMatchObject({ function: 'f', lineno: 1, colno: 2 });
  });
});
