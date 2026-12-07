/**
 * Tessera - Tailwind des pages publiques (site.html, feuille styles/site-base.css)
 *
 * Mêmes jetons, mêmes classes et même feuille de départ (styles/index.css) que l'application (tailwind.config.js),
 * avec deux différences qui ne changent aucun pixel (comparaison de pages entières, phase 5D-R) :
 * - content : seuls les fichiers qui produisent le balisage des pages publiques ; la feuille ne garde que leurs
 *   classes. Un fichier qui ajoute du balisage aux pages publiques doit figurer ici (test : components/site/
 *   siteStylesheet.test.ts, qui compile la feuille sur le balisage rendu et exige que chaque règle produite existe
 *   dans la feuille compilée sur cette liste) ;
 * - optimizeUniversalDefaults : les variables --tw-* ne sont posées que sur les éléments qui les lisent, au lieu de
 *   chaque élément et pseudo-élément (51 propriétés de plus à résoudre par élément au premier rendu).
 * L'application et les pages de connexion gardent tailwind.config.js et styles/index.css, inchangés.
 */
import app from './tailwind.config.js';

/** Fichiers dont les classes apparaissent dans les pages publiques */
export const SITE_CONTENT = [
  './site.html',
  './site.ts',
  './components/site/**/*.{ts,tsx}',
  './components/brand/**/*.{ts,tsx}',
  './server/site/**/*.{ts,tsx}',
];

/** @type {import('tailwindcss').Config} */
export default {
  ...app,
  content: SITE_CONTENT,
  experimental: { optimizeUniversalDefaults: true },
};
