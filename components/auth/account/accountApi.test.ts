import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountApi, accountPlan, errorOf } from './accountApi';

type Call = { url: string; init: RequestInit };
function mockFetch(respond: (url: string) => { status: number; body?: unknown } | Error) {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const r = respond(url);
    if (r instanceof Error) throw r;
    return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => { if (r.body === undefined) throw new Error('vide'); return r.body; } };
  });
  return calls;
}
afterEach(() => { vi.unstubAllGlobals(); });

describe('appels du navigateur aux parcours de compte', () => {
  it('même origine, sans cache ; le corps ne porte que la saisie, jamais un identifiant de compte, une offre ou un prix', async () => {
    const calls = mockFetch(() => ({ status: 200, body: {} }));
    await accountApi.login('elian.marchetti@exemple.test', 'mot-de-passe-fictif');
    await accountApi.profile('Élian Marchetti');
    await accountApi.logout('global');
    await accountApi.billingCheckout();
    await accountApi.billingPortal();
    await accountApi.billingSync();
    await accountApi.billingStatus();
    await accountApi.me();
    expect(calls.map(c => `${c.init.method} ${c.url}`)).toEqual([
      'POST /api/account/login', 'POST /api/account/profile', 'POST /api/account/logout', 'POST /api/billing/checkout',
      'POST /api/billing/portal', 'POST /api/billing/sync', 'GET /api/billing/status', 'GET /api/account/me',
    ]);
    for (const c of calls) {
      expect(c.url.startsWith('/api/')).toBe(true);
      expect(c.init.credentials).toBe('same-origin');
      expect(c.init.cache).toBe('no-store');
    }
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ email: 'elian.marchetti@exemple.test', password: 'mot-de-passe-fictif' });
    expect(JSON.parse(String(calls[1].init.body))).toEqual({ displayName: 'Élian Marchetti' });
    expect(JSON.parse(String(calls[2].init.body))).toEqual({ scope: 'global' });
    // Facturation : aucune demande ne porte de corps (ni prix, ni offre, ni compte) ; le serveur ne lit que la session
    for (const c of calls.slice(3)) expect(c.init.body).toBeUndefined();
  });

  it('message du serveur repris tel quel ; réseau coupé : message de repli, aucune exception', async () => {
    mockFetch(url => (url.endsWith('/login') ? { status: 401, body: { error: 'Adresse e-mail ou mot de passe incorrect.', code: 'invalid_credentials' } } : new Error('réseau')));
    const refused = await accountApi.login('elian.marchetti@exemple.test', 'x');
    expect(refused).toMatchObject({ ok: false, status: 401 });
    expect(errorOf(refused, 'repli')).toBe('Adresse e-mail ou mot de passe incorrect.');
    const offline = await accountApi.me();
    expect(offline).toMatchObject({ ok: false, status: 0 });
    expect(errorOf(offline, 'repli')).toBe('Connexion au serveur impossible. Vérifiez votre réseau et réessayez.');
  });

  it('réponse sans corps : erreur avec le texte de repli', async () => {
    mockFetch(() => ({ status: 500 }));
    const r = await accountApi.recover('elian.marchetti@exemple.test');
    expect(r.ok).toBe(false);
    expect(errorOf(r, 'Envoi impossible pour le moment.')).toBe('Envoi impossible pour le moment.');
  });

  it('offre du compte : lue dans la session ; absente si la session est refusée, illisible ou hors ligne', async () => {
    mockFetch(() => ({ status: 200, body: { entitlements: { plan: 'pro', label: 'Pro', features: {}, data: { seasons: null, competitions: null }, quotas: [], upgrade: {} } } }));
    expect(await accountPlan()).toMatchObject({ plan: 'pro', label: 'Pro' });
    mockFetch(() => ({ status: 401, body: {} }));
    expect(await accountPlan()).toBeNull();
    mockFetch(() => ({ status: 200, body: { entitlements: 'pro' } }));
    expect(await accountPlan()).toBeNull();
    mockFetch(() => new Error('réseau'));
    expect(await accountPlan()).toBeNull();
  });
});
