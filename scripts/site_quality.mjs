#!/usr/bin/env node
/**
 * Tessera - contrôle des pages publiques dans un vrai navigateur (Chromium, Playwright) : accessibilité (axe,
 * WCAG 2.2 AA), clavier, mouvement réduit, thèmes, mise en page de 320 à 1 600 px, métadonnées, robots.txt et
 * sitemap.xml, décalages de mise en page mesurés (CLS de laboratoire, pas de données de terrain).
 *
 *   npm run build && npm start                      # ou toute instance servant les pages publiques
 *   npm run check:site -- http://localhost:10000 [--json rapport.json]
 *
 * Aucune session, aucune donnée privée : seules les pages publiques sont visitées. Échoue (code 1) au premier
 * écart de chaque contrôle, avec le détail. Navigateur : celui de Playwright (PLAYWRIGHT_BROWSERS_PATH en local,
 * `npx playwright install chromium` en CI).
 */
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { AxeBuilder } from '@axe-core/playwright';

const args = process.argv.slice(2);
const base = (args.find(a => /^https?:\/\//.test(a)) ?? '').replace(/\/+$/, '');
const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
if (!base) { console.error('Usage : npm run check:site -- http://localhost:10000 [--json rapport.json]'); process.exit(2); }

const ROUTES = ['/', '/features', '/pricing', '/help', '/legal', '/privacy', '/terms'];
const VIEWPORTS = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } };
const THEMES = ['dark', 'light'];
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

const results = { base: '<instance>', axe: [], layout: [], metadata: [], keyboard: [], motion: [], theme: [], files: [], cls: [], clsValues: [], console: [], privacy: [] };
let failed = 0;
const check = (group, name, pass, detail = '') => {
  results[group].push({ name, pass, ...(detail ? { detail } : {}) });
  if (!pass) failed++;
  console.log(`${pass ? 'OK   ' : 'ÉCHEC'}  [${group}] ${name}${detail ? ` : ${detail}` : ''}`);
};

const browser = await chromium.launch();
async function open(path, { viewport = VIEWPORTS.desktop, theme = 'dark', reducedMotion = 'no-preference' } = {}) {
  const ctx = await browser.newContext({ viewport, reducedMotion, deviceScaleFactor: 1 });
  await ctx.addInitScript(t => {
    try { localStorage.setItem('tessera.theme', t); } catch { /* stockage refusé */ }
    // CLS de laboratoire : somme des décalages sans saisie récente
    window.__cls = 0;
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true }); } catch { /* API absente */ }
  }, theme);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  // Requêtes hors de l'origine (mesure d'audience, police, script tiers) : aucune attendue par défaut
  const external = [];
  page.on('request', r => { const u = r.url(); if (!u.startsWith('data:') && !u.startsWith('blob:') && new URL(u).origin !== new URL(base).origin) external.push(u); });
  const res = await page.goto(base + path, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);
  return { ctx, page, res, errors, external };
}

