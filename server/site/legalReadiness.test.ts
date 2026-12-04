/**
 * Préparation juridique des pages publiques (phase 5E) : les projets restent des projets, leur structure couvre
 * ce qu'un lancement France + UE exige, et aucun lien interne d'une page publique ne mène nulle part.
 * Ces tests ne valident aucun texte : ils empêchent qu'un projet passe pour validé et qu'une rubrique disparaisse.
 */
import { describe, expect, it } from 'vitest';
import { pendingFeatures } from '../entitlements/plans';
import { LEGAL_DRAFTS } from '../../components/site/pages';
import type { SiteContext } from '../../components/site/context';
import { SIGN_IN_PATH, SIGN_UP_PATH, SITE_ROUTES, legalRoutes, siteRouteFor } from '../../components/site/routes';
import { renderSitePage } from './render';

const ctx = (over: Partial<SiteContext> = {}): SiteContext => ({ contactEmail: null, signUpOpen: false, withheld: pendingFeatures([]), ...over });
const decode = (s: string) => s.replace(/&#x27;|&#39;/g, '\'').replace(/&amp;/g, '&').replace(/&quot;/g, '"');

describe('projets de pages juridiques', () => {
  it('les trois pages restent des projets : marquées « Projet », jamais indexables', () => {
    expect(legalRoutes().map(r => r.path).sort()).toEqual(['/legal', '/privacy', '/terms']);
    for (const route of legalRoutes()) {
      expect(route.draft).toBe(true);
      expect(renderSitePage(route, ctx())).toContain('Projet');
    }
  });

  it('chaque rubrique exigée avant lancement existe et attend encore son contenu (« À compléter »)', () => {
    // Identité, adresse, contact, hébergeur, médiateur, vente (rétractation), cookies, sous-traitants, droits
    const required: Array<[keyof typeof LEGAL_DRAFTS, string, RegExp]> = [
      ['/legal', 'Éditeur', /raison sociale.*adresse/],
      ['/legal', 'Éditeur', /immatriculation/],
      ['/legal', 'Hébergement', /hébergeur/],
      ['/legal', 'Contact', /contact/],
      ['/privacy', 'Responsable du traitement', /responsable du traitement/],
      ['/privacy', 'Durées de conservation', /compte/],
      ['/privacy', 'Vos droits', /CNIL/],
      ['/privacy', 'Cookies et traceurs', /consentement/],
      ['/privacy', 'Sous-traitants et accords', /sous-traitance/],
      ['/terms', 'Conditions de vente de l\'offre Pro', /rétractation de quatorze jours/],
      ['/terms', 'Conditions de vente de l\'offre Pro', /TTC/],
      ['/terms', 'Médiation de la consommation', /médiateur de la consommation/],
    ];
    for (const [page, title, content] of required) {
      const section = LEGAL_DRAFTS[page].sections.find(s => s.title === title);
      expect(section, `${page} › ${title}`).toBeTruthy();
      const text = section!.items.join(' ');
      expect(text, `${page} › ${title}`).toMatch(content);
      expect(text, `${page} › ${title} : rubrique encore à valider`).toMatch(/À compléter/);
    }
  });

  it('rendu : chaque rubrique est un titre de niveau 2 sous un titre unique de niveau 1', () => {
    for (const route of legalRoutes()) {
      const html = decode(renderSitePage(route, ctx()));
      expect(html.match(/<h1[\s>]/g) ?? []).toHaveLength(1);
      for (const s of LEGAL_DRAFTS[route.path as keyof typeof LEGAL_DRAFTS].sections) expect(html).toContain(`>${s.title}</h2>`);
    }
  });
});

describe('liens internes des pages publiques', () => {
  const ACCOUNT_ENTRIES = new Set([SIGN_IN_PATH, SIGN_UP_PATH, '/compte/connexion']);
  const contexts = [ctx(), ctx({ contactEmail: 'contact@exemple.test', signUpOpen: true })];

  it('chaque lien mène à une page publique servie dans cette configuration, à un compte, à une ancre présente ou à mailto', () => {
    for (const c of contexts) {
      for (const route of SITE_ROUTES.filter(r => siteRouteFor(r.path, c))) {
        const html = renderSitePage(route, c);
        const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map(m => decode(m[1]));
        expect(hrefs.length, route.path).toBeGreaterThan(0);
        for (const href of hrefs) {
          const where = `${route.path} (contact ${c.contactEmail ? 'oui' : 'non'}) → ${href}`;
          if (href.startsWith('#')) expect(html, where).toContain(`id="${href.slice(1)}"`);
          else if (href.startsWith('mailto:')) expect(href, where).toBe(`mailto:${c.contactEmail}`);
          else {
            expect(href, where).toMatch(/^\/(?!\/)/); // aucun lien externe ni de schéma relatif
            const target = href.split(/[?#]/)[0];
            expect(Boolean(siteRouteFor(target, c)) || ACCOUNT_ENTRIES.has(target), where).toBe(true);
          }
        }
      }
    }
  });
});
