/**
 * Intégration des jetons de marque dans l'application (phase 5C.1) : une seule source (tessera.tokens.json), des
 * fichiers générés, aucune palette recopiée dans le code de l'application.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contrast } from './scripts/color';
import { generate } from './scripts/generate';
import { BRAND_DIR, Tokens } from './scripts/tokens';
import { CHART_VALUES, DEFAULT_THEME, THEME_CANVAS, THEME_STORAGE_KEY } from '../theme/tokens.generated';
import { currentTheme } from '../theme/theme';

const ROOT = join(BRAND_DIR, '..');
const root = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
const css = root('brand/tokens/build/tessera.css');
const tailwind = JSON.parse(root('brand/tokens/build/tessera.tailwind.json')) as { colors: Record<string, string | Record<string, string>>; fontFamily: Record<string, string[]> };

/** Déclarations d'un bloc du CSS généré */
function block(selector: string): Map<string, string> {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('\n}', start));
  return new Map([...body.matchAll(/^\s*(--ts-[a-z0-9-]+):\s*(.+);$/gm)].map(m => [m[1], m[2]]));
}
const THEME_BLOCKS = { dark: '.ts-theme-dark, :root', light: '.ts-theme-light, :root[data-theme="light"]', paper: '.ts-theme-paper' } as const;
const defined = new Set([...css.matchAll(/(--ts-[a-z0-9-]+):/g)].map(m => m[1]));

/** Fichiers source de l'application (hors tests, fichiers générés et marque) */
function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(join(ROOT, dir))) {
    const rel = `${dir}/${name}`;
    if (statSync(join(ROOT, rel)).isDirectory()) sources(rel, out);
    else if (/\.(tsx?|css)$/.test(name) && !/\.test\.|\.generated\./.test(name)) out.push(rel);
  }
  return out;
}
const APP_FILES = [...['components', 'theme', 'hooks', 'styles'].flatMap(d => sources(d)), 'App.tsx', 'index.tsx', 'login.tsx'];

