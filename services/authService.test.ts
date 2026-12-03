/** Rôle de session côté navigateur : lecture de /api/auth/session et vues proposées (comptes fictifs) */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkSession, resolveView, viewAllowed } from './authService';

const reply = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));

describe('checkSession : rôle', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('lit le rôle pro, la source de la session et l\'espace de stockage renvoyés par le serveur', async () => {
    vi.stubGlobal('fetch', reply({ authenticated: true, user: 'invite', role: 'pro', provider: 'legacy', appAccess: true, storageNamespace: 'l-abc' }));
    expect(await checkSession()).toEqual({ status: 'authenticated', session: { user: 'invite', open: false, role: 'pro', provider: 'legacy', storageNamespace: 'l-abc', entitlements: null } });
  });

  it('propriétaire : rôle owner, ou mode local ouvert', async () => {
    for (const body of [
      { authenticated: true, user: 'proprio', role: 'owner', storageNamespace: '' },
      { authenticated: true, user: null, open: true, storageNamespace: '' },
    ]) {
      vi.stubGlobal('fetch', reply(body));
      const r = await checkSession();
      expect(r.status === 'authenticated' && r.session.role).toBe('owner');
    }
  });

  it('rôle inconnu ou absent : jamais propriétaire (refus par défaut)', async () => {
    for (const body of [{ authenticated: true, user: 'x', role: 'admin' }, { authenticated: true, user: 'x' }]) {
      vi.stubGlobal('fetch', reply(body));
      const r = await checkSession();
      expect(r.status === 'authenticated' && r.session.role).toBe('member');
    }
  });

  it('espace de stockage illisible : espace isolé, jamais celui du propriétaire', async () => {
    vi.stubGlobal('fetch', reply({ authenticated: true, user: 'x', role: 'member', storageNamespace: '../owner' }));
    const r = await checkSession();
    expect(r.status === 'authenticated' && r.session.storageNamespace).toBe('inconnu');
  });

  it('compte sans accès à l\'application (en attente, non confirmé) : signalé', async () => {
    vi.stubGlobal('fetch', reply({ authenticated: true, user: 'x', role: 'member', provider: 'supabase', appAccess: false }));
    expect(await checkSession()).toEqual({ status: 'no_app_access' });
  });

  it('sans session : anonyme', async () => {
    vi.stubGlobal('fetch', reply({ authenticated: false }));
    expect(await checkSession()).toEqual({ status: 'anonymous' });
  });
});

describe('vues proposées selon le rôle', () => {
  const views = ['TEAM_ANALYSIS', 'RECRUITMENT', 'DASHBOARD', 'PROSPECTS', 'COMPARISON', 'SIMILARITY', 'WATCHLIST', 'LAB', 'SCOUT_REPORT', 'PLAYER_DETAIL'];

  it('le compte pro et les membres voient tout sauf Pronostics et Laboratoire', () => {
    for (const role of ['pro', 'member'] as const) {
      expect(viewAllowed(role, 'FORECAST')).toBe(false);
      expect(viewAllowed(role, 'LAB')).toBe(false);
      for (const v of views.filter(x => x !== 'LAB')) expect(viewAllowed(role, v)).toBe(true);
    }
  });

  it('le propriétaire voit tout, Pronostics compris', () => {
    for (const v of [...views, 'FORECAST']) expect(viewAllowed('owner', v)).toBe(true);
  });

  it('une demande de Pronostics ou du Laboratoire mène tout autre rôle que le propriétaire à la vue d\'accueil', () => {
    expect(resolveView('pro', 'FORECAST', 'TEAM_ANALYSIS')).toBe('TEAM_ANALYSIS');
    expect(resolveView('pro', 'LAB', 'TEAM_ANALYSIS')).toBe('TEAM_ANALYSIS');
    expect(resolveView('member', 'FORECAST', 'TEAM_ANALYSIS')).toBe('TEAM_ANALYSIS');
    expect(resolveView('owner', 'LAB', 'TEAM_ANALYSIS')).toBe('LAB');
    expect(resolveView('owner', 'FORECAST', 'TEAM_ANALYSIS')).toBe('FORECAST');
  });
});
