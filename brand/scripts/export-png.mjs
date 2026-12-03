/**
 * Exporte les PNG des logos, favicons, icônes et aperçus de modèles avec Chromium (Playwright).
 * À lancer après `npm run brand:build` : node brand/scripts/export-png.mjs
 * Non exécuté en CI (navigateur requis) ; les PNG sont versionnés et contrôlés par brand/brand.test.ts.
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const BRAND = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(BRAND, 'assets', 'png');
const FONTS = '<link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono&family=IBM+Plex+Sans:wght@400;500;600&family=Newsreader:opsz,wght@6..72,500&display=swap" rel="stylesheet">';

export const JOBS = JSON.parse(readFileSync(join(BRAND, 'scripts', 'png-jobs.json'), 'utf8')).jobs;

const viewBox = svg => svg.match(/viewBox="([\d.\s-]+)"/)[1].trim().split(/\s+/).map(Number);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { chromium } = createRequire(import.meta.url)('playwright');
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  for (const [src, out, w0, h0, transparent] of JOBS) {
    const svg = readFileSync(join(BRAND, src), 'utf8');
    const [, , vw, vh] = viewBox(svg);
    let w = w0, h = h0;
    if (typeof w0 === 'string') { h = Number(w0.slice(1)); w = Math.round((vw / vh) * h); }
    if (h === null) h = Math.round((vh / vw) * w);
    const sized = svg.replace(/<svg\b([^>]*)>/, (m, a) => `<svg${a.replace(/\s(width|height)="[^"]*"/g, '')} width="${w}" height="${h}">`);
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<!doctype html><html><head>${FONTS}<style>html,body{margin:0;background:transparent}svg{display:block}</style></head><body>${sized}</body></html>`, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: join(OUT, out), omitBackground: transparent, clip: { x: 0, y: 0, width: w, height: h } });
    console.log(out, `${w}×${h}`);
  }
  await browser.close();
}
