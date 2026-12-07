# Phase 5D-R — public marketing experience refactor: final report

Base commit `60e15f8` (main, after phase 5F). Direction "Evidence Assembly Room". Dependency, prototype and design
decisions: [decisions.md](decisions.md). Visual and motion rules: [design-system.md](../design-system.md#public-marketing-pages-phase-5d-r).
The production address is written `<prod>`.

> **Merge and deployment evidence.** A file cannot contain the SHA of the merge commit that adds it. The PR number,
> the CI results on the final commit and, if a merge is authorised, the merge SHA, the Heroku deployment status and
> the public smoke test are recorded in the pull request and in the phase hand-over message.

## 1. Context and scope

Phase 5D shipped server-rendered public pages (`/`, `/features`, `/pricing`, `/help`, legal drafts) with the brand
tokens but a generic structure: a hero, a fictional profile card, feature lists, the plan comparison and a FAQ, with
no motion. Phase 5D-R redesigns their visual and editorial language, the home page first, without touching what
the pages promise: offers, prices, data rights, legal drafts and indexing are unchanged, and every call to action
kept its target and `data-track` name. On the home page, the plan cards (`plan_selected`) and the "Comparatif
détaillé" link now live only on `/pricing` (section 13).

| Route | What changed |
|---|---|
| `/` | Rewritten in the order of the brief: header; hero "Evidence, assembled." with a fictional dossier assembling (profile tessellation of the real Regista role); 01 from signal to proof (one statistic gaining population, season, tier, reliability); 02 one sticky narrative in five steps (need → filtering → comparison → context → report); 03 comparison room (three fictional candidates, strip chart and data table); 04 recruitment work (catalogue functions only); 05 three reconstructed module previews (player database, similar players, pass network); 06 proof and governance (what is shown, what is withheld); 07 method on a fictional profile; final call to action (same links as before). The previous home also held the plan cards and the FAQ; the brief's order has no place for them, so they now live only on `/pricing` and `/help` (see section 13). |
| `/features` | Same functions and offer tags, rebuilt on the shared primitives and grouped by step of the scouting work (offer tags read from the catalogue). Text changes: the "Ce que Tessera ne fait pas" list was rewritten (the missing-value promise narrowed as in the FAQ, the line "Le navigateur n'invente aucun chiffre" dropped, lines on observation and on data rights added), and the player database card says "percentiles par poste" instead of "par rôle". |
| `/pricing` | Readability only: same comparison table generated from `planComparison.ts`, same cards, same wording, no price. |
| `/help` | Structure and reading: sections on the primitives, and a FAQ search (native search field revealed by `site.ts`, count announced in a `role="status"` region, no match message). |
| Header and footer | Shared `PublicHeader`, `PublicFooter`, `MarketingShell`; the footer logo reuses the header logo through `<use>`. |
| Server | Public pages also served with Brotli when the browser accepts it (section 5). |

## 2. Initial audit (read-only, before any change)

A read-only audit (four readers and a critic, on `60e15f8`) mapped the render pipeline, the brand rules, the
product capabilities that can be shown, and the tests and checks the redesign had to keep. Findings that shaped the
work:

- **Structure.** Pages are rendered by `renderToStaticMarkup` without hydration; `site.ts` is the only page module
  (`theme/boot.js` only sets `data-theme` before the first paint), and a test pins its imports. Anything new had to
  be CSS, SVG or a `data-*` attribute.
- **Motion.** No animation, scroll timeline or sticky sequence on the public pages. The global reduced-motion rule in
  `styles/index.css` shortens durations but does not cancel `animation-timeline`, so scroll-driven animation had to
  be declared inside `@media (prefers-reduced-motion: no-preference)`; `check:site` requires zero animations under
  reduce.
- **Brand.** Copper never codes a performance (`brand/DESIGN.md`); an animated logo is not an approved variant
  (`brand-book.html`). Both overrode literal readings of the brief (see [decisions.md](decisions.md#arbitrations-between-the-brief-and-the-brand-rules)).
- **Claims.** The previous fictional profile used metrics the product does not measure or name ("Pressions
  réussies", "Pertes évitées", "Ballons récupérés", "xG + xA par 90"). The redesign uses only `metricLabel` labels.
- **Checks.** `check:site` covered 320, 640, 768, 1,024 and 1,600 px on two routes only, and had no check for
  reduced motion per route, sticky elements, target size or the footer layout. These were added (section 6).
- **Pre-existing issues outside the scope** are listed in section 9.

Baseline measurements of the four routes (Lighthouse, screenshots, keyboard order, links) were taken on a production
build of `60e15f8`, served locally with throw-away credentials.

## 3. Architecture

- **Primitives** (`components/site/primitives.tsx`): `EditorialHero`, `SectionTransition`, `EvidenceFragment`,
  `ProofFrame`, `AnnotationMark`, `MetricAnnotation`, `ScrollNarrative`, `DossierProgress`, `ProductViewport`,
  `OfferTag`, `MotionBoundary`, plus `siteNumberFormat` (`fr-FR` with U+00A0, inside the Latin-1 font subset).
  Server-rendered, no state, no effect. One stylesheet, `styles/site.css`, with no colour value.
- **Examples** (`components/site/synthetic.ts`): every example value on the public pages (profile, signal chain,
  scout ratings, reliability shares, team style, report table, funnel, similarity, comparison, pass network,
  previews; a test rejects ratings, percentiles or shares written in `home.tsx` and checks them against the
  application's definitions); one fictional named player, the others "Candidat B" to "Candidat E"; labels from
  `metricLabel`; each figure flagged "fictif", "fictives" or "exemple" on screen. The hero tessellation uses the
  real Regista preset and the application's `buildTessellation`.
- **Motion** is a CSS layer on top of the final markup: hero assembly on load (320 ms, 40 ms stagger), scroll-linked
  entry of the signal chain and narrative figures inside `@supports (animation-timeline: view())`, sticky step text
  from 1,024 × 720 px. Transform only, no loop, no opacity on content, nothing under reduced motion. Animations and
  the sticky text apply only inside a `data-motion` zone (a test checks every selector); the short transitions
  (button colours, the rotation of the FAQ sign) are declared outside it and removed under reduced motion.
- **Rendering cost.** On the home page, each section after the hero and each narrative step use
  `content-visibility: auto` with a reserved size (`auto 900px`, `auto 640px`): Chromium skips style and layout of
  the sections far from the viewport at load and on a theme change, and they stay in the accessibility tree,
  find-in-page and the tab order. The short pages do without it (section 5). Under reduced motion
  `styles/site.css` sets `transition-property: none` on the root, the body, `.site` and everything inside it
  (section 5).
- **Module split.** `availability()` moved to `components/site/availability.ts` (move only, re-exported), FAQ search
  in `components/site/faqFilter.ts` (pure functions; the bundle boundary test admits it explicitly).
- **Weight.** `TesseraLogo` gains an optional `id`; `SiteLogo copy` draws the footer logo with `<use>`. Public pages
  are compressed once with Brotli (quality 11, `node:zlib`, off the main thread, per-route cache) next to gzip;
  `acceptedEncoding` honours `q=0`. Robots and sitemap never get Brotli (gzip above 1 KB; both are shorter and go
  uncompressed).

| Area | Files |
|---|---|
| Pages | `components/site/{home,primitives,SiteLayout,pages,sections}.tsx`, `components/site/{synthetic,availability,faqFilter,routes}.ts`, `components/brand/TesseraLogo.tsx`, `styles/site.css`, `site.ts` |
| Server | `server/site/service.ts` |
| Quality | `scripts/site_quality.mjs` |
| Tests | `components/site/marketing.test.tsx` (new), `server/site/site.test.ts`, `components/site/planComparison.test.tsx` |
| Docs | `docs/phase-5d-r/*`, `docs/design-system.md`, `docs/launch/accessibility.md`, `docs/phase-5d/{final-report,dependency-decisions}.md`, `docs/roadmap.md`, `CLAUDE.md`, `.claude/skills/frontend-quality/SKILL.md` |

## 4. Prototypes and dependencies

Three throw-away variants were measured outside the repository: CSS only, CSS + Motion 14.14.0, GSAP 3.15.1 +
ScrollTrigger. **Kept: CSS only. No dependency added, removed or upgraded**; `package.json` and `package-lock.json`
are unchanged, so there is no licence delta and no removal test to run. Measurements and reasons:
[decisions.md](decisions.md#prototypes-throw-away-outside-the-repository).

## 5. Performance

Lab data only: no field data (CrUX) exists for these pages and none is claimed. Lighthouse 13.6.0 through
`@lhci/cli` 0.16.1, mobile preset (simulated throttling), production build served locally, **median of 5 runs** per route,
same machine and same configuration for both builds.

| Route | Build | Perf. | A11y | Best pr. | SEO | FCP | LCP | CLS | TBT | Transfer | Document |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `/` | before | 100 | 100 | 100 | 100 | 902 ms | 902 ms | 0.0001 | 1 ms | 136,615 B | 13,997 B |
| `/` | after | 100 | 100 | 100 | 100 | 906 ms | 906 ms | 0.0005 | 0 ms | 140,805 B | 13,921 B |
| `/features` | before | 100 | 100 | 100 | 100 | 902 ms | 902 ms | 0 | 0 ms | 130,928 B | 8,310 B |
| `/features` | after | 100 | 100 | 100 | 100 | 903 ms | 903 ms | 0.0001 | 0 ms | 133,982 B | 7,098 B |
| `/pricing` | before | 100 | 100 | 100 | 100 | 902 ms | 902 ms | 0.0006 | 0 ms | 133,088 B | 10,470 B |
| `/pricing` | after | 100 | 100 | 100 | 100 | 904 ms | 904 ms | 0 | 0 ms | 133,286 B | 6,402 B |
| `/help` | before | 100 | 100 | 100 | 100 | 902 ms | 902 ms | 0 | 0 ms | 130,634 B | 8,016 B |
| `/help` | after | 100 | 100 | 100 | 100 | 904 ms | 904 ms | 0 | 7 ms | 133,586 B | 6,702 B |

SEO 100 because both builds were measured with indexing on, as in the CI job; with the default (indexing off) the
`is-crawlable` audit fails on purpose. LCP, FCP and Speed Index move by at most 4 ms (+0.4 %). Two values close to
zero move further in relative terms, both noise at this scale: **TBT on `/help`** (median 0 → 7 ms; runs 0, 0, 0, 0
and 10 ms before, 0, 3, 7, 10 and 19 ms after) and **CLS on `/`** (0.0001 → 0.0005; the baseline runs alternate
between 0.0001 and 0.0007, and an earlier pair of runs gave 0.0007 before and 0.0005 after). Earlier runs on
intermediate builds gave a TBT median of 9 ms on `/help` for the first version, 0 ms on `3e9b991` and 12 ms on
`e2b6758` (runs 0, 12, 12, 13 and 35 ms against 3 ms for the baseline then). Relative budgets on values this close to
zero carry no signal; the absolute values stay far under the thresholds (TBT 200 ms, CLS 0.1). Both builds measured
in the same session, on the final code.

**Budgets.** LCP ≤ 2.5 s, CLS ≤ 0.1 and performance ≥ 90: met on every route. No Lighthouse lab metric more than
10 % worse: met on every route for performance, LCP, FCP, Speed Index and transfer; TBT on `/help` (0 → 7 ms) and CLS
on `/` (0.0001 → 0.0005) are the exceptions, relative changes on values close to zero (see above). INP has no field
data; theme toggles take 40 to 64 ms at the median (56 to 88 ms at worst) with the CPU slowed four times (below).

**Supplementary measurements under 4× CPU, read strictly against the 10 % budget: not met.** First paint stays within
10 % at the median on every route, but the upper bound of its 90 % interval passes 10 % on `/features` (60 runs: +10.9 %
desktop, +10.5 % mobile). The blocking time at load grows more in relative terms, by a few tens of milliseconds:
`/features` 22 → 46 ms on desktop and 24 → 38 ms on mobile, `/help` 20 → 31 and 23 → 31 ms, mobile `/pricing` 45 → 56
ms. The theme toggle on `/features` goes from 40 to 48 ms (+20 %), and scrolling the home page on desktop now has one
long task (4 ms of blocking time, none before). Lighthouse shows none of this (TBT 0 ms on `/features`), and the
absolute values stay far under the thresholds (TBT 200 ms, INP 200 ms). Flagged for decision in the pull request
rather than restructuring validated layouts late in the phase.

**First round trip.** The redesigned home page first measured LCP 1,058 ms (+17 %) because its gzip document
(18.4 KB) no longer fitted in the first simulated round trip (about 14 KB). Serving Brotli brought it back under one
round trip without removing content (13,031 B; Brotli's window spans the whole page, so it would give 12,952 B
even with the footer logo drawn in full). Reusing the header logo in the footer cuts the gzip document by about
2.8 KB (18.5 → 15.8 KB), which helps clients without Brotli but still leaves them above the first round trip
([decision](decisions.md#document-weight-and-compression)).

| Home page document | HTML | gzip (level 9) | Brotli (quality 11) |
|---|---|---|---|
| Before (`60e15f8`) | 62,169 B | 13,105 B | — |
| After | 74,443 B | 15,765 B | 13,031 B |

| Initial load per entry (gzip) | Before | After | Delta |
|---|---|---|---|
| `site.html` JS (`site.js`, shared chunk) | 3,002 B | 3,384 B | +382 B (budget +30 KB) |
| `site.html` CSS (shared stylesheet + `site.css`) | 18,465 B | 22,310 B | +3,845 B |
| `index.html` (application) JS / CSS | 467,837 / 17,507 B | 467,845 / 17,362 B | +8 / −145 B |
| `login.html` JS / CSS | 93,658 / 17,507 B | 93,663 / 17,362 B | +5 / −145 B |

Total transfer of the home page in Lighthouse: 136,615 → 140,805 B (+4,190 B; budget +150 KB). Fonts unchanged (92 KB, Latin-1 subsets
only: a test rejects any glyph outside them, which had cost two extra font files and a CLS of 0.070 during the
work). Server bundle `dist-server/production.js`: 289,766 → 350,271 B (page components).

**CPU 4× throttling.** Lighthouse simulates its throttling and does not show main-thread cost, so the four routes were
also loaded in Chromium through Playwright with `Emulation.setCPUThrottlingRate` 4, the baseline and the final build
served side by side on the same machine and loaded alternately; LCP from `PerformanceObserver`, blocking time from
long tasks beyond 50 ms, interaction latency from Event Timing (the longest interaction: two theme toggles on
desktop, typing in the FAQ search on `/help`).

- **First version: regression found and fixed.** The first redesigned home page had about 1,120 elements against 491, all styled
  and laid out before the first paint and again on every theme change. Median of 9 runs: LCP 264 → 324 ms on desktop
  and 256 → 328 ms on mobile, blocking time 80 → 154 ms, theme toggle 96 → 160 ms (200 ms at worst). Fix (`80e6e16`,
  narrowed in `e2b6758`): `content-visibility: auto` on the home sections after the hero and on each narrative step.
  The short pages do without it: all their sections sit within Chromium's proximity margin and are unlocked at once,
  so it only added a style and layout pass before the first paint (trace: 106 then 232 objects laid out).
- **Final build, first paint**: 25 alternating runs per route and device (60 on `/features` and `/help`), median
  LCP, relative difference with a 90 % bootstrap interval (2,000 resamples, fixed seed).

| Route | Desktop LCP | Difference (90 % interval) | Mobile LCP | Difference (90 % interval) |
|---|---|---|---|---|
| `/` | 240 → 248 ms | +3.3 % (−1.6 to +10.5) | 240 → 248 ms | +3.3 % (−3.2 to +10.2) |
| `/features` (60 runs) | 228 → 244 ms | +7.0 % (+3.5 to +10.9) | 222 → 232 ms | +4.5 % (+0.9 to +10.5) |
| `/pricing` | 228 → 240 ms | +5.3 % (−1.7 to +14.3) | 232 → 240 ms | +3.4 % (−6.5 to +12.5) |
| `/help` (60 runs) | 216 → 228 ms | +5.6 % (0 to +7.5) | 220 → 224 ms | +1.8 % (−1.8 to +8.4) |

Blocking time at load (median, long tasks beyond 50 ms): desktop `/` 57 → 61 ms, `/features` 22 → 46 ms, `/pricing`
47 → 47 ms, `/help` 20 → 31 ms; mobile `/` 59 → 61 ms, `/features` 24 → 38 ms, `/pricing` 45 → 56 ms, `/help` 23 → 31
ms (`/features` and `/help` from the 60-run series).

- **Where the short pages lose time.** A trace of `/features` (desktop, 9 runs) gives layout 44 → 54 ms and paint
  7.7 → 9.6 ms before the first paint, with style recalculation (40 → 39 ms) and style-sheet parsing (8.5 → 8.9 ms)
  unchanged: the rebuilt pages use more grid containers (`/features` 234 → 285 elements, `/help` 219 → 234). Their
  LCP is the repaint that follows the web-font swap (IBM Plex Sans Medium and SemiBold arrive after the first layout,
  in both builds), so a longer layout delays it.
- **Measurement noise.** A 25-run series on the build of `e2b6758`, with the same `/help` markup, gave +11.5 % on
  desktop and +12.0 % on mobile for `/help`; the series on the final build gives +1.9 % and +2.0 %, and the 60-run
  series +5.6 % and +1.8 %. At about 220 ms, one series of 25 runs cannot place a difference reliably on either side
  of 10 %; the 60-run series is the reference above. Preloading the two fonts, tried on `3e9b991`, recovered 4 to 8 ms
  over 9 runs, within noise, and was not kept.
- **Interaction** (final build, 9 runs): theme toggle, median and worst, `/` 72 → 64 ms (88), `/features` 40 → 48
  ms (72), `/pricing` 56 → 48 ms (80), `/help` 40 → 40 ms (56); FAQ search on mobile 16 ms (48 at worst). All under
  the 200 ms INP budget. Scrolling the whole home page: one long task and 4 ms of blocking time on desktop, against
  none before; none on mobile in either build.
- **Reduced motion** (5 runs): the global rule of `styles/index.css` shortens transitions to 0.01 ms but leaves
  `transition-property: all`, so on the baseline a theme toggle under reduced motion started a transition on every
  changed property of every element (1,362 on a home page of 491 elements). The public pages now run none (section 3).

| Route (desktop, theme toggle under reduced motion) | Baseline: transitions started, latency (worst) | Final |
|---|---|---|
| `/` | 1,362 · 376 ms (456) | 0 · 64 ms (72) |
| `/features` | 523 · 176 ms (232) | 0 · 48 ms (48) |
| `/pricing` | 1,186 · 336 ms (368) | 0 · 56 ms (96) |
| `/help` | 446 · 152 ms (168) | 0 · 56 ms (72) |
| `/legal`, `/privacy`, `/terms` | 265 to 332 · 96 to 104 ms | 0 · 32 to 40 ms |

On mobile: `/` 1,351 transitions and 400 ms against 0 and 48 ms; `/help` 434 and 152 ms against 0 and 48 ms. An earlier
series on `e2b6758` gave 464 ms (616 at worst) against 56 ms on the desktop home page.

All measurements in this section were taken on the final code, except the first version, the `e2b6758` series and the
preload test named as such.

**Header shift.** The theme toggle was rendered `hidden` and revealed by `site.ts`, a module that runs after the
first paint, which moved the sign-in link and menu by 52 px (header CLS 0.0006 before the phase, 0.0008 with the
redesigned header). `theme/boot.js`, the blocking script of the head, always sets `data-theme` before the first
paint, so the stylesheet now shows the toggle from the first paint and hides it only without script.

**Motion cost.** No script animation, no `requestAnimationFrame`, no canvas or WebGL, no infinite animation (checked
by `check:site` with `document.getAnimations()`); the animated properties are `transform` only.

## 6. Accessibility

- **axe-core 4.14.1** (WCAG 2.0, 2.1, 2.2 A and AA tags) on 7 routes × desktop and mobile × dark and light:
  **0 violations**.
- **`npm run check:site`: 311 checks passed, 0 failed** (273 before the phase). New checks: no animation,
  transition or sticky element under reduced motion on every route after scrolling the whole page, and no transition
  started by the theme toggle; in-page links of `/help` bring their target to the top of the view; animations on
  `transform` only and without loop; sticky narrative text on desktop only; FAQ search in the browser; every
  control at least 44 × 44 px (the WCAG 2.5.5 size; 2.5.8 asks for 24 px), links inside a sentence excepted (a link
  alone in its block is measured, which caught the home page's "Toutes les fonctionnalités" at 184 × 20 px, now
  44 px high); footer logo and source line kept in their column at 768, 900, 1,024 and 1,440 px.
- **Keyboard**: skip link first, same tab order as the visual order, visible focus on every stop, nothing obscured
  by the sticky text (WCAG 2.4.11).
- **Zoom**: 200 % and 400 % (640 and 320 px CSS) without horizontal scroll on the four routes.
- **Reduced motion**: same content, same links, same order; no animation, transition or sticky element, and the
  theme toggle starts no transition (checked on every route by `check:site` with `transitionrun` events; the previous
  pages started 265 to 1,362 per toggle, section 5).
- **Visualisations**: each chart (dossier tiles, proof bars, comparison strip, funnel, pass network) has a title, its
  population and season (checked by a test), a legend and a text equivalent (data table for the comparison room, a
  table of every drawn link for the pass network, written counts for the funnel); the module previews are lists and
  tables. Series are distinguished by shape as well as colour; a missing value is written "N/D" ("–" in the player
  database preview, as in the application) with a hidden "donnée absente".
- **Contrast**: text ≥ 4.5:1 from the tokens in both themes (axe colour-contrast rule, and the brand accessibility
  table); non-text ≥ 3:1 for controls, focus rings and data marks. The pass-network links used the context token
  (2.9:1 dark, 2.1:1 light on the preview background); they now use the tertiary ink, as in the application's
  pass-network tab (above 5:1), and a test computes the ratio of links and nodes from the generated tokens.
- Not done: screen-reader test with a real assistive technology (none available in this environment); Firefox and
  WebKit (not installed).

## 7. Content and rights

- **No new asset**: no photo, club or competition logo, player or club name, video or third-party image. Icons are
  the existing `lucide-react` set; the logo is the existing Assembled T, static.
- **Fictional data only**, from `synthetic.ts`, flagged on screen. The named example player is "Élian Torvel": the
  name previously taken from the brand book and brand templates (`brand/guidelines/brand-book.html`, `brand/scripts/`,
  `brand/templates/presentation/` and `report/`) carries the surname of real players, two of them present in the
  application's data. "Torvel" is absent from that data (`public/data`, checked on 7 December 2026), and two web
  searches the same day ("Torvel" with "footballer", and with "transfermarkt") returned no footballer of that name
  among their results (Wikipedia, ESPN, FotMob, Sofascore, Soccerway, National-Football-Teams). The brand assets and
  existing tests keep their name.
- **No fabricated claim**: no testimonial, customer, adoption figure, accuracy figure, data coverage number, price or
  certification. Offer labels come from the catalogue (`PLANS`, and the `withheld` list the server computes with
  `pendingFeatures`): `availability.ts` on the home page and `/features`, `planComparison.ts` on `/pricing`; withheld
  functions read "Pas encore ouvert aux offres" (home, features) or "Pas encore ouvert" (pricing) and never lead to an
  upgrade; owner functions are never named. The FAQ answer comparing Free and Pro is written by hand, unchanged
  since phase 5D.
- **Data attribution** unchanged in every footer (phase 5F line). The governance section names third-party providers,
  PitchAPI first, consistent with the data-rights register.

## 8. Adversarial review

Five reviewers (truthfulness against the application code, accessibility, brand and rights, CSS and motion,
regressions), each finding checked by an independent sceptic. **21 findings confirmed, all fixed**
(commits `d1c39ef`, `aa71344`); 7 rejected.

| Axis | Confirmed and fixed |
|---|---|
| Truthfulness | Hero and signal chain overstated reliability ("chaque chiffre arrive avec sa fiabilité"): now limited to per-90 values on the player card · player-database preview showed a percentile per cell and filters the module does not have: now the module's real value format, "Milieu central" and "Minutes jouées" chips · pass network shown as directed season totals: now undirected, per match, as in the Team analysis tab · fictional similarity score (86) impossible given the gaps shown: 88, with a test · team style rule misstated: no style under five matches, a trend from five to nine, observed from ten · blind evaluation: hidden until the first overall rating or until revealed |
| Accessibility | Pass-network node numbers below 12 px and hidden under 480 px: never hidden, at least 12.6 px from 320 to 1,600 px · comparison room: chart column header exposed while its cells were hidden: whole column hidden · `aria-label` on a `<p>`: visually hidden text instead |
| Brand and rights | "Une source nommée" attributed all data to PitchAPI: third-party providers, PitchAPI first · "Fermé tant que le droit n'est pas confirmé" too broad: functions the offer catalogue ties to a source whose redistribution right is not confirmed (home and features) · copper annotation marks: neutral rule · node numbers (same as above) · list showed 4 of 8 links: every drawn link |
| CSS and motion | Footer logo column crushed to 0 px between 768 and about 860 px: minimum 15rem, with a browser check · "N/D" in primary ink (equal specificity, site stylesheet last): tertiary ink · node numbers hidden under 480 px · comparison markers stretched from 1,024 px (`max-height` with `preserveAspectRatio="none"`): aspect ratio 1 · motion contract described wrongly in comments (the text is sticky, not the figure) |
| Regressions | "No content hidden behind motion" test cut the narrative after step 4: balanced-tag extraction, step 5 asserted · "Missing value: N/D, never zero" test passed on the tessellation regardless and skipped the table: now per tile and per preview |

| Rejected | Reason |
|---|---|
| "Le serveur décide" while entitlements default to off | The claim pre-dates the phase (`60e15f8`, card "Accès contrôlé par le serveur"); the heading "Le serveur décide" and its enumeration (file, row, field, AI call) are new wording of it; true for the enforced production mode the pages describe |
| Population presented as a competition | The text says "niveau de compétition" explicitly |
| "Tous les joueurs des saisons de votre offre" | Sentence unchanged since `60e15f8` |
| Privacy draft: "aucune mesure d'audience active" | Unchanged legal draft, outside the scope |
| Pass-network alternative text incomplete | The title is accurate; the list was completed anyway under the brand finding |
| Copper only on the best value | Prescribed by `brand/DESIGN.md` (outline on the selected tile only) |
| Missing value without a mark in the strip chart | The chart is `aria-hidden` and its own table row says "N/D" |

Seven checks fail on the previous code (six in `aa71344`, a browser check in `d1c39ef`; checked by restoring the
previous files). The wording fixes (hero, team style, blind evaluation, withheld functions), the minimum size of the
network numbers and the comment fix have no dedicated test.

A second verification pass on the finished work (five reviewers, each claim checked by a sceptic against the code,
the logs and the rendered pages) confirmed 33 inaccuracies, mostly in this report and in the documentation, all
corrected. Seven touched the pages and were fixed in code, each with a check that fails on the previous code:
example values written in `home.tsx` instead of `synthetic.ts`; "N/D" without hidden text in the comparison room;
season, population and stroke legend missing from the pass network and season from the funnel; "jamais zéro" left
in the method caption; the narrative motion not bound to its `data-motion` zone; the standalone "Toutes les
fonctionnalités" link at 20 px high, which the target check exempted as inline; pass-network links below 3:1. The
sitemap's encoding is now asserted as well.

## 9. Pre-existing issues reported, not changed

| Issue | Where | Why not changed |
|---|---|---|
| The FAQ answer on sources keeps the broad "une fonction qui dépend d'une source … reste fermée" | `components/site/sections.tsx` | Text from phase 5D (`0b2baf6`), unchanged since; to align with the narrower home wording in a follow-up |
| Footer attribution "Données football : PitchAPI." | `utils/dataAttribution.ts` | Phase 5F decision, tested on every route |
| The player card radar counts a missing value as 0 | `components/PlayerCard.tsx` | Frozen page; the public pages no longer claim a missing value is never zero (FAQ answer, `/features` list and the method caption narrowed; a test covers every route) |
| Attribution comment cites `DR-PITCHAPI-TERMS` instead of `DR-PITCHAPI-STATS` | `utils/dataAttribution.ts:7` | Comment in a phase 5F file |
| The global reduced-motion rule only shortens transitions (0.01 ms) and leaves `transition-property: all`, so a theme change under reduced motion starts a transition on every changed property of every element (1,362 on the previous home page, 464 ms under 4× CPU; section 5) | `styles/index.css` | Shared with the application and the sign-in pages; the public pages override it in `styles/site.css` (section 5), the application keeps it |
| The brand's example name is carried by real players | `brand/guidelines/brand-book.html`, `brand/scripts/` (brandbook, charts, templates, viz), `brand/templates/presentation/` and `report/`, tests | Brand assets; the public pages no longer use it |
| The server-side access claim is true only with `TESSERA_ENTITLEMENTS=enforce` (the claim pre-dates the phase; the heading "Le serveur décide" is new wording of it) | public copy | Production configuration, not changed |

## 10. Tests and CI

| Command | Result |
|---|---|
| `npx tsc --noEmit -p .` | pass |
| `npm test` | 120 files, 1,779 tests passed, 63 skipped (the four database integration files without `DATABASE_URL`, and tests that need `public/data`) |
| `npm run test:data` | 343 tests, OK |
| `npm run check:site` (local production build) | 311 passed, 0 failed |
| Lighthouse CI (local, CI assertions) | all assertions passed (section 5) |
| `npm run brand:build -- --check` | 59 generated files, all up to date |
| `npm run check:secrets` (tracked files and full history) | no probable secret (710 tracked files) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm run check:launch` | exit code 1, as expected: owner GO and legal identity missing |

Run on `7cca48b`, the last code change (`check:site` and Lighthouse on its production build; the other commands again
after the last documentation commit); the commits after it change documentation and screenshots only.

New or changed tests: `components/site/marketing.test.tsx` (labels identical to the application, every figure
flagged fictional, missing value per tile and per preview, one selection, complete narrative in order, no content
hidden behind motion, calls to action unchanged, pitch only in the network preview, animations confined to guarded
blocks and transform-only, no colour value, numbers never hidden, logo paths once per ink, no glyph outside the
font subsets, similarity arithmetic, complete network, governance wording, FAQ filter, example values read from
`synthetic.ts` and checked against the application's definitions, season and population of every chart, stroke
legend of the network, contrast of the network marks, motion selectors inside `data-motion`, no "jamais zéro" on any
route); `server/site/site.test.ts` (home section order, Brotli and gzip negotiation, `q=0`, same ETag, robots and
sitemap without Brotli).

## 11. Risks

| Risk | Mitigation |
|---|---|
| Browsers without scroll-driven animations (Firefox without flag, older Safari) | The rendered markup is the final state; those browsers show the page without the scroll-linked entries. Sticky text uses `position: sticky`, supported everywhere |
| Checked in Chromium only | Firefox and WebKit not installed here; layout uses grid, sticky and SVG features available in all current engines |
| Brotli adds work on the first request per route after a deploy | Done once per route, asynchronously in the thread pool, kept in the existing cache; gzip remains for clients without `br` |
| Copy accuracy drifts from the application | `marketing.test.tsx` binds labels, examples and offers to the application code and catalogue |

## 12. Rollback

Revert the merge commit and redeploy. No configuration, Config Var, migration, data or secret is involved; the
previous pages and gzip-only responses come back with the revert.

## 13. Unchanged

Prices (none published), offers and entitlements (`server/entitlements/` untouched, `ENTITLEMENTS_VERSION`
unchanged), data rights (`docs/launch/data-rights.json`, `TESSERA_DATA_RIGHTS` unset), Stripe and billing
(`server/billing/` untouched, live mode still refused), Supabase project, schema and migrations, webhooks, football
models and pipeline, AI prompts, launch gates, legal drafts (still "Projet, non validé"), indexing (`noindex` unless
`TESSERA_SITE_INDEXING=on`), analytics (no provider), Heroku configuration.

**Calls to action.** Every link kept on the home page has the same target and the same `data-track` name (hero and
final "Voir les offres" `primary_cta` and "Se connecter" `sign_in`, header and footer navigation); the other routes
keep exactly the same tracked links. Two things left the home page with sections the brief's order does not include:
the two plan cards ("Se connecter (offre Free)" and "(offre Pro)", `plan_selected`, both to `/login`) with the
"Comparatif détaillé" link, and the eight-question FAQ. The plan cards are unchanged on `/pricing`; the FAQ keeps the same
eight questions on `/help`, with one answer narrowed: "Que se passe-t-il quand une valeur manque ?" no longer says a
missing value is never replaced by zero, because the player card radar does exactly that (section 9); it now says
what the code guarantees (shown as "–" or "N/D", never matching a bounded filter). The home page links to both
pages. With no analytics provider configured, no event is lost today; if the owner wants the plan cards
back on the home page, they fit between the governance section and the final call to action. `npm run check:launch` still returns 1 as expected.

## 14. Limits

- Lab measurements on one machine; no field data.
- Under 4× CPU throttling the short pages paint 2 to 7 % later than before at the median (up to about 16 ms on
  `/features`) and their blocking time at load grows by up to 24 ms (`/features`, desktop), because the rebuilt
  layouts take longer; Lighthouse shows no change (section 5). Flagged for decision.
- Chromium only; no screen-reader session.
- The sticky narrative starts at 1,024 × 720 px; smaller or shorter windows get the stacked version by design.

## 15. Screenshots

`screenshots/` holds the redesigned home page (desktop 1,440 × 900 and mobile 390 × 844, dark and light), the
narrative and the comparison room, and the first screen of `/features`, `/pricing` and `/help` (desktop, dark), at
device pixel ratio 1, taken on the final build. Every figure in them is fictional. Screenshots of the
previous pages: [`../phase-5d/screenshots/after-*`](../phase-5d/screenshots/).
