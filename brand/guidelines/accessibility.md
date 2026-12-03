# Tessera accessibility audit (tokens)

  <!-- Généré par brand/scripts/build.ts depuis tokens/tessera.tokens.json. Ne pas modifier à la main. -->

  Computed from `tokens/tessera.tokens.json` by `brand/scripts/audit.ts`; the same functions run in `brand/brand.test.ts`, so this report and the test suite cannot disagree.
  Browser checks (focus, reflow, reduced motion, print) are recorded separately in [validation.md](validation.md).

  ## Summary

  | Check | Pairs | Passing | Threshold |
  |---|---:|---:|---|
  | Contrast, text | 88 | 88 | WCAG 2.2 AA 1.4.3, 4.5:1 |
  | Contrast, interface and data marks | 48 | 48 | WCAG 2.2 AA 1.4.11, 3:1 |
  | Adjacent percentile tiers, simulated vision | 12 | 12 | OKLab ΔE×100 ≥ 9 normal, ≥ 7 protanopia, deuteranopia, tritanopia |
  | Copper versus every data colour | 3 | 3 | OKLab ΔE×100 ≥ 12 |

  ## Restrictions that the numbers depend on

  - In the light and paper themes copper text is never set on `background.raised` (4.26:1 to 4.46:1). Links and copper labels sit on canvas or surface.
  - Text on percentile tiles uses obsidian or white, whichever contrasts more; tiles always print their value, so the tier colour is never the only carrier of meaning.
  - Data series stay distinguishable without colour: series 1 round marks, series 2 square, series 3 triangle, series 4 diamond, with direct labels. Their colour distance under simulated colour blindness is reported below and is not relied on.
  - Missing values use `border.control` dashed outlines and the label "N/D".

  ## Contrast

  | Theme | Kind | Foreground | Background | Ratio | Min | Result |
  |---|---|---|---|---:|---:|---|
  | dark | texte | text.primary `#F0EDE6` | canvas `#121416` | 15.79 | 4.5 | pass |
