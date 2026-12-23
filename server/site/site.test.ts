/**
 * Pages publiques servies par le garde : serveur HTTP réel, identités d'un service de comptes simulé (en-tête de
 * test), build factice. Vérifie que les pages publiques n'ouvrent rien de privé, que l'accueil reste l'application
 * pour un compte connecté, et que le bundle du site n'embarque aucun code de l'application.
 */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { AccountIdentity, AccountService } from '../account/service';
import { pendingFeatures } from '../entitlements/plans';
import { createPrivateServer, publicAssetsFromManifest, requestOrigin } from '../privateServer';
import { acceptedEncoding, composePage, contactEmailFrom, createSiteService, type SiteConfig } from './service';
import { renderSitePage } from './render';
import { SITE_ROUTES } from '../../components/site/routes';

const TEMPLATE = '<!doctype html><html lang="fr"><head><!--site-head--><title>Repli</title><!--/site-head--></head><body class="site-body"><!--site-body--><script type="module" src="/assets/site-1.js"></script></body></html>';
let root: string;
beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), 'tessera-site-'));
  mkdirSync(path.join(root, 'dist/assets'), { recursive: true });
  mkdirSync(path.join(root, 'dist/.vite'), { recursive: true });
  mkdirSync(path.join(root, 'dist/social'), { recursive: true });
  mkdirSync(path.join(root, 'data'), { recursive: true });
  writeFileSync(path.join(root, 'dist/index.html'), '<html>APPLICATION PRIVÉE</html>');
  writeFileSync(path.join(root, 'dist/login.html'), '<html>CONNEXION</html>');
  writeFileSync(path.join(root, 'dist/site.html'), TEMPLATE);
  writeFileSync(path.join(root, 'dist/social/tessera-1200x630.png'), Buffer.from('PNG-fixture'));
  ['main-1.js', 'login-1.js', 'site-1.js', 'shared-1.js', 'site-1.css'].forEach(f => writeFileSync(path.join(root, 'dist/assets', f), `/* ${f} */`));
  writeFileSync(path.join(root, 'dist/.vite/manifest.json'), JSON.stringify({
    'index.html': { file: 'assets/main-1.js', src: 'index.html', isEntry: true, imports: ['_shared'] },
    'login.html': { file: 'assets/login-1.js', src: 'login.html', isEntry: true, imports: ['_shared'] },
    'site.html': { file: 'assets/site-1.js', src: 'site.html', isEntry: true, css: ['assets/site-1.css'] },
    _shared: { file: 'assets/shared-1.js' },
  }));
  writeFileSync(path.join(root, 'data/joueurs.json'), '{"rows":[["Attaquant Fixture"]]}');
});
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

const servers: Server[] = [];
afterEach(async () => { await Promise.all(servers.splice(0).map(s => new Promise<void>(r => s.close(() => r())))); });

type Who = 'actif' | 'enAttente';
const ids: Record<Who, string> = { actif: randomUUID(), enAttente: randomUUID() };