// ----- Accessibilité, métadonnées, mise en page, erreurs : chaque route, deux formats, deux thèmes -----
for (const path of ROUTES) {
  for (const [device, viewport] of Object.entries(VIEWPORTS)) {
    for (const theme of THEMES) {
      const { ctx, page, res, errors, external } = await open(path, { viewport, theme });
      const id = `${path} ${device} ${theme}`;
      check('layout', `${id} répond 200`, res?.status() === 200, String(res?.status()));
      const applied = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      check('theme', `${id} thème appliqué`, applied === theme, applied ?? 'aucun');
      const axe = await new AxeBuilder({ page }).withTags(WCAG).analyze();
      const v = axe.violations.map(x => `${x.id} (${x.nodes.length})`);
      results.axe.push({ route: path, device, theme, violations: axe.violations.map(x => ({ id: x.id, impact: x.impact, nodes: x.nodes.length, help: x.help })), passes: axe.passes.length });
      if (v.length) failed++;
      console.log(`${v.length ? 'ÉCHEC' : 'OK   '}  [axe] ${id} : ${v.length ? v.join(', ') : `0 violation (${axe.passes.length} règles respectées)`}`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      check('layout', `${id} sans défilement horizontal`, overflow <= 0, `${overflow} px`);
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.waitForTimeout(150);
      const cls = await page.evaluate(() => window.__cls);
      results.clsValues.push({ route: path, device, theme, cls: Number(cls.toFixed(4)) });
      check('cls', `${id} CLS de laboratoire < 0,1`, cls < 0.1, cls.toFixed(4));
      check('console', `${id} aucune erreur de console (politique de sécurité comprise)`, errors.length === 0, errors.slice(0, 3).join(' | '));
      // Mesure d'audience désactivée par défaut : même après les clics mesurés (liens data-track), rien ne sort
      await page.evaluate(() => {
        document.addEventListener('click', e => e.preventDefault(), true);
        document.querySelectorAll('[data-track]').forEach(a => a.click());
      });
      await page.waitForTimeout(100);
      const analyticsMeta = await page.evaluate(() => !!document.querySelector('meta[name="tessera-analytics"]'));
      check('privacy', `${id} aucune requête hors de l'origine, aucune balise de mesure`, external.length === 0 && !analyticsMeta, external.slice(0, 3).join(' | '));
      if (device === 'desktop' && theme === 'dark') {
        const meta = await page.evaluate(() => ({
          title: document.title,
          description: document.querySelector('meta[name="description"]')?.getAttribute('content') ?? '',
          robots: document.querySelector('meta[name="robots"]')?.getAttribute('content') ?? '',
          canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') ?? '',
          ogImage: document.querySelector('meta[property="og:image"]')?.getAttribute('content') ?? '',
          twitter: document.querySelector('meta[name="twitter:card"]')?.getAttribute('content') ?? '',
          h1: document.querySelectorAll('h1').length,
          landmarks: ['header', 'main', 'footer', 'nav'].filter(s => document.querySelector(s)).length,
          lang: document.documentElement.lang,
          jsonLd: [...document.querySelectorAll('script[type="application/ld+json"]')].map(s => { try { return JSON.parse(s.textContent ?? ''); } catch { return null; } }),
          imgNoSize: [...document.querySelectorAll('img')].filter(i => !i.getAttribute('width') || !i.getAttribute('height')).length,
        }));
        const canonicalPath = meta.canonical ? new URL(meta.canonical).pathname : '';
        check('metadata', `${path} titre et description`, meta.title.length > 10 && meta.description.length > 50, meta.title);
        check('metadata', `${path} adresse canonique de la route`, canonicalPath === path, canonicalPath);
        check('metadata', `${path} robots`, /noindex|index, follow/.test(meta.robots), meta.robots);
        check('metadata', `${path} Open Graph et X`, meta.ogImage.endsWith('/social/tessera-1200x630.png') && meta.twitter === 'summary_large_image');
        check('metadata', `${path} un h1, repères, langue`, meta.h1 === 1 && meta.landmarks === 4 && meta.lang === 'fr', `h1 ${meta.h1}, repères ${meta.landmarks}`);
        check('metadata', `${path} images à dimensions intrinsèques`, meta.imgNoSize === 0, String(meta.imgNoSize));
        if (path === '/') {
          const graph = meta.jsonLd[0];
          const types = Array.isArray(graph) ? graph.map(d => d['@type']) : [];
          check('metadata', '/ JSON-LD Organization, WebSite, SoftwareApplication', types.join(',') === 'Organization,WebSite,SoftwareApplication', types.join(','));
          check('metadata', '/ JSON-LD sans note, avis ni prix', !/aggregateRating|review|offers|price/i.test(JSON.stringify(graph)));
        } else check('metadata', `${path} pas de JSON-LD hors accueil`, meta.jsonLd.length === 0);
        const image = await page.request.get(meta.ogImage.replace(/^https?:\/\/[^/]+/, base));
        if (path === '/') check('files', 'image de partage 1 200 × 630 servie en PNG', image.status() === 200 && image.headers()['content-type'] === 'image/png');
      }
      await ctx.close();
    }
  }
}

// ----- Mise en page de 320 à 1 600 px -----
// 640 px : 1 280 px zoomés à 200 % ; 320 px : zoom à 400 % (WCAG 1.4.10, refusion)
for (const width of [320, 640, 768, 1024, 1600]) {
  for (const path of ['/', '/pricing']) {
    const { ctx, page } = await open(path, { viewport: { width, height: 900 } });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    check('layout', `${path} à ${width} px sans défilement horizontal`, overflow <= 0, `${overflow} px`);
    await ctx.close();
  }
}

// ----- Clavier -----
{
  const { ctx, page } = await open('/pricing');
  await page.keyboard.press('Tab');
  const skip = await page.evaluate(() => { const a = document.activeElement; const r = a?.getBoundingClientRect(); return { text: a?.textContent?.trim(), visible: !!r && r.top >= 0 && r.bottom <= innerHeight && r.width > 1 }; });
  check('keyboard', 'premier Tab : lien d\'évitement visible', skip.text === 'Aller au contenu' && skip.visible, JSON.stringify(skip));
  await page.keyboard.press('Enter');
  const target = await page.evaluate(() => document.activeElement?.id);
  check('keyboard', 'Entrée : focus sur le contenu principal', target === 'contenu', String(target));
  let invisible = 0, total = 0;
  for (let i = 0; i < 25; i++) {
    await page.keyboard.press('Tab');
    const s = await page.evaluate(() => {
      const a = document.activeElement; if (!a || a === document.body) return null;
      const cs = getComputedStyle(a);
      return { ring: (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) || cs.boxShadow !== 'none' };
    });
    if (!s) continue;
    total++; if (!s.ring) invisible++;
  }
  check('keyboard', 'indicateur de focus visible sur chaque élément atteint au clavier', total > 10 && invisible === 0, `${total} éléments, ${invisible} sans indicateur`);
  await ctx.close();
}
{
  const { ctx, page } = await open('/', { viewport: VIEWPORTS.mobile });
  await page.focus('.site-menu > summary');
  await page.keyboard.press('Enter');
  const open1 = await page.evaluate(() => document.querySelector('.site-menu')?.hasAttribute('open'));
  check('keyboard', 'menu des petits écrans ouvert au clavier', open1 === true);
  await ctx.close();
}

// ----- Thème : bascule -----
{
  const { ctx, page } = await open('/', { theme: 'dark' });
  await page.click('[data-theme-toggle]');
  const after = await page.evaluate(() => ({ theme: document.documentElement.getAttribute('data-theme'), pressed: document.querySelector('[data-theme-toggle]')?.getAttribute('aria-pressed'), stored: localStorage.getItem('tessera.theme') }));
  check('theme', 'bascule : thème clair appliqué, enregistré et annoncé', after.theme === 'light' && after.pressed === 'true' && after.stored === 'light', JSON.stringify(after));
  await ctx.close();
}

// ----- Mouvement réduit -----
{
  const { ctx, page } = await open('/', { reducedMotion: 'reduce' });
  const durations = await page.evaluate(() => [...document.querySelectorAll('.site-cta, .site-faq-sign')].map(e => getComputedStyle(e).transitionDuration));
  check('motion', 'mouvement réduit : aucune transition perceptible (≤ 1 ms)', durations.length > 0 && durations.every(d => d.split(',').every(x => parseFloat(x) <= 0.001)), [...new Set(durations)].join(' '));
  const animated = await page.evaluate(() => document.getAnimations().length);
  check('motion', 'aucune animation en cours', animated === 0, String(animated));
  await ctx.close();
}

// ----- robots.txt et sitemap.xml -----
{
  const ctx = await browser.newContext();
  const robots = await ctx.request.get(`${base}/robots.txt`);
  const text = await robots.text();
  check('files', 'robots.txt : 200, application, comptes, API et données exclus', robots.status() === 200 && ['/api/', '/data/', '/cdn/', '/auth/', '/compte', '/login'].every(p => text.includes(`Disallow: ${p}\n`)));
  const sitemap = await ctx.request.get(`${base}/sitemap.xml`);
  const xml = await sitemap.text();
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1]).pathname);
  check('files', 'sitemap.xml : XML valide, pages publiques finies seulement', sitemap.status() === 200 && xml.startsWith('<?xml') && locs.length >= 4 && !locs.some(p => /legal|privacy|terms|compte|login|api|data/.test(p)), locs.join(' '));
  for (const p of locs) {
    const r = await ctx.request.get(base + p, { maxRedirects: 0 });
    check('files', `entrée du plan du site ${p} : 200`, r.status() === 200, String(r.status()));
  }
  for (const p of ['/data/index.json', '/api/auth/session', '/index.html']) {
    const r = await ctx.request.get(base + p, { maxRedirects: 0 });
    const body = await r.text();
    check('files', `${p} reste privé`, p === '/api/auth/session' ? /"authenticated":false/.test(body) : r.status() !== 200, String(r.status()));
  }
  await ctx.close();
}

await browser.close();
if (jsonOut) writeFileSync(jsonOut, `${JSON.stringify({ ...results, failed }, null, 2)}\n`);
console.log(failed ? `\n${failed} contrôle(s) en échec.` : '\nPages publiques conformes aux contrôles.');
process.exit(failed ? 1 : 0);