| dark | texte | text.secondary `#BDB8AE` | canvas `#121416` | 9.35 | 4.5 | pass |
| dark | texte | text.tertiary `#958F86` | canvas `#121416` | 5.76 | 4.5 | pass |
| dark | texte | accent (lien) `#C58A64` | canvas `#121416` | 6.32 | 4.5 | pass |
| dark | interface | border.control `#6F757B` | canvas `#121416` | 3.96 | 3 | pass |
| dark | interface | focus-ring `#D9A47F` | canvas `#121416` | 8.41 | 3 | pass |
| dark | texte | semantic.positive `#5CB88E` | canvas `#121416` | 7.65 | 4.5 | pass |
| dark | texte | semantic.negative `#E5736B` | canvas `#121416` | 6.15 | 4.5 | pass |
| dark | texte | semantic.warning `#E2B04A` | canvas `#121416` | 9.27 | 4.5 | pass |
| dark | texte | semantic.info `#7DB8E8` | canvas `#121416` | 8.70 | 4.5 | pass |
| dark | texte | semantic.neutral `#A3A9AE` | canvas `#121416` | 7.78 | 4.5 | pass |
| dark | texte | text.primary `#F0EDE6` | surface `#1B1E21` | 14.32 | 4.5 | pass |
| dark | texte | text.secondary `#BDB8AE` | surface `#1B1E21` | 8.48 | 4.5 | pass |
| dark | texte | text.tertiary `#958F86` | surface `#1B1E21` | 5.22 | 4.5 | pass |
| dark | texte | accent (lien) `#C58A64` | surface `#1B1E21` | 5.74 | 4.5 | pass |
| dark | interface | border.control `#6F757B` | surface `#1B1E21` | 3.59 | 3 | pass |
| dark | interface | focus-ring `#D9A47F` | surface `#1B1E21` | 7.63 | 3 | pass |
| dark | texte | semantic.positive `#5CB88E` | surface `#1B1E21` | 6.94 | 4.5 | pass |
| dark | texte | semantic.negative `#E5736B` | surface `#1B1E21` | 5.58 | 4.5 | pass |
| dark | texte | semantic.warning `#E2B04A` | surface `#1B1E21` | 8.41 | 4.5 | pass |
| dark | texte | semantic.info `#7DB8E8` | surface `#1B1E21` | 7.89 | 4.5 | pass |
| dark | texte | semantic.neutral `#A3A9AE` | surface `#1B1E21` | 7.05 | 4.5 | pass |
| dark | texte | text.primary `#F0EDE6` | raised `#25292C` | 12.54 | 4.5 | pass |
| dark | texte | text.secondary `#BDB8AE` | raised `#25292C` | 7.42 | 4.5 | pass |
| dark | texte | text.tertiary `#958F86` | raised `#25292C` | 4.57 | 4.5 | pass |
| dark | texte | accent (lien) `#C58A64` | raised `#25292C` | 5.02 | 4.5 | pass |
| dark | interface | border.control `#6F757B` | raised `#25292C` | 3.15 | 3 | pass |
| dark | interface | focus-ring `#D9A47F` | raised `#25292C` | 6.68 | 3 | pass |
| dark | texte | semantic.positive `#5CB88E` | raised `#25292C` | 6.08 | 4.5 | pass |
| dark | texte | semantic.negative `#E5736B` | raised `#25292C` | 4.88 | 4.5 | pass |
| dark | texte | semantic.warning `#E2B04A` | raised `#25292C` | 7.36 | 4.5 | pass |
| dark | texte | semantic.info `#7DB8E8` | raised `#25292C` | 6.91 | 4.5 | pass |
| dark | texte | semantic.neutral `#A3A9AE` | raised `#25292C` | 6.17 | 4.5 | pass |
| dark | texte | on-accent `#121416` | accent `#C58A64` | 6.32 | 4.5 | pass |
| dark | texte | on-accent `#121416` | accent-hover `#D49D79` | 7.82 | 4.5 | pass |
| dark | texte | on-accent `#121416` | accent-pressed `#A87150` | 4.52 | 4.5 | pass |
| dark | donnée | percentile tier 1 `#F39DB2` | surface `#1B1E21` | 8.19 | 3 | pass |
| dark | donnée | percentile tier 2 `#A64F47` | surface `#1B1E21` | 3.05 | 3 | pass |
| dark | donnée | percentile tier 3 `#7A7D7F` | surface `#1B1E21` | 4.04 | 3 | pass |
| dark | donnée | percentile tier 4 `#3A7BB2` | surface `#1B1E21` | 3.71 | 3 | pass |
| dark | donnée | percentile tier 5 `#84B4D9` | surface `#1B1E21` | 7.58 | 3 | pass |
| dark | donnée | series 1 `#7DB8E8` | surface `#1B1E21` | 7.89 | 3 | pass |
| dark | donnée | series 2 `#C3A6F0` | surface `#1B1E21` | 8.00 | 3 | pass |
| dark | donnée | series 3 `#E3CF78` | surface `#1B1E21` | 10.73 | 3 | pass |
| dark | donnée | series 4 `#6FC6A4` | surface `#1B1E21` | 8.20 | 3 | pass |
| dark | donnée | missing outline (border.control) `#6F757B` | surface `#1B1E21` | 3.59 | 3 | pass |
| light | texte | text.primary `#121416` | canvas `#F4F2ED` | 16.50 | 4.5 | pass |
| light | texte | text.secondary `#45494D` | canvas `#F4F2ED` | 8.11 | 4.5 | pass |
| light | texte | text.tertiary `#62666A` | canvas `#F4F2ED` | 5.17 | 4.5 | pass |
| light | texte | accent (lien) `#9A5730` | canvas `#F4F2ED` | 4.97 | 4.5 | pass |
| light | interface | border.control `#878075` | canvas `#F4F2ED` | 3.49 | 3 | pass |
| light | interface | focus-ring `#9A5730` | canvas `#F4F2ED` | 4.97 | 3 | pass |
| light | texte | semantic.positive `#1F7049` | canvas `#F4F2ED` | 5.41 | 4.5 | pass |
| light | texte | semantic.negative `#AC3C35` | canvas `#F4F2ED` | 5.44 | 4.5 | pass |
| light | texte | semantic.warning `#845900` | canvas `#F4F2ED` | 5.50 | 4.5 | pass |
| light | texte | semantic.info `#27669E` | canvas `#F4F2ED` | 5.39 | 4.5 | pass |
| light | texte | semantic.neutral `#5F656B` | canvas `#F4F2ED` | 5.27 | 4.5 | pass |
| light | texte | text.primary `#121416` | surface `#FFFFFF` | 18.46 | 4.5 | pass |
| light | texte | text.secondary `#45494D` | surface `#FFFFFF` | 9.08 | 4.5 | pass |
| light | texte | text.tertiary `#62666A` | surface `#FFFFFF` | 5.79 | 4.5 | pass |
| light | texte | accent (lien) `#9A5730` | surface `#FFFFFF` | 5.56 | 4.5 | pass |
| light | interface | border.control `#878075` | surface `#FFFFFF` | 3.91 | 3 | pass |
| light | interface | focus-ring `#9A5730` | surface `#FFFFFF` | 5.56 | 3 | pass |
| light | texte | semantic.positive `#1F7049` | surface `#FFFFFF` | 6.05 | 4.5 | pass |
| light | texte | semantic.negative `#AC3C35` | surface `#FFFFFF` | 6.08 | 4.5 | pass |
| light | texte | semantic.warning `#845900` | surface `#FFFFFF` | 6.16 | 4.5 | pass |
| light | texte | semantic.info `#27669E` | surface `#FFFFFF` | 6.03 | 4.5 | pass |
| light | texte | semantic.neutral `#5F656B` | surface `#FFFFFF` | 5.90 | 4.5 | pass |
| light | texte | text.primary `#121416` | raised `#EAE6DE` | 14.83 | 4.5 | pass |
| light | texte | text.secondary `#45494D` | raised `#EAE6DE` | 7.29 | 4.5 | pass |
| light | texte | text.tertiary `#62666A` | raised `#EAE6DE` | 4.65 | 4.5 | pass |
| light | interface | border.control `#878075` | raised `#EAE6DE` | 3.14 | 3 | pass |
| light | interface | focus-ring `#9A5730` | raised `#EAE6DE` | 4.46 | 3 | pass |
| light | texte | semantic.positive `#1F7049` | raised `#EAE6DE` | 4.86 | 4.5 | pass |
| light | texte | semantic.negative `#AC3C35` | raised `#EAE6DE` | 4.89 | 4.5 | pass |
| light | texte | semantic.warning `#845900` | raised `#EAE6DE` | 4.95 | 4.5 | pass |
| light | texte | semantic.info `#27669E` | raised `#EAE6DE` | 4.85 | 4.5 | pass |
| light | texte | semantic.neutral `#5F656B` | raised `#EAE6DE` | 4.74 | 4.5 | pass |
| light | texte | on-accent `#FFFFFF` | accent `#9A5730` | 5.56 | 4.5 | pass |
| light | texte | on-accent `#FFFFFF` | accent-hover `#82461F` | 7.38 | 4.5 | pass |
| light | texte | on-accent `#FFFFFF` | accent-pressed `#6C3917` | 9.39 | 4.5 | pass |
| light | donnée | percentile tier 1 `#8D1337` | surface `#FFFFFF` | 9.21 | 3 | pass |
| light | donnée | percentile tier 2 `#CE6A5C` | surface `#FFFFFF` | 3.60 | 3 | pass |
| light | donnée | percentile tier 3 `#87898B` | surface `#FFFFFF` | 3.51 | 3 | pass |
| light | donnée | percentile tier 4 `#427FAC` | surface `#FFFFFF` | 4.32 | 3 | pass |
| light | donnée | percentile tier 5 `#096495` | surface `#FFFFFF` | 6.43 | 3 | pass |
| light | donnée | series 1 `#2C6AA3` | surface `#FFFFFF` | 5.68 | 3 | pass |
| light | donnée | series 2 `#7A55B5` | surface `#FFFFFF` | 5.53 | 3 | pass |
| light | donnée | series 3 `#9C8400` | surface `#FFFFFF` | 3.68 | 3 | pass |
| light | donnée | series 4 `#2F8A64` | surface `#FFFFFF` | 4.25 | 3 | pass |
| light | donnée | missing outline (border.control) `#878075` | surface `#FFFFFF` | 3.91 | 3 | pass |
| paper | texte | text.primary `#121416` | canvas `#F0EDE6` | 15.79 | 4.5 | pass |
| paper | texte | text.secondary `#3F4347` | canvas `#F0EDE6` | 8.53 | 4.5 | pass |
| paper | texte | text.tertiary `#5C5F60` | canvas `#F0EDE6` | 5.51 | 4.5 | pass |
| paper | texte | accent (lien) `#9A5730` | canvas `#F0EDE6` | 4.75 | 4.5 | pass |
| paper | interface | border.control `#857E72` | canvas `#F0EDE6` | 3.44 | 3 | pass |
| paper | interface | focus-ring `#9A5730` | canvas `#F0EDE6` | 4.75 | 3 | pass |
| paper | texte | semantic.positive `#1F7049` | canvas `#F0EDE6` | 5.17 | 4.5 | pass |
| paper | texte | semantic.negative `#AC3C35` | canvas `#F0EDE6` | 5.20 | 4.5 | pass |
| paper | texte | semantic.warning `#845900` | canvas `#F0EDE6` | 5.27 | 4.5 | pass |
| paper | texte | semantic.info `#27669E` | canvas `#F0EDE6` | 5.16 | 4.5 | pass |
| paper | texte | semantic.neutral `#5F656B` | canvas `#F0EDE6` | 5.04 | 4.5 | pass |
| paper | texte | text.primary `#121416` | surface `#FAF8F3` | 17.40 | 4.5 | pass |
| paper | texte | text.secondary `#3F4347` | surface `#FAF8F3` | 9.40 | 4.5 | pass |
| paper | texte | text.tertiary `#5C5F60` | surface `#FAF8F3` | 6.07 | 4.5 | pass |
| paper | texte | accent (lien) `#9A5730` | surface `#FAF8F3` | 5.23 | 4.5 | pass |
| paper | interface | border.control `#857E72` | surface `#FAF8F3` | 3.79 | 3 | pass |
| paper | interface | focus-ring `#9A5730` | surface `#FAF8F3` | 5.23 | 3 | pass |
| paper | texte | semantic.positive `#1F7049` | surface `#FAF8F3` | 5.70 | 4.5 | pass |
| paper | texte | semantic.negative `#AC3C35` | surface `#FAF8F3` | 5.73 | 4.5 | pass |
| paper | texte | semantic.warning `#845900` | surface `#FAF8F3` | 5.80 | 4.5 | pass |
| paper | texte | semantic.info `#27669E` | surface `#FAF8F3` | 5.68 | 4.5 | pass |
| paper | texte | semantic.neutral `#5F656B` | surface `#FAF8F3` | 5.56 | 4.5 | pass |
| paper | texte | text.primary `#121416` | raised `#E6E1D7` | 14.17 | 4.5 | pass |
| paper | texte | text.secondary `#3F4347` | raised `#E6E1D7` | 7.66 | 4.5 | pass |
| paper | texte | text.tertiary `#5C5F60` | raised `#E6E1D7` | 4.94 | 4.5 | pass |
| paper | interface | border.control `#857E72` | raised `#E6E1D7` | 3.08 | 3 | pass |
| paper | interface | focus-ring `#9A5730` | raised `#E6E1D7` | 4.26 | 3 | pass |
| paper | texte | semantic.positive `#1F7049` | raised `#E6E1D7` | 4.64 | 4.5 | pass |
| paper | texte | semantic.negative `#AC3C35` | raised `#E6E1D7` | 4.67 | 4.5 | pass |
| paper | texte | semantic.warning `#845900` | raised `#E6E1D7` | 4.73 | 4.5 | pass |
| paper | texte | semantic.info `#27669E` | raised `#E6E1D7` | 4.63 | 4.5 | pass |
| paper | texte | semantic.neutral `#5F656B` | raised `#E6E1D7` | 4.53 | 4.5 | pass |
| paper | texte | on-accent `#FFFFFF` | accent `#9A5730` | 5.56 | 4.5 | pass |
| paper | texte | on-accent `#FFFFFF` | accent-hover `#82461F` | 7.38 | 4.5 | pass |
| paper | texte | on-accent `#FFFFFF` | accent-pressed `#6C3917` | 9.39 | 4.5 | pass |
| paper | donnée | percentile tier 1 `#8D1337` | surface `#FAF8F3` | 8.67 | 3 | pass |
| paper | donnée | percentile tier 2 `#CE6A5C` | surface `#FAF8F3` | 3.39 | 3 | pass |
| paper | donnée | percentile tier 3 `#87898B` | surface `#FAF8F3` | 3.31 | 3 | pass |
| paper | donnée | percentile tier 4 `#427FAC` | surface `#FAF8F3` | 4.07 | 3 | pass |
| paper | donnée | percentile tier 5 `#096495` | surface `#FAF8F3` | 6.05 | 3 | pass |
| paper | donnée | series 1 `#2C6AA3` | surface `#FAF8F3` | 5.35 | 3 | pass |
| paper | donnée | series 2 `#7A55B5` | surface `#FAF8F3` | 5.21 | 3 | pass |
| paper | donnée | series 3 `#9C8400` | surface `#FAF8F3` | 3.46 | 3 | pass |
| paper | donnée | series 4 `#2F8A64` | surface `#FAF8F3` | 4.01 | 3 | pass |
| paper | donnée | missing outline (border.control) `#857E72` | surface `#FAF8F3` | 3.79 | 3 | pass |

  ## Colour-vision simulation (Machado et al. 2009, severity 1.0)

  | Theme | Vision | Closest adjacent tiers (ΔE) | Closest series pair (ΔE, not relied on) | Result |
  |---|---|---:|---:|---|
  | dark | normal | 10.6 | 9.9 | pass |
| dark | protanopia | 8.7 | 2.8 | pass |
| dark | deuteranopia | 7.9 | 1.9 | pass |
| dark | tritanopia | 9.3 | 2.2 | pass |
| light | normal | 9.5 | 11.6 | pass |
| light | protanopia | 7.2 | 4.8 | pass |
| light | deuteranopia | 7.9 | 2.9 | pass |
| light | tritanopia | 8.1 | 5.6 | pass |
| paper | normal | 9.5 | 11.6 | pass |
| paper | protanopia | 7.2 | 4.8 | pass |
| paper | deuteranopia | 7.9 | 2.9 | pass |
| paper | tritanopia | 8.1 | 5.6 | pass |

  ## Copper separation

  | Theme | Selection colour | Closest data colour (ΔE) | Result |
  |---|---|---:|---|
  | dark | `#C58A64` | 13.3 | pass |
| light | `#9A5730` | 12.0 | pass |
| paper | `#9A5730` | 12.0 | pass |
  