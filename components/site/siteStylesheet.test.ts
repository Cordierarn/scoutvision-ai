/**
 * Feuille des pages publiques (styles/site-base.css, tailwind.site.config.js) : la feuille de l'application compilée
 * avec la configuration des pages publiques.
 *
 * Garde : on compile la même feuille avec, pour seul contenu, les classes du balisage réellement rendu (toutes les
 * routes, dans les contextes qui changent le balisage, quel que soit le fichier qui écrit la classe). Chaque règle que
 * Tailwind produit alors doit exister dans la feuille compilée sur SITE_CONTENT ; sinon un fichier qui écrit du
 * balisage public manque dans SITE_CONTENT et sa classe s'afficherait sans style. Les variables --tw-* ne sont plus
 * posées sur chaque élément ; site.ts charge cette feuille et pas celle de l'application, qui reste inchangée.
 */
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import postcssImport from 'postcss-import';
import tailwindcss from 'tailwindcss';
import { beforeAll, describe, expect, it } from 'vitest';
import siteConfig from '../../tailwind.site.config.js';
import { renderSitePage } from '../../server/site/render';
import { pendingFeatures } from '../../server/entitlements/plans';
import { SITE_ROUTES } from './routes';
import type { SiteContext } from './context';

const root = path.resolve(__dirname, '../..');
const compile = async (file: string, plugin: postcss.AcceptedPlugin, edit = (css: string) => css) => {
  const from = path.join(root, file);
  return (await postcss([postcssImport(), plugin]).process(edit(fs.readFileSync(from, 'utf8')), { from })).css;
};

/** Contextes qui changent le balisage : inscriptions, adresse de contact, fonctions retenues */
const CONTEXTS: SiteContext[] = [
  { contactEmail: null, signUpOpen: false, withheld: pendingFeatures([]) },
  { contactEmail: 'contact@exemple.test', signUpOpen: true, withheld: [] },
];

const decode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** Classes du balisage rendu, une liste par attribut class (entités décodées) */
const renderedClassLists = () => {
  const lists = new Set<string>();
  for (const ctx of CONTEXTS) for (const r of SITE_ROUTES) {
    for (const m of renderSitePage(r, ctx).matchAll(/\bclass="([^"]*)"/g)) lists.add(decode(m[1]));
  }
  return [...lists];
};

/** Contenu brut pour Tailwind : un élément par liste de classes, rien d'autre que les classes rendues */
const rawMarkup = (lists: string[]) => lists.map(l => `<div class="${l.replace(/"/g, '&quot;')}"></div>`).join('\n');

/** Une clé par sélecteur simple : at-règles parentes, sélecteur, déclarations (insensible aux listes fusionnées) */
const ruleKeys = (css: string) => {
  const keys = new Set<string>();
  postcss.parse(css).walkRules(rule => {
    const ctx: string[] = [];
    for (let p = rule.parent; p && p.type === 'atrule'; p = p.parent) ctx.unshift(`@${(p as postcss.AtRule).name} ${(p as postcss.AtRule).params}`);
    const decls = (rule.nodes || []).filter((n): n is postcss.Declaration => n.type === 'decl').map(d => `${d.prop}:${d.value}${d.important ? '!important' : ''}`).join(';');
    for (const sel of rule.selectors) keys.add(`${ctx.join(' ')}|${sel.trim().replace(/\s+/g, ' ')}|${decls}`);
  });
  return keys;
};

/** Même feuille, même configuration, contenu = balisage rendu. La directive @config l'emporterait sur la configuration
 * passée au plugin (on compilerait encore SITE_CONTENT) : elle est retirée pour cette compilation seulement. */
const compileFor = (lists: string[]) =>
  compile(
    'styles/site-base.css',
    tailwindcss({ ...siteConfig, content: [{ raw: rawMarkup(lists), extension: 'html' }] }),
    css => {
      const out = css.replace(/^@config [^;]+;$/m, '');
      if (out === css) throw new Error('@config introuvable dans styles/site-base.css');
      return out;
    },
  );

describe('feuille des pages publiques', () => {
  let app = '';
  let site = '';
  let siteKeys = new Set<string>();
  let lists: string[] = [];
  beforeAll(async () => {
    lists = renderedClassLists();
    app = await compile('styles/index.css', tailwindcss(path.join(root, 'tailwind.config.js')));
    site = await compile('styles/site-base.css', tailwindcss());
    siteKeys = ruleKeys(site);
  }, 120_000);

  it('chaque règle produite pour le balisage rendu existe dans la feuille compilée sur SITE_CONTENT', async () => {
    const rendered = await compileFor(lists);
    const needed = [...ruleKeys(rendered)];
    // La compilation porte bien sur le balisage rendu (pas sur SITE_CONTENT) et produit des règles de classes
    expect(rendered).not.toBe(site);
    expect(needed.filter(k => /\|\.[\w\\[-]/.test(k)).length).toBeGreaterThan(50);
    expect(needed.filter(k => !siteKeys.has(k))).toEqual([]);
  }, 120_000);

  it('la garde voit une classe écrite hors SITE_CONTENT (non-régression)', async () => {
    // Une primitive et un utilitaire de l'application que n'écrit aucun fichier de SITE_CONTENT. Ce fichier est lui-même
    // dans SITE_CONTENT : les noms sont composés à l'exécution pour que Tailwind ne les y lise pas.
    const primitive = ['sv', 'label'].join('-');
    const utility = `text-[${13}px]`;
    const needed = [...ruleKeys(await compileFor([...lists, `${primitive} ${utility}`]))];
    const missing = needed.filter(k => !siteKeys.has(k));
    expect(missing.some(k => k.includes(`|.${primitive}|`))).toBe(true);
    expect(missing.some(k => k.includes(`|.${utility.replace(/[[\]]/g, '\\$&')}|`))).toBe(true);
  }, 120_000);

  it('variables --tw-* posées seulement là où elles servent ; l\'application garde sa règle universelle', () => {
    expect(app).toMatch(/\*,\s*::before,\s*::after\s*\{\s*--tw-border-spacing-x/);
    expect(site).not.toMatch(/\*,\s*::before,\s*::after\s*\{\s*--tw-/);
  });

  it('même socle que l\'application : jetons de marque, polices, base et focus', () => {
    for (const needle of ['--ts-color-bg-canvas', '@font-face', 'font-family: "IBM Plex Sans"', ':focus-visible', '::selection']) {
      expect(site, needle).toContain(needle);
    }
    expect(site.length).toBeLessThan(app.length);
  });

  it('site.ts charge la feuille des pages publiques, jamais celle de l\'application', () => {
    const imports = [...fs.readFileSync(path.join(root, 'site.ts'), 'utf8').matchAll(/^\s*import\s+['"]([^'"]+\.css)['"]/gm)].map(m => m[1]);
    expect(imports).toContain('./styles/site-base.css');
    expect(imports).not.toContain('./styles/index.css');
    const base = fs.readFileSync(path.join(root, 'styles/site-base.css'), 'utf8');
    expect(base).toMatch(/@import '\.\/index\.css';/);
    expect(base).toMatch(/@config '\.\.\/tailwind\.site\.config\.js';/);
  });
});
