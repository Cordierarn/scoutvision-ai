/** Métadonnées des pages publiques : balises par route, indexation fermée par défaut, plan du site, robots.txt */
import { describe, expect, it } from 'vitest';
import { SITE_ROUTES, siteRouteFor, sitemapRoutes } from '../../components/site/routes';
import { ROBOTS_DISALLOW, SOCIAL_IMAGE_PATH, headTags, jsonLd, normalizeOrigin, robotsDirective, robotsTxt, sitemapXml, structuredData } from './seo';

const ORIGIN = 'https://tessera.exemple.test';
const route = (p: string) => SITE_ROUTES.find(r => r.path === p)!;

describe('origine', () => {
  it('normalise une origine http(s), refuse le reste', () => {
    expect(normalizeOrigin('https://tessera.exemple.test/chemin?q=1')).toBe(ORIGIN);
    expect(normalizeOrigin('http://127.0.0.1:4000')).toBe('http://127.0.0.1:4000');
    ['javascript:alert(1)', 'ftp://x.test', 'pas une adresse', '', null, undefined].forEach(v => expect(normalizeOrigin(v)).toBeNull());
  });
});

describe('en-tête des pages', () => {
  it('titre, description, adresse canonique, Open Graph et X par route', () => {
    for (const r of SITE_ROUTES) {
      const h = headTags({ route: r, origin: ORIGIN, indexable: true });
      expect(h).toContain(`<link rel="canonical" href="${ORIGIN}${r.path}" />`);
      expect(h).toContain(`<meta property="og:url" content="${ORIGIN}${r.path}" />`);
      expect(h).toContain(`<meta property="og:image" content="${ORIGIN}${SOCIAL_IMAGE_PATH}" />`);
      expect(h).toContain('<meta property="og:image:width" content="1200" />');
      expect(h).toContain('<meta name="twitter:card" content="summary_large_image" />');
      expect(h.match(/<title>/g)).toHaveLength(1);
      expect(r.description.length, r.path).toBeGreaterThan(50);
      expect(r.description.length, r.path).toBeLessThanOrEqual(170);
    }
    expect(new Set(SITE_ROUTES.map(r => r.title)).size).toBe(SITE_ROUTES.length);
  });

  it('indexation fermée par défaut ; pages en projet jamais indexées', () => {
    expect(headTags({ route: route('/'), origin: ORIGIN, indexable: false })).toContain('content="noindex, nofollow"');
    expect(headTags({ route: route('/pricing'), origin: ORIGIN, indexable: true })).toContain('content="index, follow"');
    expect(robotsDirective(route('/terms'), true)).toBe('noindex, follow');
    expect(robotsDirective(route('/terms'), false)).toBe('noindex, nofollow');
  });

  it('origine inconnue : aucune adresse absolue écrite, carte de partage simple', () => {
    const h = headTags({ route: route('/'), origin: null, indexable: false });
    expect(h).not.toMatch(/canonical|og:url|og:image|ld\+json/);
    expect(h).toContain('content="summary"');
  });

  it('valeurs échappées', () => {
    const h = headTags({ route: { ...route('/'), path: '/features', title: 'A "<b>" & \'c\'', description: '<script>' }, origin: ORIGIN, indexable: false });
    expect(h).toContain('<title>A &quot;&lt;b&gt;&quot; &amp; &#39;c&#39;</title>');
    expect(h).not.toContain('<script>');
  });
});

describe('données structurées', () => {
  it('Organization, WebSite, SoftwareApplication sur l\'accueil seulement ; propriétés factuelles', () => {
    const types = structuredData(ORIGIN).map(d => d['@type']);
    expect(types).toEqual(['Organization', 'WebSite', 'SoftwareApplication']);
    const raw = JSON.stringify(structuredData(ORIGIN));
    expect(raw).not.toMatch(/aggregateRating|review|offers|price|ratingValue/i);
    expect(headTags({ route: route('/'), origin: ORIGIN, indexable: true })).toContain('application/ld+json');
    expect(headTags({ route: route('/features'), origin: ORIGIN, indexable: true })).not.toContain('application/ld+json');
  });

  it('JSON-LD ne peut pas fermer la balise script', () => {
    expect(jsonLd({ a: '</script><script>alert(1)</script>' })).not.toContain('</script>');
    expect(JSON.parse(jsonLd({ a: '</script>' }))).toEqual({ a: '</script>' });
  });
});

describe('robots.txt et plan du site', () => {
  it('application, comptes, API et données exclus ; Sitemap seulement si l\'indexation est ouverte', () => {
    const closed = robotsTxt(ORIGIN, false);
    ['/api/', '/data/', '/cdn/', '/auth/', '/compte', '/login'].forEach(p => expect(closed).toContain(`Disallow: ${p}\n`));
    expect(ROBOTS_DISALLOW).toContain('/index.html');
    expect(closed).not.toContain('Sitemap:');
    expect(robotsTxt(ORIGIN, true)).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);
  });

  it('plan du site : pages publiques finies, sans projet ni page Contact sans adresse', () => {
    const xml = sitemapXml(ORIGIN, { contactEmail: null });
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
    expect(locs).toEqual(['/', '/features', '/pricing', '/help'].map(p => `${ORIGIN}${p}`));
    expect(sitemapXml(ORIGIN, { contactEmail: 'contact@exemple.test' })).toContain(`${ORIGIN}/contact`);
    expect(sitemapRoutes({ contactEmail: null }).some(r => r.draft)).toBe(false);
  });

  it('table des routes : chemins inconnus et Contact sans adresse refusés', () => {
    expect(siteRouteFor('/contact', { contactEmail: null })).toBeNull();
    expect(siteRouteFor('/contact', { contactEmail: 'contact@exemple.test' })?.path).toBe('/contact');
    ['/app', '/features/', '/compte', '/login', '/admin', '/pricing.html'].forEach(p => expect(siteRouteFor(p, { contactEmail: null })).toBeNull());
  });
});
