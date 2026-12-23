/**
 * Tessera - service des pages publiques : page HTML rendue par le serveur, robots.txt, sitemap.xml
 *
 * Le garde (server/privateServer.ts) appelle ce service pour les chemins de la table des routes
 * (components/site/routes.ts) ; tout le reste garde ses règles. Le rendu du corps (React, renderToStaticMarkup)
 * et le gabarit (dist/site.html, ou site.html transformé par Vite en développement) sont injectés : ce module
 * n'importe ni React ni le système de fichiers.
 *
 * Réponses : HTML compressé si le navigateur l'accepte (Brotli pour les pages, gzip sinon), ETag, `Cache-Control: no-cache` (revalidation à chaque
 * visite, le contenu dépend de la configuration du serveur), `Vary: Cookie` sur l'accueil (un compte connecté y
 * reçoit l'application). Aucune donnée privée, aucun cookie posé.
 */
import { createHash } from 'node:crypto';
import { brotliCompress, constants as zlibConstants, gzipSync } from 'node:zlib';
import { promisify } from 'node:util';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { CustomerFeatureId } from '../entitlements/plans';
import type { SiteContext } from '../../components/site/context';
import { siteRouteFor, type SiteRoute } from '../../components/site/routes';
import { headTags, normalizeOrigin, robotsDirective, robotsTxt, routeIndexable, sitemapXml } from './seo';
import type { AnalyticsSettings } from '../../components/site/analytics';
import { analyticsMetaTag, cspWithAnalytics } from './analyticsConfig';

export interface SiteConfig {
  /** Indexation ouverte (TESSERA_SITE_INDEXING=on) ; fermée par défaut */
  indexable: boolean;
  /** Adresse de contact publiée (TESSERA_CONTACT_EMAIL) ; null : pas de page Contact */
  contactEmail: string | null;
  /** Inscriptions ouvertes (mode supabase et TESSERA_SIGNUP=open) */
  signUpOpen: boolean;
  /** Fonctions retenues faute de droit de données confirmé (`pendingFeatures`) */
  withheld: readonly CustomerFeatureId[];
  /** Origine publique configurée ; null : hôte de la requête */
  publicOrigin: string | null;
  /** Mesure d'audience activée explicitement (TESSERA_ANALYTICS) ; absente ou null : aucune balise, aucun envoi */
  analytics?: AnalyticsSettings | null;
}

export interface SiteDeps {
  /** Gabarit HTML (marqueurs `<!--site-head-->…<!--/site-head-->` et `<!--site-body-->`) */
  template: () => Promise<string> | string;
  /** Corps de la page (balisage statique) */
  render: (route: SiteRoute, ctx: SiteContext) => Promise<string> | string;
  /** Origine de la requête validée (hôte et protocole) ; null si l'hôte est invalide */
  requestOrigin: (req: IncomingMessage) => string | null;
  /** Garder le rendu en mémoire (production) ; désactivé en développement */
  cache?: boolean;
}

export interface SiteService {
  /** Page publique servie pour ce chemin ; null : pas une page publique dans cette configuration */
  route(path: string): SiteRoute | null;
  page(req: IncomingMessage, res: ServerResponse, route: SiteRoute): Promise<void>;
  robots(req: IncomingMessage, res: ServerResponse): void;
  sitemap(req: IncomingMessage, res: ServerResponse): void;
}

const HEAD_BLOCK = /<!--site-head-->[\s\S]*?<!--\/site-head-->/;
const BODY_MARK = '<!--site-body-->';
const EMAIL = /^[^\s@<>"']{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;

/**
 * Indexation des pages publiques : ouverte seulement par la valeur exacte `on` de TESSERA_SITE_INDEXING. Toute autre
 * valeur (absente, `true`, `1`, `ON`…) la laisse fermée : retirer `noindex` est une décision de lancement explicite,
 * jamais l'effet d'une faute de frappe ou d'un défaut. Les pages en projet (`draft`) restent fermées dans tous les cas.
 */
export const siteIndexingFrom = (env: Record<string, string | undefined>): boolean => env.TESSERA_SITE_INDEXING === 'on';

/** Adresse de contact publiable, ou null (valeur absente ou mal formée) */
export const contactEmailFrom = (value: string | undefined): string | null => {
  const v = (value ?? '').trim();
  return v && EMAIL.test(v) ? v : null;
};

/** Assemble le gabarit, l'en-tête et le corps ; échoue si un marqueur manque (gabarit d'un autre build) */
export function composePage(template: string, head: string, body: string): string {
  if (!HEAD_BLOCK.test(template) || !template.includes(BODY_MARK)) throw new Error('Gabarit des pages publiques sans marqueurs.');
  return template.replace(HEAD_BLOCK, () => head).replace(BODY_MARK, () => body);
}

interface Rendered { body: Buffer; gzip: Buffer; br: Buffer | null; etag: string }
type Encoding = 'br' | 'gzip';

/**
 * Encodage retenu pour un en-tête Accept-Encoding : Brotli si la réponse l'a et que le navigateur l'accepte, gzip
 * sinon, aucun encodage à défaut. Un codage marqué `q=0` est refusé.
 */
export function acceptedEncoding(header: string | string[] | undefined, brotliReady: boolean): Encoding | null {
  const accepted = new Set<string>();
  for (const part of String(header ?? '').toLowerCase().split(',')) {
    const [name, ...params] = part.split(';').map(p => p.trim());
    const q = params.find(p => p.startsWith('q='));
    if (name && !(q !== undefined && Number(q.slice(2)) === 0)) accepted.add(name);
  }
  if (brotliReady && accepted.has('br')) return 'br';
  return accepted.has('gzip') ? 'gzip' : null;
}

// Brotli au niveau maximal : l'accueil pèse environ 13 Ko au lieu de 16 Ko avec gzip (niveau 9), sous la première
// fenêtre TCP (environ 14 Ko), ce qui évite un aller-retour avant le premier rendu. Calcul hors du fil principal, une fois
// par page grâce au cache (environ 0,1 s pour l'accueil).
const brotli = promisify(brotliCompress);
const brotliOptions = (size: number) => ({ params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: size } });