describe('jetons dans l\'application', () => {
  it('les modules de l\'application sortent du générateur de la marque', () => {
    const files = generate(new Tokens());
    for (const rel of ['../theme/tokens.generated.ts', '../theme/boot.js', '../components/brand/logo.generated.ts', 'tokens/build/tessera.css', 'tokens/build/tessera.tailwind.json']) {
      expect(files.has(rel), rel).toBe(true);
    }
    // Le fichier sur disque est celui du générateur (la dérive complète est contrôlée par brand.test.ts)
    expect(root('theme/tokens.generated.ts')).toBe(files.get('../theme/tokens.generated.ts'));
  });

  it('thème sombre par défaut sur la racine, thème clair par attribut, thème papier par classe seulement', () => {
    for (const selector of Object.values(THEME_BLOCKS)) expect(block(selector).size).toBeGreaterThan(40);
    // Sans script ni attribut, la racine porte le thème sombre
    expect(block(THEME_BLOCKS.dark).get('--ts-color-bg-canvas')).toBe(THEME_CANVAS.dark);
    expect(block(THEME_BLOCKS.light).get('--ts-color-bg-canvas')).toBe(THEME_CANVAS.light);
    expect(css).not.toMatch(/\[data-theme="paper"\]/);
    expect(DEFAULT_THEME).toBe('dark');
    // Chaque thème déclare exactement les mêmes variables : aucun jeton ne manque en passant de l'un à l'autre
    const names = (s: string) => [...block(s).keys()].sort();
    expect(names(THEME_BLOCKS.light)).toEqual(names(THEME_BLOCKS.dark));
    expect(names(THEME_BLOCKS.paper)).toEqual(names(THEME_BLOCKS.dark));
  });

  it('carte de chaleur : six pas tirés de l\'échelle séquentielle, chacun avec une encre à 4,5:1 au moins', () => {
    for (const [theme, selector] of Object.entries(THEME_BLOCKS)) {
      const vars = block(selector);
      const seq = [1, 2, 3, 4, 5, 6, 7].map(i => vars.get(`--ts-data-seq-${i}`)!);
      const fills = [1, 2, 3, 4, 5, 6].map(i => vars.get(`--ts-data-heat-${i}`)!);
      expect(vars.has('--ts-data-heat-7'), theme).toBe(false);
      // Mêmes couleurs que l'échelle séquentielle, dans le même ordre : aucune couleur inventée
      expect(fills.every(f => seq.includes(f)), theme).toBe(true);
      expect(fills.map(f => seq.indexOf(f))).toEqual([...fills.map(f => seq.indexOf(f))].sort((a, b) => a - b));
      fills.forEach((fill, i) => {
        const ink = vars.get(`--ts-data-heat-${i + 1}-on`)!;
        expect(['#121416', '#FFFFFF'], `${theme} pas ${i + 1}`).toContain(ink);
        expect(contrast(ink, fill), `${theme} pas ${i + 1} : ${ink} sur ${fill}`).toBeGreaterThanOrEqual(4.5);
      });
    }
  });

  it('valeurs concrètes des graphiques (canvas 2D) : celles du CSS du même thème', () => {
    for (const theme of ['dark', 'light'] as const) {
      const vars = block(THEME_BLOCKS[theme]);
      expect(CHART_VALUES[theme].sequential).toEqual([1, 2, 3, 4, 5, 6, 7].map(i => vars.get(`--ts-data-seq-${i}`)));
      expect(CHART_VALUES[theme].percentile).toEqual([1, 2, 3, 4, 5].map(i => vars.get(`--ts-data-pct-${i}`)));
      expect(CHART_VALUES[theme].canvas).toBe(vars.get('--ts-color-bg-canvas'));
    }
  });

  it('Tailwind : chaque couleur est une variable générée, et les encres de texte restent lisibles', () => {
    const flat = Object.entries(tailwind.colors).flatMap(([k, v]) => typeof v === 'string' ? [[k, v]] : Object.entries(v).map(([s, c]) => [`${k}-${s}`, c]));
    expect(flat.length).toBeGreaterThan(30);
    for (const [name, value] of flat) {
      const m = /^rgb\(var\((--ts-[a-z0-9-]+)\) \/ <alpha-value>\)$/.exec(value);
      expect(m, `${name} : ${value}`).not.toBeNull();
      expect(defined.has(m![1]), `${name} : ${m![1]}`).toBe(true);
    }
    const ink = tailwind.colors.ink as Record<string, string>;
    // ink-3 et ink-4 portent du texte : tous deux sur l'encre tertiaire (≥ 4,5:1), jamais sur l'encre désactivée
    expect(ink['3']).toContain('--ts-color-text-tertiary-rgb');
    expect(ink['4']).toBe(ink['3']);
    expect(ink.disabled).toContain('--ts-color-text-disabled-rgb');
    for (const [theme, selector] of Object.entries(THEME_BLOCKS)) {
      const vars = block(selector);
      for (const bg of ['canvas', 'surface', 'raised']) {
        expect(contrast(vars.get('--ts-color-text-tertiary')!, vars.get(`--ts-color-bg-${bg}`)!), `${theme} : encre tertiaire sur ${bg}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    // Le fichier de configuration lit le fichier généré et n'écrit aucune couleur
    const config = root('tailwind.config.js');
    expect(config).toContain('tessera.tailwind.json');
    expect(config).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });

  it('polices : familles de la marque, police de repli ajustée en tête des polices système', () => {
    const config = root('tailwind.config.js');
    expect(tailwind.fontFamily.sans[0]).toBe('IBM Plex Sans');
    expect(tailwind.fontFamily.serif[0]).toBe('Newsreader');
    expect(tailwind.fontFamily.mono[0]).toBe('IBM Plex Mono');
    expect(config).toContain('Tessera Sans Fallback');
    // Archivo ne sert qu'au mot-symbole, qui est un tracé : la police n'est jamais chargée par l'application
    expect(JSON.stringify(tailwind.fontFamily)).not.toContain('Archivo');
    expect(root('styles/fonts.css')).not.toContain('Archivo');
  });

  it('aucune palette recopiée : ni couleur écrite, ni ancienne variable --sv-, dans les fichiers de thème', () => {
    for (const rel of ['styles/index.css', 'theme/charts.ts', 'theme/percentile.ts', 'theme/theme.ts']) {
      const text = root(rel);
      expect(text, rel).not.toMatch(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-zA-Z])/);
      expect(text, rel).not.toMatch(/--sv-/);
      expect(text, rel).not.toMatch(/\brgba?\(\s*\d/);
    }
    expect(root('styles/index.css')).toMatch(/@import '\.\.\/brand\/tokens\/build\/tessera\.css';/);
  });

  it('aucune couleur écrite dans les composants : tout passe par les jetons (classes Tailwind ou theme/)', () => {
    const offenders: string[] = [];
    for (const rel of APP_FILES.filter(f => !f.startsWith('styles/fonts'))) {
      root(rel).split('\n').forEach((line, i) => {
        // Seule exception : le transparent du dégradé du canvas (aucune teinte)
        const code = line.replace('rgba(0,0,0,0)', '');
        if (/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b(?![0-9a-zA-Z;])|\brgba?\(\s*\d|\bhsla?\(/.test(code)) offenders.push(`${rel}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('chaque variable --ts- lue par l\'application existe dans le CSS généré', () => {
    const used = new Map<string, string>();
    for (const rel of APP_FILES) for (const m of root(rel).matchAll(/var\((--ts-[a-z0-9-]+)\)/g)) used.set(m[1], rel);
    // Variables construites par gabarit (theme/charts.ts, theme/percentile.ts)
    for (let i = 1; i <= 7; i++) used.set(`--ts-data-seq-${i}`, 'theme/charts.ts');
    for (let i = 1; i <= 6; i++) { used.set(`--ts-data-heat-${i}`, 'theme/charts.ts'); used.set(`--ts-data-heat-${i}-on`, 'theme/charts.ts'); }
    for (let i = 1; i <= 5; i++) used.set(`--ts-data-pct-${i}`, 'theme/percentile.ts');
    expect(used.size).toBeGreaterThan(30);
    for (const [name, rel] of used) expect(defined.has(name), `${name} (${rel})`).toBe(true);
  });
});

describe('pages HTML', () => {
  const pages = { 'index.html': root('index.html'), 'login.html': root('login.html') };

  it('couleur de barre du thème par défaut, aucune ressource tierce, aucun script en ligne', () => {
    for (const [name, html] of Object.entries(pages)) {
      expect(html, name).toContain(`<meta name="theme-color" content="${THEME_CANVAS[DEFAULT_THEME]}" />`);
      expect(html, name).not.toMatch(/googleapis|gstatic|https?:\/\//);
      // CSP script-src 'self' : chaque script a une source, aucun n'est écrit dans la page
      for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
        expect(m[1], name).toMatch(/\bsrc="\/[^"]+"/);
        expect(m[2].trim(), name).toBe('');
      }
    }
  });

  it('le script de thème est chargé avant l\'application, et son fichier est déclaré pour le build', () => {
    for (const [name, html] of Object.entries(pages)) {
      const boot = html.indexOf('<script vite-ignore src="/theme/boot.js"></script>');
      expect(boot, name).toBeGreaterThan(0);
      expect(boot, name).toBeLessThan(html.indexOf('<script type="module"'));
      // Script classique, sans defer ni async : il s'exécute avant le premier rendu
      expect(html, name).not.toMatch(/<script[^>]*(defer|async)[^>]*boot\.js/);
      expect(html, name).toContain('<link rel="preload" as="script" href="/theme/boot.js" />');
      expect(html, name).toContain('<link rel="preload" href="/styles/fonts/IBMPlexSans-Regular-Latin1.woff2" as="font" type="font/woff2" crossorigin />');
    }
  });
});

describe('script de thème (theme/boot.js)', () => {
  const code = root('theme/boot.js');
  /** Exécute le script dans une page factice ; `saved` : valeur enregistrée, ou une fonction qui lève */
  function run(saved: string | null | (() => never)) {
    const attrs: Record<string, string> = {}, meta: Record<string, string> = {};
    const storage = { getItem: (k: string) => { expect(k).toBe(THEME_STORAGE_KEY); return typeof saved === 'function' ? saved() : saved; }, setItem: () => {} };
    const document = {
      documentElement: { setAttribute: (k: string, v: string) => { attrs[k] = v; }, getAttribute: (k: string) => attrs[k] ?? null },
      querySelector: (sel: string) => sel === 'meta[name="theme-color"]' ? { setAttribute: (k: string, v: string) => { meta[k] = v; } } : null,
    };
    new Function('window', 'document', code)({ localStorage: storage }, document);
    return { theme: attrs['data-theme'], meta: meta.content, env: { document, storage } };
  }

  it('pose le thème enregistré, sinon le thème sombre ; la barre du navigateur suit', () => {
    expect(run(null)).toMatchObject({ theme: 'dark', meta: THEME_CANVAS.dark });
    expect(run('light')).toMatchObject({ theme: 'light', meta: THEME_CANVAS.light });
    expect(run('dark')).toMatchObject({ theme: 'dark', meta: THEME_CANVAS.dark });
  });

  it('valeur inconnue ou stockage refusé : thème sombre, sans erreur', () => {
    for (const bad of ['paper', 'LIGHT', '', '<script>', '{"theme":"light"}']) expect(run(bad).theme, bad).toBe('dark');
    expect(run(() => { throw new Error('stockage refusé'); }).theme).toBe('dark');
  });

  it('même réponse que theme/theme.ts, et rien d\'autre que le thème n\'est lu ni écrit', () => {
    for (const saved of [null, 'light', 'dark', 'paper']) {
      const { theme, env } = run(saved);
      expect(currentTheme(env)).toBe(theme);
    }
    expect(code).not.toMatch(/cookie|fetch|XMLHttpRequest|sessionStorage|scoutvision/i);
    expect(code.match(/localStorage/g)).toHaveLength(1);
    expect(code).toContain(`'${THEME_STORAGE_KEY}'`);
  });
});
