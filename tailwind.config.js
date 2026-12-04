/**
 * Tessera - jetons Tailwind
 *
 * Couleurs et polices viennent du fichier généré par `npm run brand:build` depuis les jetons de marque
 * (brand/tokens/tessera.tokens.json) : aucune valeur n'est recopiée ici. Chaque couleur pointe vers une variable
 * CSS de brand/tokens/build/tessera.css (canaux RGB), ce qui garde les modificateurs d'opacité (bg-accent/10,
 * border-line/60…) et laisse le thème (sombre, clair, papier) changer sans régénérer les classes.
 * Les noms de classes sont ceux d'avant la phase 5C.1 ; s'y ajoutent line-control, ink-disabled, info, pct-*,
 * series-*, context, focus et selected.
 */
import { readFileSync } from 'node:fs';

const brand = JSON.parse(readFileSync('./brand/tokens/build/tessera.tailwind.json', 'utf8'));
/** Police de repli ajustée aux métriques d'IBM Plex Sans (styles/fonts.css), placée juste après elle. */
const [sans, ...sansFallbacks] = brand.fontFamily.sans;

/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './login.html',
    './site.html',
    './*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './utils/**/*.{ts,tsx}',
    './services/**/*.{ts,tsx}',
    './theme/**/*.{ts,tsx}',
    './hooks/**/*.{ts,tsx}',
  ],
  theme: {
    extend: {
      colors: brand.colors,
      fontFamily: {
        sans: [sans, 'Tessera Sans Fallback', ...sansFallbacks],
        serif: brand.fontFamily.serif,
        mono: brand.fontFamily.mono,
      },
      fontSize: {
        '2xs': ['0.625rem', { lineHeight: '0.875rem' }],
      },
      borderRadius: {
        // Rayons courts : mêmes valeurs que les jetons dimension.radius (2, 3, 4, 6 px), sous les noms déjà utilisés
        sm: '2px',
        DEFAULT: '3px',
        md: '4px',
        lg: '6px',
        xl: '8px',
      },
      transitionDuration: brand.transitionDuration,
    },
  },
  plugins: [],
};
