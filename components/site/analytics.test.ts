/** Mesure d'audience : sept événements nommés, propriétés en liste blanche, aucune donnée personnelle, aucun envoi par défaut */
import { describe, expect, it } from 'vitest';
import { ANALYTICS_EVENTS, TRACKED_LINKS, analyticsFromDocument, createAnalytics, noopProvider, sanitizeProps, type AnalyticsEvent, type AnalyticsProps } from './analytics';

const recorder = () => {
  const sent: [AnalyticsEvent, AnalyticsProps][] = [];
  return { sent, provider: { send: (e: AnalyticsEvent, p: AnalyticsProps) => { sent.push([e, p]); } } };
};

describe('mesure d\'audience', () => {
  it('les sept événements du plan, et eux seuls', () => {
    expect([...ANALYTICS_EVENTS]).toEqual(['marketing_page_view', 'primary_cta_clicked', 'signup_started', 'signup_completed', 'pricing_viewed', 'plan_selected', 'demo_request_submitted']);
    Object.values(TRACKED_LINKS).forEach(e => expect(ANALYTICS_EVENTS).toContain(e));
  });

  it('événement inconnu ignoré', () => {
    const r = recorder();
    createAnalytics(r.provider).track('player_viewed', { path: '/' });
    expect(r.sent).toEqual([]);
  });

  it('aucune donnée personnelle ni valeur libre ne passe la liste blanche', () => {
    const props = sanitizeProps({
      path: '/pricing', plan: 'pro',
      email: 'elian.marchetti@exemple.test', player: 'Élian Marchetti', search: 'milieu gaucher', report: 'rapport-42', userId: 'u-1',
    });
    expect(props).toEqual({ path: '/pricing', plan: 'pro' });
    expect(sanitizeProps({ path: '/joueurs/elian-marchetti', plan: 'owner' })).toEqual({});
    expect(sanitizeProps({ path: '/pricing?email=elian.marchetti@exemple.test' })).toEqual({});
  });

  it('fournisseur par défaut : aucun envoi ; une panne du fournisseur ne remonte jamais', () => {
    expect(() => createAnalytics(noopProvider).track('marketing_page_view', { path: '/' })).not.toThrow();
    expect(() => createAnalytics({ send: () => { throw new Error('panne'); } }).track('marketing_page_view', { path: '/' })).not.toThrow();
    const r = recorder();
    createAnalytics(r.provider).track('plan_selected', { path: '/pricing', plan: 'free' });
    expect(r.sent).toEqual([['plan_selected', { path: '/pricing', plan: 'free' }]]);
  });
});

describe('fournisseurs : activation explicite seulement, zéro requête par défaut', () => {
  const ALL = (a: ReturnType<typeof analyticsFromDocument>) => {
    for (const e of ANALYTICS_EVENTS) a.track(e, { path: '/pricing', plan: 'pro' });
  };
  const doc = (content: string | null) => ({
    querySelector: (sel: string) => (content !== null && sel === 'meta[name="tessera-analytics"]' ? { getAttribute: () => content } : null),
  }) as unknown as Document;
  const env = (optOut = false) => {
    const calls: { url: string; init: { headers: Record<string, string>; body: string; credentials: string; referrerPolicy: string } }[] = [];
    return { calls, env: { fetch: async (url: string, init: never) => { calls.push({ url, init }); }, origin: 'https://tessera.exemple.test', hostname: 'tessera.exemple.test', optOut } };
  };
  const PLAUSIBLE = JSON.stringify({ provider: 'plausible', endpoint: 'https://plausible.io', site: 'tessera.exemple.test' });

  it('sans balise du serveur : aucun appel, pour aucun événement', () => {
    const e = env();
    ALL(analyticsFromDocument(doc(null), e.env));
    expect(e.calls).toEqual([]);
  });

  it('balise invalide (fournisseur inconnu, http, site mal formé, JSON cassé) : aucun appel', () => {
    for (const content of [
      '{pas du json', JSON.stringify({ provider: 'google', endpoint: 'https://x.test', site: 'a' }),
      JSON.stringify({ provider: 'plausible', endpoint: 'http://plausible.io', site: 'tessera.exemple.test' }),
      JSON.stringify({ provider: 'plausible', endpoint: 'https://plausible.io/chemin', site: 'tessera.exemple.test' }),
      JSON.stringify({ provider: 'umami', endpoint: 'https://umami.exemple.test', site: 'pas-un-uuid' }),
    ]) {
      const e = env();
      ALL(analyticsFromDocument(doc(content), e.env));
      expect(e.calls).toEqual([]);
    }
  });

  it('navigateur qui refuse le suivi (GPC, Do Not Track) : aucun appel même activé', () => {
    const e = env(true);
    ALL(analyticsFromDocument(doc(PLAUSIBLE), e.env));
    expect(e.calls).toEqual([]);
  });

  it('Plausible activé : API d\'événements, chemin public seul, ni cookie ni référent, propriétés en liste blanche', () => {
    const e = env();
    const a = analyticsFromDocument(doc(PLAUSIBLE), e.env);
    a.track('marketing_page_view', { path: '/pricing', email: 'joueur@exemple.test' });
    a.track('plan_selected', { path: '/pricing', plan: 'pro', player: 'Élian Marchetti' });
    a.track('marketing_page_view', { path: '/joueurs/elian-marchetti?q=gaucher' });
    expect(e.calls.map(c => c.url)).toEqual(['https://plausible.io/api/event', 'https://plausible.io/api/event']);
    expect(e.calls.map(c => JSON.parse(c.init.body))).toEqual([
      { name: 'pageview', url: 'https://tessera.exemple.test/pricing', domain: 'tessera.exemple.test' },
      { name: 'plan_selected', url: 'https://tessera.exemple.test/pricing', domain: 'tessera.exemple.test', props: { plan: 'pro' } },
    ]);
    expect(e.calls.every(c => c.init.credentials === 'omit' && c.init.referrerPolicy === 'no-referrer')).toBe(true);
    expect(e.calls.map(c => c.init.body).join(' ')).not.toMatch(/exemple\.test\/joueurs|joueur@|Marchetti|gaucher/);
  });

  it('Umami (repli) : même règle, identifiant de site seul', () => {
    const e = env();
    const a = analyticsFromDocument(doc(JSON.stringify({ provider: 'umami', endpoint: 'https://umami.exemple.test', site: '0f8fad5b-d9cb-469f-a165-70867728950e' })), e.env);
    a.track('pricing_viewed', { path: '/pricing' });
    expect(e.calls[0].url).toBe('https://umami.exemple.test/api/send');
    expect(JSON.parse(e.calls[0].init.body)).toEqual({ type: 'event', payload: { website: '0f8fad5b-d9cb-469f-a165-70867728950e', hostname: 'tessera.exemple.test', url: '/pricing', name: 'pricing_viewed' } });
  });

  it('panne réseau du fournisseur : jamais visible', async () => {
    const a = analyticsFromDocument(doc(PLAUSIBLE), { fetch: async () => { throw new Error('réseau'); }, origin: 'https://t.test', hostname: 't.test', optOut: false });
    expect(() => a.track('marketing_page_view', { path: '/' })).not.toThrow();
  });
});
