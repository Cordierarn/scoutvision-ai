/** Mesure d'audience côté serveur : désactivée par défaut, balise et politique de sécurité inchangées sans activation explicite */
import { describe, expect, it } from 'vitest';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { analyticsConfigFrom, analyticsMetaTag, cspWithAnalytics } from './analyticsConfig';
import { createSiteService } from './service';
import { siteRouteFor } from '../../components/site/routes';

const CSP = "default-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'";
const TEMPLATE = '<html><head><!--site-head--><title>x</title><!--/site-head--></head><body><!--site-body--></body></html>';

async function pageFor(env: Record<string, string>) {
  const { settings } = analyticsConfigFrom(env);
  const site = createSiteService(
    { indexable: false, contactEmail: null, signUpOpen: false, withheld: [], publicOrigin: 'https://tessera.exemple.test', analytics: settings },
    { template: () => TEMPLATE, render: () => '<main>page</main>', requestOrigin: () => null },
  );
  const headers = new Map<string, string>([['content-security-policy', CSP]]);
  let body = '';
  const res = {
    statusCode: 0,
    getHeader: (k: string) => headers.get(k.toLowerCase()),
    setHeader: (k: string, v: string) => { headers.set(k.toLowerCase(), v); },
    removeHeader: (k: string) => { headers.delete(k.toLowerCase()); },
    end: (b?: Buffer) => { body = b ? b.toString('utf8') : ''; },
  } as unknown as ServerResponse;
  await site.page({ headers: {}, method: 'GET' } as IncomingMessage, res, siteRouteFor('/pricing', { contactEmail: null })!);
  return { body, csp: headers.get('content-security-policy') };
}

describe('activation (TESSERA_ANALYTICS)', () => {
  it('absente, vide ou off : désactivée sans avertissement', () => {
    for (const env of [{}, { TESSERA_ANALYTICS: '' }, { TESSERA_ANALYTICS: 'off' }, { TESSERA_ANALYTICS_SITE: 'tessera.exemple.test' }]) {
      expect(analyticsConfigFrom(env)).toEqual({ settings: null, warning: null });
    }
  });

  it('valeurs proches mais non explicites : désactivée, avec avertissement', () => {
    for (const v of ['on', 'true', '1', 'yes', 'Plausible', 'google']) {
      const r = analyticsConfigFrom({ TESSERA_ANALYTICS: v, TESSERA_ANALYTICS_SITE: 'tessera.exemple.test' });
      expect(r.settings).toBeNull();
      expect(r.warning).toMatch(/désactivée/);
    }
  });

  it('plausible : point de collecte UE par défaut ; site obligatoire ; umami : https obligatoire', () => {
    expect(analyticsConfigFrom({ TESSERA_ANALYTICS: 'plausible', TESSERA_ANALYTICS_SITE: 'tessera.exemple.test' }).settings)
      .toEqual({ provider: 'plausible', endpoint: 'https://plausible.io', site: 'tessera.exemple.test' });
    expect(analyticsConfigFrom({ TESSERA_ANALYTICS: 'plausible' }).settings).toBeNull();
    expect(analyticsConfigFrom({ TESSERA_ANALYTICS: 'umami', TESSERA_ANALYTICS_SITE: '0f8fad5b-d9cb-469f-a165-70867728950e' }).settings).toBeNull();
    expect(analyticsConfigFrom({ TESSERA_ANALYTICS: 'umami', TESSERA_ANALYTICS_ENDPOINT: 'http://umami.exemple.test', TESSERA_ANALYTICS_SITE: '0f8fad5b-d9cb-469f-a165-70867728950e' }).settings).toBeNull();
    expect(analyticsConfigFrom({ TESSERA_ANALYTICS: 'umami', TESSERA_ANALYTICS_ENDPOINT: 'https://umami.exemple.test/', TESSERA_ANALYTICS_SITE: '0f8fad5b-d9cb-469f-a165-70867728950e' }).settings)
      .toEqual({ provider: 'umami', endpoint: 'https://umami.exemple.test', site: '0f8fad5b-d9cb-469f-a165-70867728950e' });
  });

  it('balise et politique de sécurité : rien sans réglages ; point de collecte seul avec', () => {
    expect(analyticsMetaTag(null)).toBe('');
    expect(cspWithAnalytics(CSP, null)).toBe(CSP);
    const s = { provider: 'plausible' as const, endpoint: 'https://plausible.io', site: 'tessera.exemple.test' };
    expect(cspWithAnalytics(CSP, s)).toBe("default-src 'self'; script-src 'self'; connect-src 'self' https://plausible.io; object-src 'none'");
    expect(analyticsMetaTag(s)).toBe('<meta name="tessera-analytics" content="{&quot;provider&quot;:&quot;plausible&quot;,&quot;endpoint&quot;:&quot;https://plausible.io&quot;,&quot;site&quot;:&quot;tessera.exemple.test&quot;}" />');
  });
});

describe('page publique servie', () => {
  it('par défaut : aucune balise de mesure, connect-src inchangé', async () => {
    const { body, csp } = await pageFor({});
    expect(body).not.toContain('tessera-analytics');
    expect(csp).toBe(CSP);
  });

  it('activée explicitement : balise présente et connect-src ouvert au seul fournisseur', async () => {
    const { body, csp } = await pageFor({ TESSERA_ANALYTICS: 'plausible', TESSERA_ANALYTICS_SITE: 'tessera.exemple.test' });
    expect(body).toContain('<meta name="tessera-analytics"');
    expect(csp).toContain("connect-src 'self' https://plausible.io;");
  });
});
