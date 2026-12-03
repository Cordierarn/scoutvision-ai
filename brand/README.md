# Tessera brand system

The Tessera identity approved in phase 5B: logo, tokens, guidelines and templates.
**Isolated and inactive.** Nothing in this folder is imported by the application, bundled by Vite or served by the
server. The production logo, `styles/index.css`, `tailwind.config.js` and `theme/` are unchanged until phase 5C.

| Path | Content |
|---|---|
| [`DESIGN.md`](DESIGN.md) | Design system in the [design.md](https://github.com/google-labs-code/design.md) format: generated YAML tokens, hand-written rules |
| [`tokens/tessera.tokens.json`](tokens/tessera.tokens.json) | **Canonical source**: W3C DTCG 2025.10 tokens (colour, type, spacing, radii, borders, elevation, motion, breakpoints, data visualisation, components) |
| `tokens/build/` | Generated: `tessera.css` (custom properties, three theme classes), `tessera.tailwind.json` (mapping onto the current Tailwind names), `tessera.charts.json` (chart theme) |
| `assets/logo/` | 16 SVG masters: `tessera-{horizontal,vertical,symbol,wordmark}-{on-dark,on-light,black,white}.svg` |
| `assets/favicon/` | Adaptive `favicon.svg` and pixel cuts `favicon-{16,24,32}-{ink}.svg` |
| `assets/app/` | App icon (square and rounded preview) and social avatar |
| `assets/png/` | PNG exports (favicons, touch and app icons, avatars, logos @2x, template previews) |
| `assets/source/wordmark.json` | Wordmark outlines from Archivo 2.001 (`scripts/outline_wordmark.py`) |
| `guidelines/brand-book.html` | Brand book (self-contained page) |
| `guidelines/accessibility.md` | Generated contrast and colour-vision audit |
| `guidelines/validation.md` | Browser and tooling evidence for phase 5B |
| `templates/` | Social, report, presentation, email and landing templates (fictional content, not published) |
| `licenses/` | SIL OFL 1.1 texts for Archivo, Newsreader, IBM Plex Sans and IBM Plex Mono |
| `scripts/` | Generators and checks (TypeScript, run with `vite-node`) |

## Commands

```bash
npm run brand:build              # regenerate every derived file from the tokens and the logo geometry
npm run brand:build -- --check   # fail if a generated file is out of date
node brand/scripts/export-png.mjs   # PNG exports with Chromium (local, needs Playwright; not in CI)
npx vitest run brand             # tokens, contrast, colour vision, SVG integrity, sync, PNG sizes
npx @google/design.md@0.4.0 lint brand/DESIGN.md
```

`brand/brand.test.ts` runs with `npm test` and in CI: a generated file edited by hand, a token that breaks a
contrast threshold or an unresolved alias fails the build.

The wordmark outliner needs `fonttools` and `uharfbuzz` and the Archivo variable font; it is a design tool, run only
when the wordmark changes: `python3 brand/scripts/outline_wordmark.py <Archivo[wdth,wght].ttf>`.

## Changing the brand

1. Edit the canonical source: `tokens/tessera.tokens.json`, `scripts/logo.ts`, or the `DESIGN.md` body (never its front matter).
2. `npm run brand:build`, then `node brand/scripts/export-png.mjs` if a logo or template changed.
3. `npx vitest run brand`; review the brand book in a browser.
4. Bump `BOOK_VERSION` in `scripts/brandbook.ts`: minor for visual changes, major for a new logo drawing.

## Legal status

Trademark availability is **not verified** and no clearance has been obtained. The checks to run before public use are
listed in the brand book (Governance). Fonts are under the SIL Open Font License 1.1; outlines of Archivo in the logo are
permitted artwork; a subset of IBM Plex must not keep the reserved name "Plex".
