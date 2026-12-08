/**
 * Comparatif public des offres : aucune promesse ne peut s'écarter du catalogue appliqué par le serveur.
 * Si une règle du catalogue change, ces tests échouent et le texte public doit être revu dans la même PR.
 */
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import React from 'react';
import { CUSTOMER_FEATURES, CUSTOMER_FEATURE_IDS, OWNER_FEATURE_IDS, PLANS, pendingFeatures } from '../../server/entitlements/plans';
import { FEATURE_GROUPS, PUBLIC_PLANS, cellText, competitionsText, planComparison, planHighlights, seasonsText } from './planComparison';
import { faqItems, withheldSentence } from './sections';
import { FEATURE_BLOCKS, availability } from './pages';
import type { SiteContext } from './context';

const withheld = pendingFeatures([]);
const ctx = (over: Partial<SiteContext> = {}): SiteContext => ({ contactEmail: null, signUpOpen: false, withheld, ...over });
const text = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>).replace(/<[^>]+>/g, '');

describe('comparatif des offres', () => {
  it('chaque fonction client figure une fois et une seule ; aucune fonction du propriétaire', () => {
    const listed = FEATURE_GROUPS.flatMap(g => g.features);
    expect([...listed].sort()).toEqual([...CUSTOMER_FEATURE_IDS].sort());
    expect(new Set(listed).size).toBe(listed.length);
    const ids = planComparison(withheld).flatMap(g => g.rows.map(r => r.id));
    OWNER_FEATURE_IDS.forEach(id => expect(ids).not.toContain(id));
  });

  it('offres publiques : Free et Pro, dans l\'ordre du catalogue', () => {
    expect(PUBLIC_PLANS).toEqual(['free', 'pro']);
    expect(PUBLIC_PLANS.map(id => PLANS[id].rank)).toEqual([0, 1]);
  });

  it('chaque cellule suit le catalogue ; une fonction retenue est « pas encore ouverte » pour toutes les offres', () => {
    for (const held of [[], withheld, CUSTOMER_FEATURE_IDS.slice(0, 3)]) {
      const rows = planComparison(held).flatMap(g => g.rows).filter(r => (CUSTOMER_FEATURE_IDS as string[]).includes(r.id));
      for (const r of rows) for (const plan of PUBLIC_PLANS) {
        const f = r.id as typeof CUSTOMER_FEATURE_IDS[number];
        const expected = held.includes(f) ? 'Pas encore ouvert' : PLANS[plan].features[f] ? 'Inclus' : 'Non inclus';
        expect(cellText(r.cells[plan]), `${r.id} / ${plan}`).toBe(expected);
      }
    }
  });

  it('données et quota IA tirés du catalogue', () => {
    const [data, ...rest] = planComparison(withheld);
    for (const plan of PUBLIC_PLANS) {
      expect(cellText(data.rows[0].cells[plan])).toBe(seasonsText(PLANS[plan].data.seasons));
      expect(cellText(data.rows[1].cells[plan])).toBe(competitionsText(PLANS[plan].data.competitions));
    }
    const quota = rest.find(g => g.id === 'ai')!.rows.find(r => r.id === 'quota.ai.requests')!;
    expect(PLANS.free.quotas['ai.requests'].day).toBe(0);
    expect(cellText(quota.cells.free)).toBe('Non inclus');
    expect(cellText(quota.cells.pro)).toBe(`${PLANS.pro.quotas['ai.requests'].day} par jour, ${PLANS.pro.quotas['ai.requests'].month} par mois`);
  });

  it('les droits de données confirmés rouvrent la fonction (même règle que le garde)', () => {
    expect(withheld.length).toBeGreaterThan(0);
    const open = planComparison(pendingFeatures(['transfermarkt'])).flatMap(g => g.rows);
    withheld.forEach(f => expect(cellText(open.find(r => r.id === f)!.cells.pro)).toBe(PLANS.pro.features[f] ? 'Inclus' : 'Non inclus'));
  });

  it('résumés des cartes : aucun prix, rien qui ne soit ouvert', () => {
    for (const plan of PUBLIC_PLANS) {
      const h = planHighlights(plan, withheld).join(' | ');
      expect(h).not.toMatch(/€|\$|\bEUR\b|\/ ?mois|\bgratuit/i);
      withheld.forEach(f => expect(h).not.toContain(CUSTOMER_FEATURES[f].label));
    }
    expect(planHighlights('free', withheld).join(' ')).toContain('Sans export');
  });
});

describe('affirmations publiques ↔ catalogue', () => {
  it('FAQ « Free / Pro » : saison, compétitions, exports et IA conformes au catalogue', () => {
    const answer = text(faqItems(ctx()).find(i => i.q.includes('Free et Pro'))!.a);
    expect(PLANS.free.data.seasons).toBe(1);
    expect(PLANS.free.data.competitions).toHaveLength(5);
    expect(answer).toContain('saison la plus récente des cinq grands championnats');
    expect(PLANS.free.features['export.csv'] || PLANS.free.features['export.pdf']).toBe(false);
    expect(PLANS.free.quotas['ai.requests'].day).toBe(0);
    expect(answer).toContain('sans export ni analyse IA');
    expect(PLANS.pro.data).toEqual({ seasons: 'unlimited', competitions: 'all' });
    expect(PLANS.pro.features['export.csv'] && PLANS.pro.features['export.pdf'] && PLANS.pro.features['ai.scout_report']).toBe(true);
  });

  it('fonctions retenues nommées depuis le catalogue ; aucune phrase sans fonction retenue', () => {
    expect(withheldSentence(ctx())).toMatch(/^ : c'est le cas aujourd'hui de «\u00a0.+\u00a0»/);
    expect(withheldSentence(ctx({ withheld: [] }))).toBe('');
  });

  it('page Fonctionnalités : disponibilité calculée, jamais promise pour une fonction retenue', () => {
    for (const b of FEATURE_BLOCKS) {
      const label = availability(b.feature, ctx());
      if (withheld.includes(b.feature)) expect(label).toBe('Pas encore ouvert aux offres');
      else expect(label).toBe(PLANS.free.features[b.feature] ? 'Free et Pro' : 'Pro');
    }
  });

  it('accès : « Créer un compte » seulement si les inscriptions sont ouvertes', () => {
    expect(text(faqItems(ctx({ signUpOpen: false }))[0].a)).toContain('sur invitation');
    expect(text(faqItems(ctx({ signUpOpen: true }))[0].a)).toContain('créer un compte');
  });
});
