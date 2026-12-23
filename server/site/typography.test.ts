/**
 * Typographie française du balisage public (server/site/typography.ts) : espaces insécables avant la ponctuation
 * double, nombres liés à leur préposition, plages de nombres insécables ; balises, attributs et SVG intacts.
 * Non-régression de la relecture visuelle 5D-R : « : » et « % » en début de ligne, « 2025- / 26 », « sur / 12 ».
 */
import { describe, expect, it } from 'vitest';
import { frenchSpacing, frenchTypography } from './typography';
import { renderSitePage } from './render';
import { SITE_ROUTES } from '../../components/site/routes';
import { pendingFeatures } from '../entitlements/plans';
import type { SiteContext } from '../../components/site/context';

const NB = '\u00a0';

describe('typographie française des pages publiques', () => {
  it('espace insécable avant : ; ! ? % » · et après «, sans changer un mot', () => {
    expect(frenchSpacing('Données fictives : aucune capture ; Pourquoi similaire ? 74 % « N/D » · 2 140 minutes'))
      .toBe(`Données fictives${NB}: aucune capture${NB}; Pourquoi similaire${NB}? 74${NB}% «${NB}N/D${NB}»${NB}· 2 140${NB}minutes`);
  });

  it('nombre lié à sa préposition ou à sa plage : sur 12, par 90, 31 à 69', () => {
    expect(frenchSpacing('11 métriques sur 12 · passes par 90 · 31 à 69')).toBe(`11 métriques sur${NB}12${NB}· passes par${NB}90${NB}· 31${NB}à${NB}69`);
    expect(frenchSpacing('par exemple, à partir de')).toBe('par exemple, à partir de');
  });

  // Seconde relecture : « réception : 4 / sur 5 » et « sur 2 140 / minutes jouées » coupés à 1 440 px, « (bande /
  // 80-100) » à 390 px
  it('rapport, unité et mot qui annonce un nombre : 4 sur 5, 2 140 minutes, 24 matchs, bande 80-100', () => {
    expect(frenchSpacing('réception : 4 sur 5 (au-dessus)')).toBe(`réception${NB}: 4${NB}sur${NB}5 (au-dessus)`);
    expect(frenchSpacing(`sur 2${NB}140 minutes jouées, soit environ 24 matchs complets`))
      .toBe(`sur${NB}2${NB}140${NB}minutes jouées, soit environ 24${NB}matchs complets`);
    expect(frenchSpacing('P91 (bande 80-100)')).toBe(`P91 (bande${NB}80-100)`);
    expect(frenchSpacing('les minutes jouées, des matchs')).toBe('les minutes jouées, des matchs');
  });

  it('plages de nombres insécables dans le texte, jamais dans une balise, un attribut ni un SVG', () => {
    const html = '<p title="saison 2025-26 : test">Saison 2025-26 (bande 80-100)</p><svg><title>Saison 2025-26</title></svg>';
    expect(frenchTypography(html)).toBe(
      `<p title="saison 2025-26 : test">Saison <span class="site-nobr">2025-26</span> (bande${NB}<span class="site-nobr">80-100</span>)</p><svg><title>Saison 2025-26</title></svg>`,
    );
  });

  it('aucune page ne laisse une espace sécable devant une ponctuation double ni dans une plage de nombres', () => {
    const contexts: SiteContext[] = [
      { contactEmail: null, signUpOpen: false, withheld: pendingFeatures([]) },
      { contactEmail: 'contact@exemple.test', signUpOpen: true, withheld: [] },
    ];
    for (const ctx of contexts) for (const r of SITE_ROUTES) {
      const texts = [...renderSitePage(r, ctx).matchAll(/>([^<]+)</g)].map(m => m[1]);
      const bad = texts.filter(t => / [:;!?»%·]|« | (sur|par|bande) \d|\d (à|sur) \d|\d (minutes|matchs)\b/.test(t));
      expect(bad, r.path).toEqual([]);
    }
  });
});