async function start(config: Partial<SiteConfig> = {}, withSite = true): Promise<string> {
  const identify = async (req: IncomingMessage): Promise<AccountIdentity | null> => {
    const who = String(req.headers['x-test-user'] ?? '') as Who;
    if (!ids[who]) return null;
    const status = who === 'actif' ? 'active' : 'pending';
    return { provider: 'supabase', userId: ids[who], sessionId: randomUUID(), email: `${who}@exemple.invalid`, displayName: 'Scout fictif', status, owner: false, appAccess: status === 'active' };
  };
  const accounts = { identify, handle: async (_req: IncomingMessage, res: ServerResponse) => { res.statusCode = 404; res.end('{}'); return true; }, clearCookies: () => {} } as unknown as AccountService;
  const site = createSiteService({ indexable: false, contactEmail: null, signUpOpen: false, withheld: pendingFeatures([]), publicOrigin: null, ...config }, {
    template: () => readFileSync(path.join(root, 'dist/site.html'), 'utf8'), render: renderSitePage,
    requestOrigin: req => requestOrigin(req, { trustProxy: true }), cache: true,
  });
  const handler = createPrivateServer({
    mode: 'production', auth: null, authMode: 'supabase', accounts, distDir: path.join(root, 'dist'), dataDir: path.join(root, 'data'),
    secureCookies: true, trustProxy: true, hsts: false, cdn: 'proxy', log: () => {}, ...(withSite ? { site } : {}),
  });
  const server = createServer((req, res) => { void handler(req, res); });
  servers.push(server);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const get = (base: string, p: string, headers: Record<string, string> = {}, method = 'GET') => fetch(`${base}${p}`, { method, headers, redirect: 'manual' });

describe('pages publiques servies par le garde', () => {
  it('visiteur sans session : accueil, fonctionnalités, offres, aide et projets légaux en 200, sans code de l\'application', async () => {
    const base = await start();
    for (const r of SITE_ROUTES.filter(r => r.path !== '/contact')) {
      const res = await get(base, r.path, { Accept: 'text/html' });
      expect(res.status, r.path).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/html; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-cache');
      expect(res.headers.get('vary')).toContain('Cookie');
      expect(res.headers.get('content-security-policy')).toContain("script-src 'self'");
      const html = await res.text();
      expect(html).toContain(`<title>${r.title.replace(/'/g, '&#39;')}</title>`);
      expect(html).not.toContain('Repli');
      expect(html).not.toMatch(/APPLICATION PRIVÉE|main-1\.js|shared-1\.js|Attaquant Fixture|ScoutVision/);
      expect(html).toContain('id="contenu"');
      expect(res.headers.get('set-cookie')).toBeNull();
    }
  });

  it('indexation fermée par défaut : noindex dans la page et dans l\'en-tête ; ouverte : en-tête retiré', async () => {
    const closed = await start();
    const a = await get(closed, '/pricing');
    expect(a.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(await a.text()).toContain('<meta name="robots" content="noindex, nofollow" />');
    const open = await start({ indexable: true, publicOrigin: 'https://tessera.exemple.test' });
    const b = await get(open, '/pricing');
    expect(b.headers.get('x-robots-tag')).toBeNull();
    const html = await b.text();
    expect(html).toContain('<link rel="canonical" href="https://tessera.exemple.test/pricing" />');
    expect((await get(open, '/terms')).headers.get('x-robots-tag')).toBe('noindex, follow');
    // Application et connexion : toujours exclues de l'indexation
    expect((await get(open, '/login')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('origine de la requête : hôte et protocole transmis par le proxy, hôte invalide ignoré', async () => {
    const base = await start({ indexable: true });
    const html = await (await get(base, '/features', { 'X-Forwarded-Proto': 'https' })).text();
    expect(html).toMatch(/<link rel="canonical" href="https:\/\/127\.0\.0\.1:\d+\/features" \/>/);
  });

  it('compte connecté : l\'accueil reste l\'application ; compte sans accès : page du compte ; pages publiques ouvertes à tous', async () => {
    const base = await start();
    const app = await get(base, '/', { 'x-test-user': 'actif', Accept: 'text/html' });
    expect(app.status).toBe(200);
    expect(await app.text()).toContain('APPLICATION PRIVÉE');
    const pending = await get(base, '/', { 'x-test-user': 'enAttente', Accept: 'text/html' });
    expect(pending.status).toBe(302);
    expect(pending.headers.get('location')).toBe('/compte');
    const features = await get(base, '/features', { 'x-test-user': 'actif' });
    expect(features.status).toBe(200);
    expect(await features.text()).toContain('Fonctionnalités');
  });

  it('rien de privé ne s\'ouvre : API, données, index.html et routes de l\'application restent fermés', async () => {
    const base = await start();
    expect((await get(base, '/data/joueurs.json')).status).toBe(401);
    expect((await get(base, '/api/scout-report', {}, 'POST')).status).toBe(401);
    expect((await get(base, '/assets/main-1.js')).status).toBe(401);
    const idx = await get(base, '/index.html', { Accept: 'text/html' });
    expect(idx.status).toBe(302);
    const deep = await get(base, '/joueurs/fiche', { Accept: 'text/html' });
    expect(deep.status).toBe(302);
    expect(deep.headers.get('location')).toMatch(/^\/compte\/connexion/);
    // Fichiers du site et image de partage : publics
    expect((await get(base, '/assets/site-1.js')).status).toBe(200);
    expect((await get(base, '/assets/site-1.css')).status).toBe(200);
    expect((await get(base, '/social/tessera-1200x630.png')).status).toBe(200);
  });

  it('méthodes : GET et HEAD seulement ; HEAD sans corps ; ETag et 304', async () => {
    const base = await start();
    const post = await get(base, '/features', {}, 'POST');
    expect(post.status).toBe(405);
    expect(post.headers.get('allow')).toBe('GET, HEAD');
    const head = await get(base, '/features', {}, 'HEAD');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    const etag = (await get(base, '/features')).headers.get('etag')!;
    expect((await get(base, '/features', { 'If-None-Match': etag })).status).toBe(304);
    const gz = await fetch(`${base}/features`, { headers: { 'Accept-Encoding': 'gzip' } });
    expect(gz.headers.get('content-encoding')).toBe('gzip');
  });

  it('compression : Brotli pour les pages si le navigateur l\'accepte, gzip sinon ; même contenu, même ETag', async () => {
    const base = await start();
    const plain = await fetch(`${base}/`, { headers: { 'Accept-Encoding': 'identity' } });
    expect(plain.headers.get('content-encoding')).toBeNull();
    const br = await fetch(`${base}/`, { headers: { 'Accept-Encoding': 'gzip, deflate, br' } });
    expect(br.headers.get('content-encoding')).toBe('br');
    expect(br.headers.get('etag')).toBe(plain.headers.get('etag'));
    expect(br.headers.get('vary')).toContain('Accept-Encoding');
    expect(await br.text()).toBe(await plain.text());
    const refused = await fetch(`${base}/`, { headers: { 'Accept-Encoding': 'br;q=0, gzip' } });
    expect(refused.headers.get('content-encoding')).toBe('gzip');
    // robots.txt et sitemap.xml : jamais Brotli (gzip au-delà de 1 Ko ; tous deux plus courts, donc envoyés tels quels)
    for (const file of ['/robots.txt', '/sitemap.xml']) {
      const res = await fetch(`${base}${file}`, { headers: { 'Accept-Encoding': 'br, gzip' } });
      expect(res.status, file).toBe(200);
      expect(res.headers.get('content-encoding'), file).toBeNull();
    }
  });

  it('négociation de l\'encodage', () => {
    expect(acceptedEncoding('gzip, deflate, br, zstd', true)).toBe('br');
    expect(acceptedEncoding('gzip, deflate, br, zstd', false)).toBe('gzip');
    expect(acceptedEncoding('BR;q=0.5', true)).toBe('br');
    expect(acceptedEncoding('br;q=0, gzip;q=1', true)).toBe('gzip');
    expect(acceptedEncoding('gzip;q=0', true)).toBeNull();
    expect(acceptedEncoding(['deflate', 'gzip'], true)).toBe('gzip');
    expect(acceptedEncoding(undefined, true)).toBeNull();
    expect(acceptedEncoding('', true)).toBeNull();
  });

  it('robots.txt et sitemap.xml publics ; page Contact seulement avec une adresse publiée', async () => {
    const base = await start();
    const robots = await get(base, '/robots.txt');
    expect(robots.status).toBe(200);
    expect(await robots.text()).toContain('Disallow: /api/');
    const sitemap = await get(base, '/sitemap.xml');
    expect(sitemap.headers.get('content-type')).toBe('application/xml; charset=utf-8');
    expect(await sitemap.text()).not.toContain('/contact');
    expect((await get(base, '/contact', { Accept: 'text/html' })).status).toBe(302);
    const withContact = await start({ contactEmail: 'contact@exemple.test' });
    const contact = await get(withContact, '/contact');
    expect(contact.status).toBe(200);
    expect(await contact.text()).toContain('mailto:contact@exemple.test');
  });

  it('sans service de site : comportement historique (accueil anonyme → connexion)', async () => {
    const base = await start({}, false);
    const res = await get(base, '/', { Accept: 'text/html' });
    expect(res.status).toBe(302);
    expect((await get(base, '/features', { Accept: 'text/html' })).status).toBe(302);
    expect((await get(base, '/assets/site-1.js')).status).toBe(401);
  });
});

describe('contenu des pages', () => {
  const ctx = { contactEmail: null, signUpOpen: false, withheld: pendingFeatures([]) };
  const page = (p: string) => renderSitePage(SITE_ROUTES.find(r => r.path === p)!, ctx);

  it('aucun prix, aucun client, aucune note inventée ; profil d\'exemple signalé comme fictif', () => {
    // Texte visible seulement (balises retirées)
    const all = SITE_ROUTES.map(r => renderSitePage(r, ctx).replace(/<[^>]+>/g, ' ')).join('\n');
    expect(all).not.toMatch(/€|\bEUR\b|\$\d|\/ ?mois|témoignage|nos clients|ils nous font confiance|certifi|conforme au RGPD|ISO 27001|SOC 2|\d+ ?% de précision/i);
    expect(page('/')).toContain('Profil fictif');
  });

  it('phase 5F : chaque page cite la source des données football et les titulaires des photos et logos', () => {
    for (const r of SITE_ROUTES) {
      const html = renderSitePage(r, ctx);
      expect(html, r.path).toContain('data-attribution');
      // Espaces insécables de la typographie française (server/site/typography.ts) : même texte à l'écran
      expect(html.replace(/\u00a0/g, ' '), r.path).toContain('Données football : PitchAPI. Photos et logos : propriété de leurs titulaires.');
    }
  });

  it('accueil (phase 5D-R) : les neuf sections dans l\'ordre du récit (accroche avec proposition et dossier en tête, appel final en dernier) ; un seul h1 par page', () => {
    for (const r of SITE_ROUTES) expect(renderSitePage(r, ctx).match(/<h1\b/g), r.path).toHaveLength(1);
    const home = page('/');
    const ids = [...home.matchAll(/<section[^>]*aria-labelledby="([^"]+)"/g)].map(m => m[1]);
    expect(ids).toEqual(['accroche', 'signal-titre', 'parcours-titre', 'comparaison-titre', 'travail-titre', 'apercus-titre', 'gouvernance-titre', 'methode-titre', 'fin-titre']);
    const at = (needle: string) => home.indexOf(needle);
    expect(at('class="site-lead')).toBeLessThan(at('id="dossier-titre"'));
    expect(at('id="dossier-titre"')).toBeLessThan(at('id="signal-titre"'));
    expect(at('id="preuve-titre"')).toBeGreaterThan(at('id="methode-titre"'));
  });

  it('titres sans niveau sauté, sur chaque page (Contact compris)', () => {
    for (const r of SITE_ROUTES) {
      const levels = [...renderSitePage(r, { ...ctx, contactEmail: 'contact@exemple.test' }).matchAll(/<h([1-6])\b/g)].map(m => Number(m[1]));
      expect(levels[0], r.path).toBe(1);
      levels.forEach((l, i) => { if (i > 0) expect(l, `${r.path} : h${levels[i - 1]} puis h${l}`).toBeLessThanOrEqual(levels[i - 1] + 1); });
    }
  });

  it('pages légales : bandeau « Projet, non validé » ; pages finies sans bandeau', () => {
    ['/legal', '/privacy', '/terms'].forEach(p => expect(page(p)).toContain('Projet, non validé.'));
    ['/', '/features', '/pricing', '/help'].forEach(p => expect(page(p)).not.toContain('Projet, non validé.'));
  });

  it('inscriptions fermées : aucun lien d\'inscription ; ouvertes : lien d\'inscription', () => {
    expect(page('/pricing')).not.toContain('/compte/inscription');
    expect(renderSitePage(SITE_ROUTES.find(r => r.path === '/pricing')!, { ...ctx, signUpOpen: true })).toContain('href="/compte/inscription"');
  });
});

describe('assemblage et configuration', () => {
  it('gabarit sans marqueurs refusé ; remplacement littéral (aucun motif $ interprété)', () => {
    expect(() => composePage('<html></html>', 'h', 'b')).toThrow();
    expect(composePage(TEMPLATE, '<title>$&</title>', '<p>$1</p>')).toContain('<title>$&</title>');
  });

  it('adresse de contact : valeur absente ou mal formée ignorée', () => {
    expect(contactEmailFrom(' contact@exemple.test ')).toBe('contact@exemple.test');
    ['', undefined, 'pas-une-adresse', 'a@b', '"x"@exemple.test', 'x@exemple.test<script>'].forEach(v => expect(contactEmailFrom(v)).toBeNull());
  });

  it('fichiers publics du manifeste : connexion et site, jamais l\'application', () => {
    const files = publicAssetsFromManifest(path.join(root, 'dist'));
    expect([...files].sort()).toEqual(['/assets/login-1.js', '/assets/shared-1.js', '/assets/site-1.css', '/assets/site-1.js']);
  });
});

describe('frontière du bundle du site', () => {
  /** Modules locaux atteints depuis site.ts (imports statiques et dynamiques) */
  const graph = (entry: string, seen = new Set<string>()): Set<string> => {
    if (seen.has(entry)) return seen;
    seen.add(entry);
    const src = readFileSync(entry, 'utf8');
    for (const m of src.matchAll(/(?:import|export)[^'"]*?from\s*['"](\.[^'"]+)['"]|import\s*\(?\s*['"](\.[^'"]+)['"]/g)) {
      const spec = m[1] ?? m[2];
      const base = path.resolve(path.dirname(entry), spec);
      const file = ['', '.ts', '.tsx', '/index.ts'].map(e => base + e).find(f => { try { return readFileSync(f) && true; } catch { return false; } });
      if (file && /\.(ts|tsx)$/.test(file)) graph(file, seen);
    }
    return seen;
  };

  it('site.ts n\'importe que le thème, les feuilles de style, l\'adaptateur de mesure et le filtre de la FAQ', () => {
    const rootDir = path.resolve(__dirname, '../..');
    const files = [...graph(path.join(rootDir, 'site.ts'))].map(f => path.relative(rootDir, f)).sort();
    expect(files).toEqual(['components/site/analytics.ts', 'components/site/faqFilter.ts', 'components/site/routes.ts', 'site.ts', 'theme/theme.ts', 'theme/tokens.generated.ts']);
  });
});
