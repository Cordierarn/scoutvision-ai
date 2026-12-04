/** Mesure d'audience : sept événements nommés, propriétés en liste blanche, aucune donnée personnelle, aucun envoi par défaut */
import { describe, expect, it } from 'vitest';
import { ANALYTICS_EVENTS, TRACKED_LINKS, createAnalytics, noopProvider, sanitizeProps, type AnalyticsEvent, type AnalyticsProps } from './analytics';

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
