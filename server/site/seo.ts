/**
 * Tessera - métadonnées des pages publiques (sans effet de bord, testé en Node)
 *
 * - Origine absolue (adresse canonique, Open Graph, plan du site) : origine publique configurée
 *   (TESSERA_PUBLIC_ORIGIN / SCOUTVISION_PUBLIC_ORIGIN) si elle existe, sinon l'hôte de la requête validé
 *   (`requestOrigin`). Aucun domaine n'est écrit dans le dépôt ni dans le build.
 * - Indexation : interrupteur du serveur (TESSERA_SITE_INDEXING=on), fermé par défaut. Fermée : `noindex` dans la
 *   page et dans l'en-tête X-Robots-Tag, aucune ligne Sitemap dans robots.txt. Les pages en projet ne sont jamais
 *   indexées.
 * - Données structurées (JSON-LD) : Organization, WebSite et SoftwareApplication sur l'accueil, propriétés
 *   factuelles seulement (ni note, ni avis, ni prix).
 */
import type { Organization, SoftwareApplication, WebSite, WithContext } from 'schema-dts';
import { SITE_DESCRIPTOR, SITE_NAME, SITE_SIGNATURE, sitemapRoutes, type SiteOptions, type SiteRoute } from '../../components/site/routes';

/** Image d'aperçu de partage (1200 × 630), publiée par le build à ce chemin fixe */
export const SOCIAL_IMAGE_PATH = '/social/tessera-1200x630.png';
export const SOCIAL_IMAGE = { width: 1200, height: 630, alt: 'Tessera, Football intelligence. Evidence, assembled.' };

/** Chemins jamais explorés par les robots (application, comptes, API, données) */
export const ROBOTS_DISALLOW = ['/api/', '/data/', '/cdn/', '/auth/', '/compte', '/login', '/index.html'] as const;

export interface HeadInput {
  route: SiteRoute;
  /** Origine absolue sans barre finale ; null : origine inconnue (pas d'adresse absolue écrite) */
  origin: string | null;
  indexable: boolean;
}

const ATTR: Record<string, string> = { '&': '&amp;', '"': '&quot;', '<': '&lt;', '>': '&gt;', "'": '&#39;' };
export const escapeHtml = (s: string) => s.replace(/[&"<>']/g, c => ATTR[c]);

/** Origine publique normalisée (`https://hote[:port]`), ou null si la valeur n'est pas une origine http(s) */
export function normalizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null;
  } catch { return null; }
}

/** La page est-elle indexable ? Jamais pour un projet ; sinon selon l'interrupteur du serveur */
export const routeIndexable = (route: SiteRoute, indexable: boolean) => indexable && !route.draft;

export const robotsDirective = (route: SiteRoute, indexable: boolean) =>
  routeIndexable(route, indexable) ? 'index, follow' : route.draft && indexable ? 'noindex, follow' : 'noindex, nofollow';

/** JSON-LD sûr dans une balise script : aucun « < » ne peut fermer la balise */
export const jsonLd = (value: unknown) => JSON.stringify(value).replace(/</g, '\\u003c');

export function structuredData(origin: string): [WithContext<Organization>, WithContext<WebSite>, WithContext<SoftwareApplication>] {
  const url = `${origin}/`;
  return [
    { '@context': 'https://schema.org', '@type': 'Organization', name: SITE_NAME, url, logo: `${origin}/logo.svg`, slogan: SITE_SIGNATURE },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, url, inLanguage: 'fr-FR' },
    {
      '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: SITE_NAME, url,
      applicationCategory: 'BusinessApplication', operatingSystem: 'Web', inLanguage: 'fr-FR',
      description: `${SITE_DESCRIPTOR}. Percentiles par rôle, profils similaires, analyse d'équipe, liste de suivi et rapports de scouting.`,
    },
  ];
}

/** Balises de l'en-tête d'une page publique (titre, description, robots, canonique, Open Graph, X, JSON-LD) */
export function headTags({ route, origin, indexable }: HeadInput): string {
  const title = escapeHtml(route.title);
  const description = escapeHtml(route.description);
  const url = origin ? `${origin}${route.path}` : null;
  const image = origin ? `${origin}${SOCIAL_IMAGE_PATH}` : null;
  const tags = [
    `<title>${title}</title>`,
    `<meta name="description" content="${description}" />`,
    `<meta name="robots" content="${robotsDirective(route, indexable)}" />`,
    url ? `<link rel="canonical" href="${escapeHtml(url)}" />` : '',
    '<meta property="og:type" content="website" />',
    `<meta property="og:site_name" content="${SITE_NAME}" />`,
    '<meta property="og:locale" content="fr_FR" />',
    `<meta property="og:title" content="${title}" />`,
    `<meta property="og:description" content="${description}" />`,
    url ? `<meta property="og:url" content="${escapeHtml(url)}" />` : '',
    image ? `<meta property="og:image" content="${escapeHtml(image)}" />` : '',
    image ? '<meta property="og:image:type" content="image/png" />' : '',
    image ? `<meta property="og:image:width" content="${SOCIAL_IMAGE.width}" />` : '',
    image ? `<meta property="og:image:height" content="${SOCIAL_IMAGE.height}" />` : '',
    image ? `<meta property="og:image:alt" content="${escapeHtml(SOCIAL_IMAGE.alt)}" />` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}" />`,
    `<meta name="twitter:title" content="${title}" />`,
    `<meta name="twitter:description" content="${description}" />`,
    image ? `<meta name="twitter:image" content="${escapeHtml(image)}" />` : '',
    image ? `<meta name="twitter:image:alt" content="${escapeHtml(SOCIAL_IMAGE.alt)}" />` : '',
    route.path === '/' && origin ? `<script type="application/ld+json">${jsonLd(structuredData(origin))}</script>` : '',
  ];
  return tags.filter(Boolean).join('\n    ');
}

export function robotsTxt(origin: string | null, indexable: boolean): string {
  const lines = [
    '# Tessera : pages publiques seulement ; application, comptes, API et données sont privés',
    ...(indexable ? [] : ['# Indexation fermée : chaque page publique porte « noindex » (TESSERA_SITE_INDEXING)']),
    'User-agent: *',
    'Allow: /',
    ...ROBOTS_DISALLOW.map(p => `Disallow: ${p}`),
    ...(indexable && origin ? ['', `Sitemap: ${origin}/sitemap.xml`] : []),
  ];
  return `${lines.join('\n')}\n`;
}

export function sitemapXml(origin: string, opts: SiteOptions): string {
  const urls = sitemapRoutes(opts).map(r => `  <url><loc>${escapeHtml(`${origin}${r.path}`)}</loc></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}
