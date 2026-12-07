/**
 * Feuille des pages publiques (styles/site-base.css, tailwind.site.config.js) : la feuille de l'application compilée
 * avec la configuration des pages publiques. Aucune classe des pages rendues ne doit y perdre sa règle (sinon un
 * fichier qui produit du balisage public manque dans SITE_CONTENT) ; les variables --tw-* ne sont plus posées sur
 * chaque élément ; l'application garde sa feuille.
 */
import path from 'node:path';
import postcss from 'postcss';
import postcssImport from 'postcss-import';
import tailwindcss from 'tailwindcss';
import { beforeAll, describe, expect, it } from 'vitest';
import { renderSitePage } from '../../server/site/render';
import { pendingFeatures } from '../../server/entitlements/plans';
import { SITE_ROUTES } from './routes';
import type { SiteContext } from './context';

const root = path.resolve(__dirname, '../..');
const compile = async (file: string, plugin: postcss.AcceptedPlugin) => {
  const from = path.join(root, file);
  const { readFileSync } = await import('node:fs');
  return (await postcss([postcssImport(), plugin]).process(readFileSync(from, 'utf8'), { from })).css;
};

/** Contextes qui changent le balisage : inscriptions, adresse de contact, fonctions retenues */
const CONTEXTS: SiteContext[] = [
  { contactEmail: null, signUpOpen: false, withheld: pendingFeatures([]) },
  { contactEmail: 'contact@exemple.test', signUpOpen: true, withheld: [] },
];

/** Règle d'une classe dans une feuille compilée (sélecteur échappé, suivi d'un caractère qui ne prolonge pas le nom) */
const hasRule = (css: string, cls: string) => {
  const escaped = cls.replace(/([:/.[\]%#()!,&>+~*='"@])/g, '\\$1');
  return new RegExp(`\\.${escaped.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}(?![\\w-])`).test(css);
};

describe('feuille des pages publiques', () => {
  let app = '';
  let site = '';
  beforeAll(async () => {
    app = await compile('styles/index.css', tailwindcss(path.join(root, 'tailwind.config.js')));
    site = await compile('styles/site-base.css', tailwindcss());
  }, 60_000);

  it('chaque classe rendue que la feuille de l\'application définit garde sa règle', () => {
    const classes = new Set<string>();
    for (const ctx of CONTEXTS) for (const r of SITE_ROUTES) {
      for (const m of renderSitePage(r, ctx).matchAll(/class="([^"]*)"/g)) m[1].split(/\s+/).filter(Boolean).forEach(c => classes.add(c));
    }
    const defined = [...classes].filter(c => hasRule(app, c));
    expect(defined.length).toBeGreaterThan(50);
    expect(defined.filter(c => !hasRule(site, c))).toEqual([]);
  });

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
});
