# Phase 5B validation evidence

Recorded on 3 December 2026 with headless Chromium (Playwright), Node 22 and `@google/design.md` 0.4.0.
Re-run: `npx vitest run brand`, `npm run brand:build -- --check`, then the browser checks below.

## Automated (CI)

| Check | Result |
|---|---|
| `brand/brand.test.ts` | 18 tests passing: DTCG types and aliases, core colours, contrast, colour vision, copper separation, generated files in sync, CSS RGB triplets, DESIGN.md references, 16 logo masters (no text, script, image or external reference; inks limited to their colours), pixel cuts on whole pixels, wordmark source, tile allocation, N/D and copper rules in the tessellation, templates without scripts or remote resources, 22 PNG exports with expected sizes |
| Contrast and colour vision | All pairs pass; full tables in [accessibility.md](accessibility.md) |
| `npm run brand:build -- --check` | 50 generated files up to date |

## DESIGN.md lint (`npx @google/design.md@0.4.0 lint brand/DESIGN.md`)

0 errors, 92 warnings, 1 info.

- 91 `orphaned-tokens`: theme, semantic and data colours that no component token references. They are consumed by
  charts and themes, not by components; the warning is expected.
- 1 `token-like-ignored` on `motion`: the format's README lists `motion` in the schema, but linter 0.4.0 does not
  recognise it yet. Kept deliberately.
- No `contrast-ratio`, `broken-ref`, `missing-primary` or `section-order` finding.

## Browser checks

| Page | Widths | Horizontal overflow | Console errors | Keyboard focus |
|---|---|---|---|---|
| `guidelines/brand-book.html` | 320, 390, 768, 1 280, 1 600 (dark) and 1 280 (light, reduced motion) | none | none | 2 px solid ring, 2 px offset |
| `templates/web/landing-sections.html` | 320, 1 280 | none | none | 2 px solid ring, 2 px offset |
| `templates/email/email-signature.html` | 600 | none | none | logo PNG loads from its relative path |

- Fonts loaded in the brand book: Archivo (specimen only), Newsreader, IBM Plex Sans, IBM Plex Mono.
- Theme switch: body background changes from `#F4F2ED` to `#121416`; the choice survives a reload when storage is available.
- Smallest text: 12 px everywhere except the two print specimens in the type table (report-table 11.3 px and
  report-footnote 10 px, which are 8.5 pt and 7.5 pt shown at real size).
- Print: A4 PDF of the brand book, 26 pages, backgrounds printed, navigation hidden.
- Logos were inspected at 16, 24, 32 px (pixel cuts) and at 40 px and above (master): seam and inlay legible; in
  black and white the small cuts knock the inlay out.
- Templates were rendered to PNG previews in `assets/png/` and inspected: no clipped text, fictional content only.

## Not verified here

- Rendering in Safari, Firefox and mail clients (Outlook, Gmail) — to do in phase 5C or 5D on real devices.
- Screen-reader reading order of the brand book (structure uses landmarks, headings and labelled SVGs; not tested with a screen reader).
- Trademark availability (see brand book, Governance).
