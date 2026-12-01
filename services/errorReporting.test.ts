import { describe, expect, it, vi } from 'vitest';
import { CLIENT_ERRORS_ENDPOINT, ErrorReporter, errorPayload, installErrorReporting } from './errorReporting';

describe('errorPayload', () => {
  it('erreur : type, message, pile, chemin sans paramètres ni fragment', () => {
    const e = new TypeError('x is undefined');
    expect(errorPayload('error', e, '/equipes?saison=2025#partage=abc')).toMatchObject({ kind: 'error', message: 'TypeError: x is undefined', path: '/equipes', stack: e.stack });
  });

  it('message de secours, chaîne ; erreurs opaques ou vides ignorées ; longueurs bornées', () => {
    expect(errorPayload('error', undefined, '/', 'Uncaught ReferenceError: y')?.message).toBe('Uncaught ReferenceError: y');
    expect(errorPayload('unhandledrejection', 'refus', '/')?.message).toBe('refus');
    expect(errorPayload('error', undefined, '/', 'Script error.')).toBeNull();
    expect(errorPayload('unhandledrejection', { code: 1 }, '/')).toBeNull();
    expect(errorPayload('error', 'x'.repeat(900), '/')?.message.length).toBe(500);
  });
});

describe('ErrorReporter', () => {
  it('un rapport par message, cinq par page au plus ; un envoi en échec ne lève pas', () => {
    const send = vi.fn();
    const r = new ErrorReporter(send, 5);
    const p = (m: string) => errorPayload('error', m, '/');
    expect(r.report(p('a'))).toBe(true);
    expect(r.report(p('a'))).toBe(false);
    ['b', 'c', 'd', 'e', 'f', 'g'].forEach(m => r.report(p(m)));
    expect(send).toHaveBeenCalledTimes(5);
    expect(new ErrorReporter(() => { throw new Error('réseau'); }).report(p('z'))).toBe(true);
  });
});

describe('installErrorReporting', () => {
  /** Fenêtre minimale : événements, adresse, fetch d'origine */
  function fakeWindow() {
    const target = new EventTarget();
    const fetch = vi.fn(async () => new Response(null, { status: 204 }));
    return { win: Object.assign(target, { location: { pathname: '/joueurs' }, fetch }) as unknown as Window, fetch };
  }

  it('désactivé hors build de production', () => {
    const { win, fetch } = fakeWindow();
    expect(installErrorReporting(win, false)).toBeNull();
    win.dispatchEvent(Object.assign(new Event('error'), { error: new Error('x') }));
    expect(fetch).not.toHaveBeenCalled();
  });

  it('exception et rejet non traités : envoyés en même origine, avec keepalive', () => {
    const { win, fetch } = fakeWindow();
    installErrorReporting(win, true);
    win.dispatchEvent(Object.assign(new Event('error'), { error: new RangeError('trop loin'), message: 'Uncaught RangeError' }));
    win.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new Error('promesse') }));
    expect(fetch).toHaveBeenCalledTimes(2);
    const calls = fetch.mock.calls as unknown as [string, RequestInit][];
    const [url, init] = calls[0];
    expect(url).toBe(CLIENT_ERRORS_ENDPOINT);
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin', keepalive: true });
    expect(JSON.parse(String(init.body))).toMatchObject({ kind: 'error', message: 'RangeError: trop loin', path: '/joueurs' });
    expect(JSON.parse(String(calls[1][1].body))).toMatchObject({ kind: 'unhandledrejection', message: 'Error: promesse' });
  });
});
