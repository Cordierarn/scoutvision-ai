/**
 * Garde-fou de lancement : `noindex` ne peut pas disparaître par accident (phase 5E)
 *
 * L'indexation s'ouvre seulement par TESSERA_SITE_INDEXING=on, valeur exacte, décidée au lancement (registre :
 * docs/launch/PHASE_5E_LAUNCH_GATES.md, porte SEO-INDEXING-OPEN). Ce test échoue si le serveur de production lit
 * autrement la variable, si une valeur voisine l'ouvre, ou si une page en projet devient indexable.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { siteIndexingFrom } from './service';
import { headTags, robotsDirective, robotsTxt, routeIndexable } from './seo';
import { SITE_ROUTES } from '../../components/site/routes';

describe('indexation : fermée sauf décision explicite', () => {
  it('absente ou valeur voisine : fermée', () => {
    for (const v of [undefined, '', 'off', 'true', '1', 'yes', 'ON', 'On', ' on', 'on ', 'open', 'index']) {
      expect(siteIndexingFrom({ TESSERA_SITE_INDEXING: v })).toBe(false);
    }
    expect(siteIndexingFrom({})).toBe(false);
    expect(siteIndexingFrom({ TESSERA_SITE_INDEXING: 'on' })).toBe(true);
  });

  it('le serveur de production lit la variable par siteIndexingFrom, et seulement ainsi', () => {
    const src = readFileSync(path.resolve(__dirname, '../production.ts'), 'utf8');
    expect(src).toMatch(/indexable: siteIndexingFrom\(env\)/);
    expect(src).not.toMatch(/indexable:\s*true/);
    expect(src.match(/TESSERA_SITE_INDEXING\s*[!=]==/g) ?? []).toEqual([]);
  });

  it('fermée : chaque page porte noindex, robots.txt sans plan du site', () => {
    for (const route of SITE_ROUTES) {
      expect(routeIndexable(route, false)).toBe(false);
      expect(robotsDirective(route, false)).toBe('noindex, nofollow');
      expect(headTags({ route, origin: 'https://tessera.exemple.test', indexable: false })).toContain('<meta name="robots" content="noindex, nofollow" />');
    }
    expect(robotsTxt('https://tessera.exemple.test', false)).not.toMatch(/Sitemap:/);
  });

  it('ouverte : les pages en projet (mentions, confidentialité, conditions) restent noindex', () => {
    const drafts = SITE_ROUTES.filter(r => r.draft);
    expect(drafts.map(r => r.path).sort()).toEqual(['/legal', '/privacy', '/terms']);
    for (const route of drafts) {
      expect(routeIndexable(route, true)).toBe(false);
      expect(headTags({ route, origin: 'https://tessera.exemple.test', indexable: true })).toMatch(/<meta name="robots" content="noindex/);
    }
  });
});