export function createSiteService(config: SiteConfig, deps: SiteDeps): SiteService {
  const publicOrigin = normalizeOrigin(config.publicOrigin);
  const ctx: SiteContext = { contactEmail: config.contactEmail, signUpOpen: config.signUpOpen, withheld: config.withheld };
  const cache = new Map<string, Rendered>();
  const originOf = (req: IncomingMessage) => publicOrigin ?? normalizeOrigin(deps.requestOrigin(req));

  const send = (req: IncomingMessage, res: ServerResponse, type: string, out: Rendered, cacheControl: string) => {
    res.setHeader('Content-Type', type);
    res.setHeader('Cache-Control', cacheControl);
    res.setHeader('ETag', out.etag);
    res.setHeader('Vary', 'Accept-Encoding, Cookie');
    if (req.headers['if-none-match'] === out.etag) { res.statusCode = 304; res.end(); return; }
    const encoding = out.body.length > 1024 ? acceptedEncoding(req.headers['accept-encoding'], out.br !== null) : null;
    const payload = encoding === 'br' ? out.br! : encoding === 'gzip' ? out.gzip : out.body;
    res.statusCode = 200;
    if (encoding) res.setHeader('Content-Encoding', encoding);
    res.setHeader('Content-Length', String(payload.length));
    res.end(req.method === 'HEAD' ? undefined : payload);
  };
  const pack = (text: string): Rendered => {
    const body = Buffer.from(text, 'utf8');
    return { body, gzip: gzipSync(body, { level: 9 }), br: null, etag: `W/"${createHash('sha256').update(body).digest('base64url').slice(0, 22)}"` };
  };
  /** Page HTML : Brotli en plus de gzip (robots.txt et sitemap.xml, courts, gardent gzip) */
  const packPage = async (text: string): Promise<Rendered> => {
    const out = pack(text);
    return { ...out, br: await brotli(out.body, brotliOptions(out.body.length)) };
  };
  const robotsHeader = (res: ServerResponse, route: SiteRoute) => {
    if (routeIndexable(route, config.indexable)) res.removeHeader('X-Robots-Tag');
    else res.setHeader('X-Robots-Tag', robotsDirective(route, config.indexable));
  };

  return {
    route: path => siteRouteFor(path, { contactEmail: config.contactEmail }),

    async page(req, res, route) {
      const origin = originOf(req);
      const key = `${origin ?? ''}|${route.path}`;
      let out = deps.cache ? cache.get(key) : undefined;
      if (!out) {
        const head = [headTags({ route, origin, indexable: config.indexable }), analyticsMetaTag(config.analytics ?? null)].filter(Boolean).join('\n    ');
        out = await packPage(composePage(await deps.template(), head, await deps.render(route, ctx)));
        // Hôtes en nombre borné (domaine et adresse de l'hébergeur) : la mémoire ne peut pas grossir sans fin
        if (deps.cache) { if (cache.size >= 32) cache.clear(); cache.set(key, out); }
      }
      robotsHeader(res, route);
      const csp = res.getHeader('Content-Security-Policy');
      if (config.analytics && typeof csp === 'string') res.setHeader('Content-Security-Policy', cspWithAnalytics(csp, config.analytics));
      send(req, res, 'text/html; charset=utf-8', out, 'no-cache');
    },

    robots(req, res) {
      send(req, res, 'text/plain; charset=utf-8', pack(robotsTxt(originOf(req), config.indexable)), 'no-cache');
    },

    sitemap(req, res) {
      const origin = originOf(req);
      if (!origin) { res.statusCode = 404; res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end('Introuvable.'); return; }
      send(req, res, 'application/xml; charset=utf-8', pack(sitemapXml(origin, { contactEmail: config.contactEmail })), 'no-cache');
    },
  };
}
