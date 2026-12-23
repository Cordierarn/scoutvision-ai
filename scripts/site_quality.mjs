#!/usr/bin/env node
/**
 * Tessera - contrôle des pages publiques dans un vrai navigateur (Chromium, Playwright) : accessibilité (axe,
 * WCAG 2.2 AA), clavier, cibles de 44 × 44 px, mouvement réduit (sur chaque route : ni animation ni élément collé),
 * séquence de l'accueil (texte collé sur grand écran seulement, transform seulement, aucune boucle, tuile du fil animée
 * pendant le collage), assemblage sans chevauchement, alignements et coupures de l'accueil, en-tête centré, recherche de la
 * FAQ, thèmes, mise en page de 320 à 1 600 px (pied de page compris), métadonnées, robots.txt et sitemap.xml,
 * décalages de mise en page mesurés (CLS de laboratoire, pas de données de terrain).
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
      // Plage de nombres insécable (server/site/typography.ts) : dans le fil du texte ; élément d'une boîte flex ou
      // grille, elle prendrait l'écart de la boîte (« Élian Torvel ·  2025-26 »)
      const flexRanges = await page.evaluate(() => [...document.querySelectorAll('.site-nobr')]
        .filter(s => /flex|grid/.test(getComputedStyle(s.parentElement).display)).map(s => s.parentElement.textContent.trim().slice(0, 40)));
      check('layout', `${id} plages de nombres dans le fil du texte`, flexRanges.length === 0, flexRanges.join(' | '));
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

// ----- Mouvement réduit : sur chaque route, ni transition, ni animation, ni élément collé (phase 5D-R) -----
// Jusqu'au bas réel : la hauteur change pendant le défilement (rendu différé des sections)
const scrollThrough = page => page.evaluate(async () => {
  for (let y = 0; y <= document.documentElement.scrollHeight; y += innerHeight) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 30)); }
});
for (const path of ROUTES) {
  const { ctx, page } = await open(path, { reducedMotion: 'reduce' });
  await scrollThrough(page);
  const s = await page.evaluate(() => ({
    durations: [...document.querySelectorAll('.site-cta, .site-faq-sign')].map(e => getComputedStyle(e).transitionDuration),
    animations: document.getAnimations().length,
    sticky: [...document.querySelectorAll('main *')].filter(e => getComputedStyle(e).position === 'sticky').length,
  }));
  check('motion', `${path} mouvement réduit : aucune transition perceptible (≤ 1 ms)`, s.durations.length > 0 && s.durations.every(d => d.split(',').every(x => parseFloat(x) <= 0.001)), [...new Set(s.durations)].join(' '));
  check('motion', `${path} mouvement réduit : aucune animation, aucun élément collé`, s.animations === 0 && s.sticky === 0, `${s.animations} animation(s), ${s.sticky} élément(s) collé(s)`);
  // La règle globale de styles/index.css raccourcit les transitions sans les supprimer : changer de thème en lançait
  // une sur chaque élément (propriété par défaut all). Les pages publiques n'en lancent aucune.
  const runs = await page.evaluate(async () => {
    let n = 0;
    const count = () => { n++; };
    document.addEventListener('transitionrun', count, true);
    document.querySelector('[data-theme-toggle]')?.click();
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    document.removeEventListener('transitionrun', count, true);
    return n;
  });
  check('motion', `${path} mouvement réduit : la bascule de thème ne lance aucune transition`, runs === 0, `${runs} transition(s)`);
  await ctx.close();
}

// ----- Ancres internes : la cible arrive en haut de la vue malgré le rendu différé des sections -----
{
  const { ctx, page } = await open('/help', { viewport: VIEWPORTS.desktop });
  for (const id of ['faq-titre', 'etapes-titre']) {
    await page.click(`main a[href="#${id}"]`);
    await page.waitForTimeout(300);
    const top = await page.evaluate(i => Math.round(document.getElementById(i).getBoundingClientRect().top), id);
    check('layout', `/help ancre #${id} : cible en haut de la vue (0 à 160 px)`, top >= 0 && top <= 160, `${top} px`);
  }
  await ctx.close();
}

// ----- Rendu différé (content-visibility) : pour le premier affichage seulement (phase 5D-R) -----
// Règles de la feuille : site.ts bloqué, les blocs restent sautés (sur /features, étapes 2 à 6 et « Méthode » sous
// 1 024 px ; sur l'accueil, les sections après l'ouverture et les étapes du récit). Avec site.ts : tous mis en page après
// le chargement, sinon Chromium les retire de l'arbre d'accessibilité (titres et liens absents des lecteurs d'écran).
const SITE_SCRIPT = /\/(assets\/site-[^/]*\.js|site\.ts)(\?.*)?$/;
const deferredIn = page => page.evaluate(() => [...document.querySelectorAll('main *')].filter(e => getComputedStyle(e).contentVisibility === 'auto').length);
async function openWithoutScript(path, viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1 });
  await ctx.route(SITE_SCRIPT, route => route.abort());
  const page = await ctx.newPage();
  await page.goto(base + path, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  return { ctx, page };
}
const axHeadings = async (ctx, page) => {
  const cdp = await ctx.newCDPSession(page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  const shown = nodes.filter(n => !n.ignored && n.role?.value === 'heading').length;
  return { shown, dom: await page.evaluate(() => document.querySelectorAll('h1, h2, h3, h4').length) };
};
for (const [path, width, height, expected] of [['/features', 320, 640, 6], ['/features', 390, 844, 6], ['/features', 740, 360, 6], ['/features', 768, 1024, 6], ['/features', 1023, 768, 6], ['/features', 1024, 900, 0], ['/features', 1440, 900, 0], ['/', 390, 844, 13], ['/', 1440, 900, 13]]) {
  const id = `${path} ${width} × ${height}`;
  {
    const { ctx, page } = await openWithoutScript(path, { width, height });
    const n = await deferredIn(page);
    check('layout', `${id} rendu différé (feuille seule) : ${expected} bloc(s) en content-visibility auto`, n === expected, `${n}`);
    // Contour de focus des liens d'un bloc encore sauté : entier dans ce bloc (le confinement de peinture le couperait)
    const cut = [];
    for (let i = 0; i < 60 && expected > 0; i++) {
      await page.keyboard.press('Tab');
      const r = await page.evaluate(() => {
        const a = document.activeElement;
        let p = a?.parentElement;
        while (p && getComputedStyle(p).contentVisibility !== 'auto') p = p.parentElement;
        if (!a || !p) return null;
        const cs = getComputedStyle(a), reach = parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset);
        const e = a.getBoundingClientRect(), b = p.getBoundingClientRect();
        const inside = e.left - reach >= b.left && e.right + reach <= b.right && e.top - reach >= b.top && e.bottom + reach <= b.bottom;
        return { text: a.textContent.trim().slice(0, 30), inside, visible: e.top >= 0 && e.bottom <= innerHeight };
      });
      if (r && (!r.inside || !r.visible)) cut.push(`${r.text}${r.inside ? '' : ' (contour coupé)'}${r.visible ? '' : ' (hors de la vue)'}`);
      if (await page.evaluate(() => document.activeElement?.closest('footer'))) break;
    }
    if (expected > 0) check('keyboard', `${id} rendu différé (feuille seule) : contour de focus entier et visible dans les blocs sautés`, cut.length === 0, cut.join(' | '));
    await page.emulateMedia({ media: 'print' });
    const printed = await deferredIn(page);
    check('layout', `${id} impression : aucun bloc en content-visibility auto`, printed === 0, `${printed}`);
    await ctx.close();
  }
  {
    const { ctx, page } = await open(path, { viewport: { width, height } });
    await page.waitForTimeout(400);
    const n = await deferredIn(page);
    const ax = await axHeadings(ctx, page);
    check('layout', `${id} après le chargement : aucun bloc sauté, tous les titres dans l'arbre d'accessibilité`, n === 0 && ax.shown === ax.dom, `${n} bloc(s) sauté(s), ${ax.shown} titre(s) sur ${ax.dom}`);
    // Touche Fin : le bas de la page est atteint
    await page.keyboard.press('End');
    await page.waitForTimeout(600);
    const end = await page.evaluate(() => [Math.round(scrollY + innerHeight), document.documentElement.scrollHeight]);
    check('keyboard', `${id} touche Fin : bas de la page atteint`, end[0] >= end[1] - 1, end.join(' / '));
    await ctx.close();
  }
  {
    const { ctx, page } = await open(path, { viewport: { width, height } });
    const cls0 = await page.evaluate(() => window.__cls);
    await scrollThrough(page);
    await page.waitForTimeout(200);
    const cls = await page.evaluate(() => window.__cls) - cls0;
    check('cls', `${id} aucun décalage pendant un défilement complet (< 0,01)`, cls < 0.01, cls.toFixed(4));
    await ctx.close();
  }
}
// Position restaurée au rechargement : même contenu au même endroit (site.ts met tout en page avant qu'elle soit appliquée)
const centerProbe = page => page.evaluate(() => {
  const e = document.elementFromPoint(innerWidth / 2, innerHeight / 2)?.closest('h2, h3, p, li, figure, section');
  return { y: Math.round(scrollY), text: (e?.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40), top: Math.round(e?.getBoundingClientRect().top ?? 0) };
});
for (const [path, width, height] of [['/', 390, 844], ['/features', 390, 844], ['/features', 844, 390], ['/features', 1023, 800]]) {
  const { ctx, page } = await open(path, { viewport: { width, height } });
  const off = [];
  for (const f of [0.3, 0.55, 0.75]) {
    await page.goto(base + path, { waitUntil: 'load' });
    await page.evaluate(async f => {
      const y = Math.round((document.documentElement.scrollHeight - innerHeight) * f);
      for (let t = 0; t <= y; t += innerHeight / 2) { scrollTo(0, t); await new Promise(r => setTimeout(r, 40)); }
      scrollTo(0, y); await new Promise(r => setTimeout(r, 300));
    }, f);
    const before = await centerProbe(page);
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(800);
    const after = await centerProbe(page);
    if (before.text !== after.text || Math.abs(before.top - after.top) > 2 || Math.abs(before.y - after.y) > 1) off.push(`${before.y} → ${after.y} « ${before.text} » → « ${after.text} »`);
  }
  check('layout', `${path} ${width} × ${height} rechargement : même contenu au même endroit`, off.length === 0, off.join(' | '));
  await ctx.close();
}
// Bascule de thème : au pointeur, les blocs repassent en rendu différé le temps du changement puis sont remis en page
// (tous dans l'arbre d'accessibilité 1,5 s après, aucun décalage) ; au clavier, arbre complet dès la bascule
for (const [path, width, height] of [['/', 1440, 900], ['/', 390, 844], ['/features', 390, 844]]) {
  const id = `${path} ${width} × ${height}`;
  for (const how of ['pointeur', 'clavier']) {
    const { ctx, page } = await open(path, { viewport: { width, height } });
    await page.waitForTimeout(400);
    const before = await page.evaluate(() => [document.documentElement.dataset.theme, window.__cls]);
    const toggle = page.locator('[data-theme-toggle]').first();
    if (how === 'pointeur') await toggle.click();
    else { await toggle.focus(); await page.keyboard.press('Enter'); }
    const now = await axHeadings(ctx, page);
    if (how === 'clavier') check('keyboard', `${id} bascule de thème au clavier : tous les titres restent dans l'arbre d'accessibilité`, now.shown === now.dom, `${now.shown} titre(s) sur ${now.dom}`);
    await page.waitForTimeout(1500);
    const n = await deferredIn(page);
    const ax = await axHeadings(ctx, page);
    const after = await page.evaluate(() => [document.documentElement.dataset.theme, window.__cls]);
    check('layout', `${id} bascule de thème (${how}) : thème changé, aucun bloc sauté ensuite, tous les titres dans l'arbre d'accessibilité, aucun décalage`, after[0] !== before[0] && n === 0 && ax.shown === ax.dom && after[1] - before[1] < 0.001, `${before[0]} → ${after[0]}, ${n} bloc(s) sauté(s), ${ax.shown} titre(s) sur ${ax.dom}, CLS ${(after[1] - before[1]).toFixed(4)}`);
    await ctx.close();
  }
}
{
  const { ctx, page } = await open('/features', { viewport: { width: 768, height: 1024 } });
  const axe = await new AxeBuilder({ page }).withTags(WCAG).analyze();
  check('layout', '/features 768 × 1 024 : axe sans violation', axe.violations.length === 0, axe.violations.map(x => x.id).join(' '));
  await ctx.close();
}

// ----- Séquence de l'accueil : texte collé sur grand écran seulement, transform seulement, aucune boucle -----
for (const [device, viewport] of Object.entries(VIEWPORTS)) {
  const { ctx, page } = await open('/', { viewport });
  await scrollThrough(page);
  const s = await page.evaluate(() => {
    const allowed = new Set(['offset', 'computedOffset', 'easing', 'composite', 'transform', 'translate', 'scale']);
    const anims = document.getAnimations();
    return {
      steps: document.querySelectorAll('.site-narr-step').length,
      sticky: [...document.querySelectorAll('.site-narr-text')].filter(e => getComputedStyle(e).position === 'sticky').length,
      infinite: anims.filter(a => a.effect?.getTiming().iterations === Infinity).length,
      otherProps: [...new Set(anims.flatMap(a => (a.effect?.getKeyframes() ?? []).flatMap(k => Object.keys(k))).filter(k => !allowed.has(k)))],
    };
  });
  const pinned = device === 'desktop' ? s.steps : 0;
  check('motion', `/ ${device} : cinq étapes, ${pinned} texte(s) collé(s)`, s.steps === 5 && s.sticky === pinned, `${s.steps} étapes, ${s.sticky} collé(s)`);
  check('motion', `/ ${device} : animations en transform seulement, aucune boucle`, s.infinite === 0 && s.otherProps.length === 0, `${s.infinite} boucle(s) ${s.otherProps.join(' ')}`);
  await ctx.close();
}

// ----- Accueil, seconde relecture visuelle (phase 5D-R) : assemblage sans chevauchement, alignements, coupures -----
// Assemblage : à chaque instant (241 images de l'animation suspendue), aucune pièce ne traverse une voisine ni un
// libellé du dossier ; pièces : intitulés et corps alignés sur chaque rangée ; palier et valeur sur la même ligne
// dès 640 px (dessous, le palier passe sous la valeur) ; aucun rapport, unité ou légende coupé.
const NO_BREAK = ['\\d sur \\d', '\\d (minutes|matchs)', 'bande \\d+-\\d+', '\\d+ (à|et) (\\d+|plus|moins) : [a-zé ]+', 'sur 100', 'Étape \\d', '\\d+ × \\d+ m'];
for (const width of [320, 520, 768, 1000, 1024, 1440]) {
  const { ctx, page } = await open('/', { viewport: { width, height: 900 } });
  const s = await page.evaluate(pats => {
    const meets = (a, b, m = 0.01) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > m && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.01;
    const anims = document.getAnimations().filter(a => a.timeline === document.timeline);
    anims.forEach(a => a.pause());
    const total = Math.max(0, ...anims.map(a => { const t = a.effect.getComputedTiming(); return (t.delay || 0) + (t.activeDuration || 0); }));
    const tiles = [...document.querySelectorAll('.site-dossier .site-tile, .site-dossier .site-frag')];
    const labels = [...document.querySelectorAll('.site-dossier :is(.site-tess-family, .site-tess-title, h3, .site-flag)')].filter(l => !tiles.some(t => t.contains(l)));
    const hits = [];
    for (let k = 0; k <= 240 && hits.length < 3; k++) {
      anims.forEach(a => { a.currentTime = total * k / 240; });
      const r = tiles.map(e => e.getBoundingClientRect());
      r.forEach((a, i) => r.slice(i + 1).forEach((b, j) => { if (meets(a, b)) hits.push(`pièces ${i} et ${i + j + 1} à ${Math.round(total * k / 240)} ms`); }));
      for (const l of labels) { const rg = document.createRange(); rg.selectNodeContents(l); for (const q of rg.getClientRects()) if (r.some(t => meets(t, q, 0.5))) hits.push(`« ${l.textContent.trim().slice(0, 20)} » à ${Math.round(total * k / 240)} ms`); }
    }
    anims.forEach(a => a.finish());
    const rows = {};
    for (const f of document.querySelectorAll('.site-frag')) (rows[Math.round(f.getBoundingClientRect().top)] ||= []).push([f.querySelector('.site-frag-kind').getBoundingClientRect().height, f.querySelector('.site-frag-body').getBoundingClientRect().top]);
    const uneven = Object.values(rows).filter(r => r.some(x => Math.abs(x[0] - r[0][0]) > 0.5 || Math.abs(x[1] - r[0][1]) > 0.5)).length;
    const textTop = el => { const tn = [...el.childNodes].find(n => n.nodeType === 3 && n.textContent.trim()); if (!tn) return null; const rg = document.createRange(); rg.selectNodeContents(tn); return rg.getBoundingClientRect().top; };
    const tiers = [];
    for (const t of innerWidth < 640 ? [] : document.querySelectorAll('.site-proof-tier')) {
      const cell = [...t.closest('tr').querySelectorAll('*')].find(el => [...el.childNodes].some(n => n.nodeType === 3 && /^(P\d+|N\/D|–)$/.test(n.textContent.trim())));
      const d = cell ? textTop(t) - textTop(cell) : 0;
      if (Math.abs(d) > 0.6) tiers.push(`${t.textContent.trim().slice(0, 16)} ${d.toFixed(1)} px`);
    }
    // Motifs coupés : caractères d'une même occurrence sur deux lignes
    const isBlock = el => { const d = getComputedStyle(el).display; return !d.startsWith('inline') && d !== 'contents'; };
    const blocks = new Set(); const w = document.createTreeWalker(document.querySelector('main'), NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) { let e = n.parentElement; while (e && !isBlock(e)) e = e.parentElement; if (e) blocks.add(e); }
    const broken = [];
    for (const blk of blocks) {
      if (blk.closest('svg, .sr-only') || !blk.offsetParent) continue;
      const chars = []; const tw = document.createTreeWalker(blk, NodeFilter.SHOW_TEXT);
      for (let t = tw.nextNode(); t; t = tw.nextNode()) { let e = t.parentElement, own = true; while (e && e !== blk) { if (isBlock(e) || e.classList.contains('sr-only')) { own = false; break; } e = e.parentElement; } if (own) for (let i = 0; i < t.data.length; i++) chars.push([t, i]); }
      const txt = chars.map(([t, i]) => t.data[i]).join('').replace(/ /g, ' ');
      for (const p of pats) for (const m of txt.matchAll(new RegExp(p, 'g'))) {
        let prev = null, lines = 1;
        for (let i = m.index; i < m.index + m[0].length; i++) { const [t, j] = chars[i]; if (/\s/.test(t.data[j])) continue; const rg = document.createRange(); rg.setStart(t, j); rg.setEnd(t, j + 1); const q = rg.getClientRects()[0]; if (!q || !q.width) continue; if (prev && (q.top >= prev.bottom - 2 || q.left < prev.left - 1)) lines++; prev = q; }
        if (lines > 1) broken.push(m[0]);
      }
    }
    return { n: anims.length, hits, uneven, tiers, broken };
  }, NO_BREAK);
  check('layout', `/ à ${width} px : assemblage sans chevauchement (${s.n} animations)`, s.n > 0 && s.hits.length === 0, s.hits.join(' | '));
  check('layout', `/ à ${width} px : intitulés et corps des pièces alignés par rangée, palier sur la ligne de sa valeur`, s.uneven === 0 && s.tiers.length === 0, `${s.uneven} rangée(s) ${s.tiers.join(' | ')}`);
  check('layout', `/ à ${width} px : rapports, unités et légende des paliers jamais coupés`, s.broken.length === 0, s.broken.join(' | '));
  if (width >= 1024) {
    // cinq cellules du fil en ligne : chaque étiquette (« Pièce du dossier » à 1 024 px) tient sur une ligne
    const wrapped = await page.evaluate(() => [...document.querySelectorAll('.site-chain .site-eyebrow')].filter(e => {
      const rg = document.createRange(); rg.selectNodeContents(e);
      return new Set([...rg.getClientRects()].filter(q => q.width > 0).map(q => Math.round(q.bottom))).size > 1;
    }).map(e => e.textContent.trim()));
    check('layout', `/ à ${width} px : étiquettes des cellules du fil sur une ligne`, wrapped.length === 0, wrapped.join(' | '));
  }
  await ctx.close();
}

// En-tête : la navigation est centrée sur l'axe de la page dès qu'elle s'affiche (768 px), sans toucher ses voisins
for (const width of [768, 1024, 1440, 1600]) {
  const { ctx, page } = await open('/', { viewport: { width, height: 900 } });
  const r = await page.evaluate(() => {
    const kids = [...document.querySelector('.site-header-row').children].map(e => e.getBoundingClientRect());
    return { off: (kids[1].left + kids[1].right) / 2 - innerWidth / 2, gaps: [kids[1].left - kids[0].right, kids[2].left - kids[1].right] };
  });
  check('layout', `en-tête à ${width} px : navigation centrée (± 1 px), à 8 px au moins de ses voisins`, Math.abs(r.off) <= 1 && r.gaps.every(g => g >= 8), `décalage ${r.off.toFixed(1)} px, écarts ${r.gaps.map(g => g.toFixed(0)).join(' / ')}`);
  await ctx.close();
}

// Récit : la tuile du fil de chaque étape s'allume pendant que le texte de l'étape est collé, jamais avant ni après
for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 720 }]) {
  const { ctx, page } = await open('/', { viewport });
  await scrollThrough(page);
  const [from, to] = await page.evaluate(() => { const r = document.querySelector('.site-narr').getBoundingClientRect(); return [Math.round(r.top + scrollY - innerHeight), Math.round(r.bottom + scrollY)]; });
  const steps = [];
  for (let y = from; y <= to; y += 8) {
    const row = await page.evaluate(async y => {
      scrollTo(0, y); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      return [...document.querySelectorAll('.site-narr-step')].map(s => {
        const text = s.querySelector('.site-narr-text'), top = parseFloat(getComputedStyle(text).top);
        const tile = s.querySelector('.site-narr-fig .site-progress-tiles li[data-state="current"]');
        const scale = new DOMMatrix(getComputedStyle(tile).transform === 'none' ? undefined : getComputedStyle(tile).transform).a;
        return { stuck: Math.abs(text.getBoundingClientRect().top - top) < 0.6 && s.getBoundingClientRect().top < top - 0.5, moving: scale > 0.401 && scale < 0.999 };
      });
    }, y);
    row.forEach((s, i) => { steps[i] ||= { moving: 0, outside: 0 }; if (s.moving) { steps[i].moving++; if (!s.stuck) steps[i].outside++; } });
  }
  // une mesure de tolérance à la frontière exacte du collage (arrondi au demi-pixel)
  check('motion', `/ ${viewport.width} × ${viewport.height} : tuile du fil animée pendant le collage du texte seulement`, steps.length === 5 && steps.every(s => s.moving > 0 && s.outside <= 1), steps.map((s, i) => `étape ${i + 1} : ${s.moving * 8} px, ${s.outside * 8} hors collage`).join(' · '));
  await ctx.close();
}

// ----- Recherche dans la FAQ (Démarrer) : sans accents ni casse, décompte annoncé, message si rien -----
{
  const { ctx, page } = await open('/help');
  const total = await page.locator('[data-faq-item]').count();
  const read = () => page.evaluate(() => ({
    shown: [...document.querySelectorAll('[data-faq-item]')].filter(e => !e.hidden).length,
    count: document.querySelector('[data-faq-count]')?.textContent ?? '',
    empty: document.querySelector('[data-faq-empty]')?.hidden === false,
  }));
  const visible = await page.isVisible('#faq-recherche');
  await page.fill('#faq-recherche', 'VALEUR manque');
  await page.waitForTimeout(500);
  const some = await read();
  await page.fill('#faq-recherche', 'zzzz');
  await page.waitForTimeout(500);
  const none = await read();
  await page.fill('#faq-recherche', '');
  await page.waitForTimeout(500);
  const all = await read();
  check('keyboard', '/help recherche dans la FAQ : champ révélé, filtre, décompte et message', visible && some.shown >= 1 && some.shown < total && some.count.endsWith(`sur ${total}`) && !some.empty
    && none.shown === 0 && none.empty && all.shown === total && all.count === '' && !all.empty, JSON.stringify({ total, some, none, all }));
  await ctx.close();
}

// ----- Cibles : tout contrôle mesure au moins 44 × 44 px (taille de WCAG 2.5.5), sauf un lien dans une phrase -----
// (exception « inline » de 2.5.8). Un lien seul dans son bloc est mesuré, même affiché en ligne.
for (const path of ['/', '/features', '/pricing', '/help']) {
  for (const [device, viewport] of Object.entries(VIEWPORTS)) {
    const { ctx, page } = await open(path, { viewport });
    const small = await page.evaluate(() => {
      const blockOf = e => { let p = e.parentElement; while (p && getComputedStyle(p).display === 'inline') p = p.parentElement; return p; };
      const inSentence = e => e.tagName === 'A' && getComputedStyle(e).display === 'inline' && blockOf(e)?.textContent.trim() !== e.textContent.trim();
      return [...document.querySelectorAll('a, button, summary, input, select')]
      .filter(e => !inSentence(e) && !e.classList.contains('site-skip'))
      .map(e => ({ e, r: e.getBoundingClientRect() }))
      .filter(({ r }) => r.width > 0 && (r.width < 44 || r.height < 44))
      .map(({ e, r }) => `${e.tagName.toLowerCase()} « ${(e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 30)} » ${Math.round(r.width)}×${Math.round(r.height)}`);
    });
    check('keyboard', `${path} ${device} : cibles d'au moins 44 × 44 px`, small.length === 0, small.slice(0, 4).join(' | '));
    await ctx.close();
  }
}

// ----- Pied de page : en deux colonnes, la première garde le logo et sa mention, sans chevaucher la navigation -----
for (const width of [768, 900, 1024, 1440]) {
  const { ctx, page } = await open('/', { viewport: { width, height: 900 } });
  const issues = await page.evaluate(() => {
    const [info, nav] = [...document.querySelector('.site-footer-grid').children];
    const box = info.getBoundingClientRect(), navBox = nav.getBoundingClientRect();
    const meets = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return [...info.querySelectorAll('svg, p')].map(e => ({ e, r: e.getBoundingClientRect() })).filter(({ r }) => r.width > 0)
      .filter(({ r }) => r.left < box.left - 1 || r.right > box.right + 1 || meets(r, navBox))
      .map(({ e, r }) => `${e.tagName.toLowerCase()} ${Math.round(r.left)}-${Math.round(r.right)} (colonne ${Math.round(box.left)}-${Math.round(box.right)})`);
  });
  check('layout', `pied de page à ${width} px : logo et mention dans leur colonne, sans chevauchement`, issues.length === 0, issues.slice(0, 3).join(' | '));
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
