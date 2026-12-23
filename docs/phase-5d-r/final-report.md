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
  `OfferTag`, `OfferPair`, `MotionBoundary`, plus `siteNumberFormat` (`fr-FR` with U+00A0, inside the Latin-1 font
  subset). Server-rendered, no state, no effect. One stylesheet, `styles/site.css`, with no colour value.
- **French typography** (`server/site/typography.ts`): the server passes the rendered markup through
  `frenchTypography` (no-break spaces before double punctuation, `%` and `·`, after `«`, in "sur 12", "par 90" and
  "31 à 69"; number ranges kept on one line outside SVG and attributes). No word changes; U+00A0 only (section 8).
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
- **Rendering cost.** On screen, each home section after the hero and each narrative step, and on `/features` below
  1,024 px the stages after the first and the "Method" section, use `content-visibility: auto` with a reserved size
  (`auto 900px`, `auto 640px`): Chromium skips their style and layout before the first paint. This deferral is for the
  first paint only: after `load`, `site.ts` releases the blocks one per frame (`content-visibility: visible` inline), and
  all of them at once when the browser restores a scroll position (reload, back without cache); without the script and
  in print nothing is deferred. A block still skipped is dropped from Chromium's accessibility tree, so keeping them
  skipped hid headings and links from screen readers (section 8). A pointer click on the theme toggle defers them
  again for the change and releases them the same way; from the keyboard, or from an assistive technology that sends
  a click without a pointer, the toggle defers nothing (section 6). The other short pages do without it (section 5).
  Under reduced motion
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
| Server | `server/site/{service,render,typography}.ts` |
| Quality | `scripts/site_quality.mjs` |
| Tests | `components/site/marketing.test.tsx` (new), `components/site/siteStylesheet.test.ts` (new), `server/site/typography.test.ts` (new), `server/site/site.test.ts`, `components/site/planComparison.test.tsx` |
| Docs | `docs/phase-5d-r/*`, `docs/design-system.md`, `docs/launch/accessibility.md`, `docs/phase-5d/{final-report,dependency-decisions}.md`, `docs/roadmap.md`, `CLAUDE.md`, `.claude/skills/frontend-quality/SKILL.md` |

## 4. Prototypes and dependencies

Three throw-away variants were measured outside the repository: CSS only, CSS + Motion 14.14.0, GSAP 3.15.1 +
ScrollTrigger. **Kept: CSS only. No dependency added, removed or upgraded**; `package.json` and `package-lock.json`
are unchanged, so there is no licence delta and no removal test to run. Measurements and reasons:
[decisions.md](decisions.md#prototypes-throw-away-outside-the-repository).

## 5. Performance

Lab data only: no field data (CrUX) exists for these pages and none is claimed. Three production builds were served
side by side on the same machine, with nothing else running: **before** (`60e15f8`, main before the phase), the
**previous version** of this pull request (`d59df4f`, public pages on the application's stylesheet) and the **final**
build (`efd60e7`: base stylesheet of `4c3aae8`, the fixes of the visual reviews of section 8 and deferred rendering
for the first paint only). The 4× CPU series load the builds in the same session; Lighthouse ran on "before" and
"final" in that session, and its figures for the previous version come from an earlier run. `79147d8`, the last code
change, only changes what a pointer click on the theme toggle does: the toggle figures below were measured on it.

**Lighthouse** 13.6.0 through `@lhci/cli` 0.16.1, mobile preset (simulated throttling), median of 5 runs per route.

| Route | Build | Perf. | A11y | Best pr. | SEO | FCP | LCP | CLS | TBT | Transfer | Requests | Document |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `/` | before | 100 | 100 | 100 | 100 | 902 ms | 902 ms | 0.0001 | 0 ms | 136,615 B | 11 | 13,997 B |
| `/` | final | 100 | 100 | 100 | 100 | 753 ms | 753 ms | 0.0005 | 0 ms | 130,527 B | 10 | 14,146 B |
| `/features` | before | 100 | 100 | 100 | 100 | 902 ms | 902 ms | 0 | 0 ms | 130,928 B | 11 | 8,310 B |
| `/features` | final | 100 | 100 | 100 | 100 | 752 ms | 752 ms | 0.0001 | 0 ms | 123,514 B | 10 | 7,133 B |
| `/pricing` | before | 100 | 100 | 100 | 100 | 903 ms | 903 ms | 0.0006 | 0 ms | 133,088 B | 11 | 10,470 B |
| `/pricing` | final | 100 | 100 | 100 | 100 | 757 ms | 757 ms | 0 | 0 ms | 122,788 B | 10 | 6,407 B |
| `/help` | before | 100 | 100 | 100 | 100 | 902 ms | 902 ms | 0 | 0 ms | 130,634 B | 11 | 8,016 B |
| `/help` | final | 100 | 100 | 100 | 100 | 753 ms | 753 ms | 0 | 4 ms | 123,067 B | 10 | 6,686 B |

FCP, LCP and Speed Index drop by about 150 ms (−16 to −17 %) on every route: the public pages now load one stylesheet
of 13.4 KB instead of two (20.1 KB), one render-blocking request fewer (see "Rendering cost" below). The previous version
measured 903 to 906 ms with the same transfer as before plus 0.2 to 4.2 KB. SEO 100 because all builds were measured
with indexing on, as in the CI job; with the default (indexing off) the `is-crawlable` audit fails on purpose.

Three values close to zero move up, each far under its threshold (CLS 0.1, TBT 200 ms): **CLS on `/`**
0.0001 → 0.0005 (0.0005 in five runs out of five; before 0.0001 in four runs and 0.0019 in one), **CLS on
`/features`** 0 → 0.0001 (before 0.0006 in one run of five) and **TBT on `/help`** 0 → 4 ms (runs 0 ms five times
before; 0, 0, 4, 5 and 5 ms after). CLS is lower than before on `/pricing` (0.0006 → 0). The TBT of `/` stays at 0 ms
(runs 0, 2, 0, 0 and 1 ms); an earlier session of `ed06b9b` measured one run at 232 ms, the first of that session,
which ten more runs did not reproduce (0 to 6 ms). In the 60-pass 4× CPU series below, which loads the builds in
rotation, the blocking time at load of `/` stays at 38 ms on desktop and goes from 40 to 32 ms on mobile, and that of
`/help` from 0 to 4 ms on desktop and stays at 0 ms on mobile. The remaining shift of
`/` is the hero's "Se connecter" link moving by a fraction of a pixel when IBM Plex Sans Medium replaces its fallback
in the "Voir les offres" button beside it, a shift the baseline has as well (0.0007 in two of its runs).

**Budgets.** LCP ≤ 2.5 s, CLS ≤ 0.1 and performance ≥ 90: met on every route. No Lighthouse lab metric more than 10 %
worse: met on every route for performance (unchanged at 100), FCP, LCP, Speed Index, transfer and requests (all better
than before); the exceptions are the three values close to zero above. INP has no field data; interaction latency under
4× CPU is below.

**CPU 4× throttling.** Lighthouse simulates its throttling and does not show main-thread cost, so the four routes were
also loaded in Chromium through Playwright with `Emulation.setCPUThrottlingRate` 4, the three builds loaded in
rotation (order reversed every other pass); LCP from `PerformanceObserver`, blocking time from long tasks beyond
50 ms. Median of 60 passes per route, device and build; difference with "before" and its 90 % bootstrap interval
(2,000 resamples, mulberry32 generator, fixed seed).

| Route | Device | Before | Previous version | Final | Final vs before (90 % interval) |
|---|---|---|---|---|---|
| `/` | desktop | 208 ms | 204 ms (−1.9 %) | 200 ms | −3.8 % (−5.7 to 0.0) |
| `/features` | desktop | 170 ms | 184 ms (+8.2 %) | 176 ms | +3.5 % (−2.3 to +7.1) |
| `/pricing` | desktop | 188 ms | 188 ms (0.0 %) | 184 ms | −2.1 % (−4.3 to 0.0) |
| `/help` | desktop | 164 ms | 176 ms (+7.3 %) | 168 ms | +2.4 % (0.0 to +7.5) |
| `/` | mobile | 200 ms | 192 ms (−4.0 %) | 200 ms | 0.0 % (−3.9 to +2.0) |
| `/features` | mobile | 164 ms | 180 ms (+9.8 %) | 158 ms | −3.7 % (−8.2 to +1.2) |
| `/pricing` | mobile | 184 ms | 188 ms (+2.2 %) | 180 ms | −2.2 % (−4.3 to +2.2) |
| `/help` | mobile | 160 ms | 176 ms (+10.0 %) | 168 ms | +5.0 % (−1.2 to +7.7) |

Blocking time at load (median; before → previous version → final): desktop `/` 38 → 37 → 38 ms, `/features`
5 → 16 → 3 ms, `/pricing` 20 → 14 → 10 ms, `/help` 0 → 9 → 4 ms; mobile `/` 40 → 32 → 32 ms, `/features`
0 → 15 → 0 ms, `/pricing` 5 → 25 → 11 ms, `/help` 0 → 5 → 0 ms.

Read against the 10 % budget: the final median is within budget on every route and device, and so is the upper bound
of every 90 % interval (+7.7 % at most, mobile `/help`). It is faster than before on four of the eight pairs (mobile
`/features` −3.7 %), equal on mobile `/`, and 2.4 to 5.0 % slower on the three others (desktop `/features` and
`/help`, mobile `/help`), with intervals that all include zero (desktop `/help` at its lower bound).
LCP values come in steps of a few milliseconds, so the resampled differences are lumpy and a median can sit near one
end of its interval (desktop `/`); with 60 other seeds the final build's bounds move by 1.2 points at most. Intervals
published for earlier builds were first computed by a measurement script whose random generator was faulty
(floating-point arithmetic, a period of 10,466 draws); every interval here comes from the corrected script.
The previous version stays within budget at the median in this series, but the upper bound of its
interval is above 10 % on four pairs (desktop `/features` and `/help`, mobile `/features` and `/help`). At about
200 ms one series moves by several percent from the next: the previous version gave desktop `/features` +9.2 %,
+13.5 %, +5.6 % and +8.2 % in the last four series, and mobile `/features` +4.5 %, +12.5 %, +8.2 %, +11.7 %, +8.0 %
and +9.8 % in six.
The builds of a series are therefore always loaded in rotation and only compared within that series.

- **Interaction** (theme toggle with the pointer, median and worst, before → final). Home page, 11 passes, three
  builds in rotation: desktop 56 (80) → 64 (80) ms, mobile 56 (72) → 48 (64) ms, and no long task after the click
  (on `efd60e7`, which restyled every block on a toggle: 104 (120) and 80 (112) ms, then a long task of up to 92 ms).
  `/features`, same series: 40 (56) → 40 (56) ms on desktop, 40 (72) → 40 (48) ms on mobile. `/pricing` and `/help`
  (9 passes, desktop): 56 (56) → 48 (64) ms and 40 (48) → 40 (56) ms. FAQ search on mobile `/help` 16 ms (32 at
  worst), a feature the baseline does not have. A theme toggle from the keyboard restyles the whole page, as on
  `efd60e7` (section 14). All under the 200 ms INP budget. Scrolling the whole page (9 passes, `/` and `/features`,
  desktop and mobile): no long task in either build.
- **Reduced motion** (5 passes): the global rule of `styles/index.css` shortens transitions to 0.01 ms but leaves
  `transition-property: all`, so on the baseline a theme toggle under reduced motion started a transition on every
  changed property of every element (1,362 on a home page of 491 elements). The public pages now run none (section 3).

| Route (desktop, theme toggle under reduced motion) | Before: transitions started, latency (worst) | Final |
|---|---|---|
| `/` | 1,362 · 376 ms (432) | 0 · 56 ms (64) |
| `/features` | 523 · 152 ms (152) | 0 · 40 ms (56) |
| `/pricing` | 1,186 · 288 ms (336) | 0 · 48 ms (56) |
| `/help` | 446 · 120 ms (136) | 0 · 40 ms (40) |
| `/legal`, `/privacy`, `/terms` | 265 to 332 · 88 to 104 ms | 0 · 32 ms |

On mobile: `/` 1,351 transitions and 296 ms (368) against 0 and 40 ms (48); `/help` 434 and 112 ms (136) against 0
and 32 ms (40).

**Rendering cost: what regressed and what fixed it.**

- **First version of the home page.** About 1,120 elements against 491, all styled and laid out before the first
  paint and again on every theme change. Median of 9 passes: LCP 264 → 324 ms on desktop and 256 → 328 ms on mobile,
  blocking time 80 → 154 ms, theme toggle 96 → 160 ms (200 ms at worst). Fix (`80e6e16`, narrowed in `e2b6758`):
  `content-visibility: auto` on the home sections after the hero and on each narrative step. The short pages do
  without it: all their sections sit within Chromium's proximity margin and are unlocked at once, so it only added a
  style and layout pass before the first paint (trace: 106 then 232 objects laid out).
- **Short pages, previous version.** Under 4× CPU `/features` (both devices) and `/help` on desktop painted later
  than before (table above; `/help` mobile +10.6 % in the first series after the regression) and the blocking time of `/features` doubled. The public pages loaded the application's stylesheet, whose Tailwind
  base sets 51 `--tw-*` custom properties on every element and pseudo-element (`*, ::before, ::after`), and the
  rebuilt pages have more elements (`/features` 234 → 285); removing that one rule from the previous version cut
  style recalculation before the first paint of `/features` from 35.6 to 27.4 ms in one experiment.
- **Fix (`4c3aae8`): a base stylesheet of their own.** The public pages compile the same `styles/index.css` with their
  own Tailwind configuration (`styles/site-base.css`, `tailwind.site.config.js`): same tokens, fonts, base rules and
  class names, but `content` limited to the files that produce public markup (`SITE_CONTENT`) and
  `experimental.optimizeUniversalDefaults`, so the `--tw-*` defaults are set only on the elements whose utilities read
  them (in the current markup `.transform`, `.filter` and `.tabular-nums`). They load one stylesheet instead of two.
  The LCP series above show the effect; the traces of the first paint point the same way in most runs.
  Style recalculation before the first paint of `/features`, previous version → clean stylesheet, 21 passes: first run
  41.6 → 33.6 ms on desktop and 38.6 → 28.7 ms on mobile (on `4c3aae8`); final session 28.0 → 25.2 ms on desktop and
  28.5 → 26.0 ms on mobile (on `ed06b9b`; before the phase 26.6 and 26.2 ms). Between runs of 21 passes the same
  build moves by up to 16 ms (previous version on mobile: 38.6, 44.8, 34.4 and 28.5 ms in four runs), so these traces
  give a direction, not a size. Rendering was identical when the
  stylesheet changed: 135 full-page screenshots (9 routes, 6 widths from 320 to 1,600 px, both themes, open menu,
  open FAQ item, keyboard focus) compared byte for byte between the previous version and `4c3aae8`, no difference;
  the 15 of the home page were taken with its deferred sections forced to render in both builds
  (`content-visibility: visible`), because a full-page capture leaves the sections outside the window unpainted. The
  application keeps `tailwind.config.js`, and its stylesheet was unchanged by this fix (same file hash at `4c3aae8`;
  it has since gained one unused rule of 12 B, see the initial load table below).
  `components/site/siteStylesheet.test.ts` compiles the same stylesheet with the markup rendered on every public route
  as its only content and fails if any rule this produces is missing from the shipped one (a file that produces public
  markup missing from `SITE_CONTENT`; a non-regression case checks that an application primitive and an
  arbitrary-value utility are reported), if the universal rule comes back, if the base (tokens, fonts, focus,
  selection) goes missing, or if `site.ts` imports the application's stylesheet again. Cost: going from a public page
  to `/login` no longer finds the application's stylesheet in cache (CSS over the path home → `/login`, as served
  with gzip: 18,599 B before the phase, 22,479 B with the previous version, 29,986 B now; one more render-blocking
  download on `/login`;
  [decision](decisions.md#base-stylesheet-of-the-public-pages)).
- **Visual review fixes (`a7d63ad`, then `8d8d231` and `d557102`, then `efb2912`, `bc61db1` and `ed06b9b`).** They
  add the no-break-space markup and `text-wrap: balance` / `pretty` (section 8); the second round adds a container
  query on the hero dossier, a grid header and a few more no-break spans; the third, `text-wrap: pretty` on the hero
  pieces, a wrapping row for the offer notes and spacing rules. The last two rounds are measured in the series above. The first round was measured on `a7d63ad`
  against `4c3aae8` and against `a7d63ad` with both `text-wrap` rules removed (same session, 40 passes, 4× CPU): LCP
  206, 210 and 216 ms on desktop `/features`, 244, 236 and 256 ms on desktop `/`, 208, 204 and 216 ms on mobile
  `/features`, 232, 228 and 228 ms on mobile `/` (`a7d63ad`, `4c3aae8`, without `text-wrap`): on every pair the
  three intervals against "before" overlap. Traces of the first paint of desktop `/features` (21 passes) put layout
  at 48.1 ms with the rules against 40.4 ms without, a cost that does not show in LCP; on mobile 42.9 against
  40.4 ms. Kept.
- **Deferred rendering, last review (`d1a1d42`, `354f238`, `79147d8`).** Measured again against two copies of
  `ed06b9b` in rotation (60 passes, 4× CPU), deferring the later stages and the method section of `/features` below
  1,024 px gained 6.8 % on mobile (`d1a1d42`). The last adversarial review of that commit found that a block kept
  skipped is missing from the accessibility tree, and three more defects (restored position, End key, print); since
  `354f238` the blocks are skipped for the first paint only and `site.ts` releases them one per frame after load
  ([decision](decisions.md#deferred-rendering-first-paint-only)). The released blocks were then restyled on every theme
  toggle (on `efd60e7`, home page under 4× CPU: 104 ms on desktop and 80 ms on mobile, then a long task of up to
  92 ms); since `79147d8` a pointer click on the toggle defers them again during the change and releases them the
  same way (home page 64 and 48 ms, no long task after the click; "Interaction" above).
- **What remains.** On desktop, layout before the first paint of `/features` still costs about 6.5 ms more than before
  under 4× CPU (30.1 → 36.6 ms, 21 passes, LCP in the same traces 184 → 180 ms): the steps use more grid containers
  (223 → 331 layout objects), and `text-wrap` accounts for part of it. On mobile it is back to the level of before
  (30.8 → 30.1 ms, LCP 180 → 180 ms; previous version 35.7 ms and 184 ms): the later stages are skipped at the first
  paint (216 → 136 layout objects). Tried and not kept, each measured: preloading IBM Plex Sans Medium and SemiBold
  (removes the relayout at the font swap, 7 to 8 ms of layout, but no LCP gain and one more early request); three
  simplifications of the step grid (pixel-identical, no measurable gain); deferred rendering of `/features` at every
  width (no gain at desktop width, where the page almost fits in the browser's proximity margin).

All measurements in this section were taken on the final build (`efd60e7`; the toggle figures on `79147d8`), except
the first version, the stylesheet experiments and the earlier series named as such.

**First round trip.** The redesigned home page first measured LCP 1,058 ms (+17 %) because its gzip document
(18.4 KB) no longer fitted in the first simulated round trip (about 14 KB). Serving Brotli brought it back under one
round trip without removing content: 13,226 B as served by the final build (14,146 B with headers in the Lighthouse
run above, where the home page reaches the same LCP as the shorter routes). Brotli's window spans the whole page: on the previous
version, 12,952 B with the footer logo drawn in full against 13,031 B with `<use>`. Reusing the header logo in the
footer cut the gzip document by about 2.8 KB (measured on an earlier version: 18.4 → 15.6 KB), which helps clients
without Brotli but still leaves them above the first round trip
([decision](decisions.md#document-weight-and-compression)).

| Home page document (as served, same `Host` header) | HTML | gzip (level 9) | Brotli (quality 11) |
|---|---|---|---|
| Before (`60e15f8`) | 62,169 B | 13,104 B | — |
| Before the visual review (`4c3aae8`) | 74,369 B | 15,755 B | 13,042 B |
| Final (`fd55063`) | 77,595 B | 15,979 B | 13,226 B |

| Initial load per entry (gzip level 9, files of the Vite manifest) | Before | Previous version | Final | Final vs before |
|---|---|---|---|---|
| `site.html` JS (`site.js`, shared chunk) | 3,002 B | 3,388 B | 3,651 B | +649 B (budget +30 KB) |
| `site.html` CSS | 18,416 B (two files) | 22,265 B (two files) | 12,441 B (one file) | −5,975 B |
| `index.html` (application) JS / CSS | 466,380 / 17,451 B | 466,387 / 17,306 B | 466,386 / 17,318 B | +6 / −133 B |
| `login.html` JS / CSS | 93,308 / 17,451 B | 93,312 / 17,306 B | 93,314 / 17,318 B | +6 / −133 B |

Final = `fd55063`, the code of `79147d8` with one variable of a test renamed. `site.js` gains the release of the
deferred blocks and the pointer toggle (+265 B over `ed06b9b`). The application's stylesheet gains one rule over that
of `4c3aae8`, `.text-wrap { text-wrap: wrap }` (12 B): its Tailwind configuration scans `components/**`, test files
included, and a test of `components/site` contains the word; the application does not use the class. The same scan
had added an unused `.ring` utility to both stylesheets from `354f238` (a variable of a test, renamed in `fd55063`):
the measured build `efd60e7` carries it (public stylesheet 12,580 B, application 17,425 B). Total transfer of the home
page in Lighthouse: 136,615 → 130,527 B (−6,088 B; budget +150 KB), stylesheet 20,543 → 13,691 B as transferred.
Fonts unchanged (92 KB, Latin-1 subsets only: a test rejects any glyph outside them, which had cost two extra font
files and a CLS of 0.070 during the work). Server bundle `dist-server/production.js`: 289,766 → 352,955 B (page
components).

**Header shift.** The theme toggle was rendered `hidden` and revealed by `site.ts`, a module that runs after the
first paint, which moved the sign-in link and menu by 52 px (header CLS 0.0006 before the phase, 0.0008 with the
redesigned header). `theme/boot.js`, the blocking script of the head, always sets `data-theme` before the first
paint, so the stylesheet now shows the toggle from the first paint and hides it only without script.

**Motion cost.** No script animation, no canvas or WebGL, no infinite animation (checked by `check:site` with
`document.getAnimations()`); the animated properties are `transform` only. `requestAnimationFrame` only paces the
release of the deferred blocks, one per frame after load and after a pointer toggle (13 frames on the home page, 6 on
`/features` below 1,024 px); it moves nothing.

## 6. Accessibility

- **axe-core 4.14.1** (WCAG 2.0, 2.1, 2.2 A and AA tags) on 7 routes × desktop and mobile × dark and light:
  **0 violations**.
- **`npm run check:site`: 431 checks passed, 0 failed** (273 before the phase). New checks: no animation,
  transition or sticky element under reduced motion on every route after scrolling the whole page, and no transition
  started by the theme toggle; in-page links of `/help` bring their target to the top of the view; animations on
  `transform` only and without loop; sticky narrative text on desktop only; FAQ search in the browser; every
  control at least 44 × 44 px (the WCAG 2.5.5 size; 2.5.8 asks for 24 px), links inside a sentence excepted (a link
  alone in its block is measured, which caught the home page's "Toutes les fonctionnalités" at 184 × 20 px, now
  44 px high); footer logo and source line kept in their column at 768, 900, 1,024 and 1,440 px; no unbreakable
  number range used as a flex or grid item; at 320, 520, 768, 1,000, 1,024 and 1,440 px, no hero tile touching another
  tile or a label at any of 241 frames of its entry, dossier pieces aligned row by row, each tier on the baseline of its
  value and no forbidden split; navigation on the page axis from 768 to 1,600 px; the narrative's progress tile
  animated only while the step text is stuck, at 1,440 × 900 and 1,024 × 720 px (section 8); deferred rendering
  (section 3) on `/features` from 320 to 1,440 px and on the home page at 390 and 1,440 px: blocks deferred by the
  stylesheet alone, none left skipped after load, the End key reaching the real bottom, CLS under 0.01 over a full
  scroll, the restored position on reload, nothing deferred in print, focus ring whole inside a skipped block; theme
  toggle with the pointer and from the keyboard on the home page at 390 and 1,440 px and on `/features` at 390 px.
- **Accessibility tree**: after load, every heading of the document is exposed (21 of 21 on the home page, 12 of 12
  on `/features` below 1,024 px; at the previous version of this pull request 3 of 21 on the home page at
  390 × 844 px, decision in [decisions.md](decisions.md#deferred-rendering-first-paint-only)). A theme toggle from
  the keyboard, or by an assistive technology that sends a click without a pointer (`detail` 0), never removes a
  heading. A pointer click defers the blocks again for the change: until they are released, about 0.2 s on the home
  page and 0.1 s on `/features` (5 passes, 1× and 4× CPU), the headings outside the window leave the tree (1 of 21
  and 4 of 12 exposed just after the click, all of them again afterwards; `check:site`).
- **Keyboard**: skip link first, same tab order as the visual order, visible focus on every stop (15 to 25 distinct
  stops per route on desktop, 12 to 22 on mobile, final build), nothing obscured by the sticky text (WCAG 2.4.11).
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

**Visual review before merge.** The owner asked to judge the real quality of the design and motion before merging.
An independent visual review of the home page (screenshots at 320, 390, 768, 1,024 and 1,440 px in both themes,
frame captures of every animation, DOM measurements) confirmed 9 defects, fixed in `372598f` and `a7d63ad`; the
second verification below found that three of those fixes needed another one (`8d8d231`, `d557102`). The table gives
the final state:

| Confirmed defect | Fix | Measured after |
|---|---|---|
| Percentile bars crushed to 7 px at 320 px (proof card) | Under 640 px the tier moves under the value | bar 91 px at 320 px, 127 px at 390 px |
| Two pairs of hero tiles crossing each other on their way in | Each tile enters from the side it ends on; a tile entering from above moves 6 px, not 12 (it covered its label) | no tile touches another tile or a label at any of 241 frames, at 35 widths |
| Colon, `%` and `?` starting a line; offer tag separated from its label | French typography at render; `OfferPair` | no breakable space before them on any public route (test); no punctuation starting a line from 320 to 1,600 px; an offer tag starts a line only under its own label, in the step 4 context card at 320 and 330 px |
| A season split at its hyphen ("2025-" / "26") | Number ranges kept on one line | 0 split at 320, 390, 1,024 and 1,440 px (19 before, punctuation and "par 90" splits included) |
| Hero fragment gutter shifted by 6.5 px between its two rows | One piece per row, then two of equal width from a 448 px container (first fix: widths 7 / 5, which split "4 / sur 5" at 1,440 px and the longest label at other widths) | one gutter, labels on one line, at 35 widths from 320 to 1,600 px |
| Neighbouring preview cards with title bars of different heights (content shifted by 24 px) | Title bar always on two lines | 0 px |
| Comparison legend left without its chart on mobile | Legend shapes and chart notes hidden with the chart under 640 px | — |
| Scale "0 · 50 · 100" packed on the left; status column shifted by annotation marks | Scale placed at its positions on the axis; absent marks keep their place and hold an invisible "0" (an empty slot had lowered the tiers by 4.5 px) | tiers aligned and on the baseline of their value |

Most of the 27 smaller or unverified observations were fixed as well (balanced headings and paragraphs without a
lone last word, header alignment of the comparison room, rhythm of the narrative section, band of the final call to
action, a visible track for the empty part of each bar, the signal chain entering cell by cell, the narrative's
progress tile growing once the step text sticks). Those left as they are, with the reason, and the typography decision (U+00A0 only,
because the narrow no-break space, the non-breaking hyphen and the typographic apostrophe are outside the font
subsets): [decisions.md](decisions.md#visual-review-before-merge).

**Second verification.** Before the screenshots and recordings were handed over, four reviewers (before / after pairs,
desktop screenshots, mobile screenshots with the recordings, this report's figures), each finding checked by a
sceptic, found four defects introduced by the fixes above, a false description of the narrative motion (the progress
tile ran before the text stuck, and the report said it was simultaneous) and thirteen smaller defects, among them two
overlapping comparison markers, the header navigation 28 px off the page axis, "de Élian" without elision and a 12 px
gutter in the similarity preview. All are fixed in `8d8d231` and `d557102`, listed in
[decisions.md](decisions.md#visual-review-before-merge). A sweep of the home page at 35 widths from 320 to 1,600 px in
both themes finds none of them; the same sweep on `4c3aae8` reports each one that existed there. Its essential checks
are in `check:site` (section 6).

**Third verification.** The screenshots and recordings of `d557102` went through the same four reviews and sceptics.
Confirmed and fixed in `efb2912`, `bc61db1` and `ed06b9b`, each with a test: comparison markers of close values
touching (now about 4 px apart), the strip's "0" read with the "C" header, the footer logo 11 px above its links and
uneven gaps between them, two hero pieces ending on a lone word, the step 4 offer tag alone under a long label, the
spacing of the "Besoin" card, the baselines of the "Du repérage au dossier" rows, a "·" alone at the end of a line
between two offer pairs, five headings ending a line on an article, annotation mark 1 alone on a line, the narrative
steps repeating their number in the style of the section numbers, and unequal value columns in the comparison room
from 320 to 335 px. One of these fixes (the gap between two offer pairs) put the step 3 note on two lines at
1,024 px, which made the step text taller and let its progress tile move 16 px after the text stopped sticking at
1,024 × 720; `check:site` caught it and `ed06b9b` fixed it. Also corrected: six before / after captions, three
points of the demo recording (a 0.3 s hold on a state a visitor never sees, a caption overstating the signal chain
stagger, a pause on a tile not fully grown) and thirteen figures or wordings of this report, the pull request and the
review page. Three observations were rejected with the reason ([decisions.md](decisions.md#visual-review-before-merge)).

**Final verification.** The screenshots, recordings and figures of `ed06b9b` went through the same four reviews and
sceptics. Confirmed and fixed in `ca19da7`, each with a test: the "Pièce du dossier" label of the fifth signal chain
cell on two lines from 1,024 to 1,072 px, "105 × 68 m" split across two lines in the pass network caption, and the
comparison room title ending a line on "les", "du" or "de". Also corrected: a demo caption that ran past the frame,
a chapter label of the review page that described the old cell animation, three before / after pairs shown about
10 % larger than captured, one caption, five figures or wordings of this report and the pull request, and the random
generator of the A/B script, whose intervals were recomputed (section 5). Four observations were rejected with the
reason ([decisions.md](decisions.md#visual-review-before-merge)).

**Deferred rendering review.** After the owner's validation of the shortened home page, deferred rendering was
extended to `/features` below 1,024 px against the 4× CPU regression (`d1a1d42`, section 5). A last adversarial review
of that commit, each finding reproduced on the production build in Chromium, confirmed one P1 that dated from the
first deferral of the home page (`80e6e16`): a skipped block is missing from the accessibility tree, so 18 of the 21
headings of the home page were out of reach of a screen reader at load on a phone. It also confirmed a wrong restored
position on reload or back navigation, an End key stopping short of the bottom, and the footer before the end of the
page in the text of a PDF print. Fixed in `354f238` (blocks skipped for the first paint only, released by `site.ts`;
nothing deferred in print or without script) with browser checks in `efd60e7`
([decision](decisions.md#deferred-rendering-first-paint-only)). The released blocks then made the theme toggle restyle
the whole page (section 5, "Interaction"); `79147d8` defers them again during a pointer toggle only, so the keyboard
and assistive technologies keep a complete tree. Measuring the final build also found an unused `.ring` utility that a
test variable had added to both stylesheets in `354f238`, removed in `fd55063` (section 5).

## 9. Pre-existing issues reported, not changed

| Issue | Where | Why not changed |
|---|---|---|
| The FAQ answer on sources keeps the broad "une fonction qui dépend d'une source … reste fermée" | `components/site/sections.tsx` | Text from phase 5D (`0b2baf6`), unchanged since; to align with the narrower home wording in a follow-up |
| Footer attribution "Données football : PitchAPI." | `utils/dataAttribution.ts` | Phase 5F decision, tested on every route |
| The player card radar counts a missing value as 0 | `components/PlayerCard.tsx` | Frozen page; the public pages no longer claim a missing value is never zero (FAQ answer, `/features` list and the method caption narrowed; a test covers every route) |
| Attribution comment cites `DR-PITCHAPI-TERMS` instead of `DR-PITCHAPI-STATS` | `utils/dataAttribution.ts:7` | Comment in a phase 5F file |
| The global reduced-motion rule only shortens transitions (0.01 ms) and leaves `transition-property: all`, so a theme change under reduced motion starts a transition on every changed property of every element (1,362 on the previous home page, 376 ms under 4× CPU; section 5) | `styles/index.css` | Shared with the application and the sign-in pages; the public pages override it in `styles/site.css` (section 5), the application keeps it |
| The brand's example name is carried by real players | `brand/guidelines/brand-book.html`, `brand/scripts/` (brandbook, charts, templates, viz), `brand/templates/presentation/` and `report/`, tests | Brand assets; the public pages no longer use it |
| The server-side access claim is true only with `TESSERA_ENTITLEMENTS=enforce` (the claim pre-dates the phase; the heading "Le serveur décide" is new wording of it) | public copy | Production configuration, not changed |

## 10. Tests and CI

| Command | Result |
|---|---|
| `npx tsc --noEmit -p .` | pass |
| `npm test` | 122 files, 1,798 tests passed, 63 skipped (the four database integration files without `DATABASE_URL`, and tests that need `public/data`) |
| `npm run test:data` | 343 tests, OK |
| `npm run check:site` (local production build) | 431 passed, 0 failed |
| Lighthouse CI (CI assertions) | all assertions passed (local run on `efd60e7`, section 5; in CI on the pull request) |
| `npm run brand:build -- --check` | 59 generated files, all up to date |
| `npm run check:secrets` (tracked files and full history) | no probable secret (715 tracked files) |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm run check:launch` | exit code 1, as expected: owner GO and legal identity missing |

Run on `3b95966`: `fd55063`, the last change to shipped code, merged with main, which had received the dependency
updates of Dependabot (GitHub Actions, production and development groups) after phase 5D-R was merged; `check:site`
on its production build, in Chromium 158. The commits after it change documentation and the report's screenshots
only. The measurements of section 5 were taken before that merge, on `efd60e7` and `79147d8`. After it, the public
pages load the same files (`site.js` 3,651 B, stylesheet 12,441 B, gzip), while the application's entry grows to
505,637 B and `/login` to 102,083 B from the updated production dependencies alone. CI on GitHub (`ci.yml`: types,
Vitest, build, unittest, public pages with axe and Lighthouse CI, supply chain) runs on the pull request, where its
result is recorded.

New or changed tests: `components/site/marketing.test.tsx` (labels identical to the application, every figure
flagged fictional, missing value per tile and per preview, one selection, complete narrative in order, no content
hidden behind motion, calls to action unchanged, pitch only in the network preview, animations confined to guarded
blocks and transform-only, no colour value, numbers never hidden, logo paths once per ink, no glyph outside the
font subsets, similarity arithmetic, complete network, governance wording, FAQ filter, example values read from
`synthetic.ts` and checked against the application's definitions, season and population of every chart, stroke
legend of the network, contrast of the network marks, motion selectors inside `data-motion`, no "jamais zéro" on any
route); `server/site/site.test.ts` (home section order, Brotli and gzip negotiation, `q=0`, same ETag, robots and
sitemap without Brotli); `components/site/siteStylesheet.test.ts` (every rule produced by the rendered markup exists
in the shipped public stylesheet, with a non-regression case; no universal `--tw-*` rule; shared base present;
`site.ts` imports the public stylesheet and not the application's); `server/site/typography.test.ts` (no-break spaces
before double punctuation, `%` and `·`, after `«`, in "sur 12", "4 sur 5", "par 90", "31 à 69", "2 140 minutes" and
"bande 80-100"; ranges kept together in text only, never in an attribute or SVG; no breakable space left before them
on any route, in every context). `marketing.test.tsx` also covers the second verification: elision of the example
name, tier legend entries kept whole, marker rows that cannot overlap with the selected marker drawn last, dossier
pieces without inline offsets, the 448 px container rule and the invisible "0" of an absent mark; and the third:
marker rows at least 2 units apart, the footer logo row, the offer notes as a wrapping row with a 12 px gap, the
step 4 note, the no-break space after the article of five headings, mark 1 kept with "2 140 minutes", step numbers
without the section index, and equal value columns in the comparison room below 336 px.
`check:site` also fails if an unbreakable range is a flex or grid item. For deferred rendering, `marketing.test.tsx`
checks that the stylesheet and `site.ts` use the same selectors, the release one per frame after load, the release at
once on a reload or a back / forward navigation, and the two paths of the theme toggle; `check:site` checks them in
the browser (section 6).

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
pages. With no analytics provider configured, no event is lost today. The owner approved this shorter home page
(no plan cards, no full FAQ) before merge. `npm run check:launch` still returns 1 as expected.

## 14. Limits

- Lab measurements on one machine; no field data.
- Under 4× CPU throttling, the final build paints 2.4 to 5.0 % later than before at the median on three of the eight
  route and device pairs (desktop `/features` and `/help`, mobile `/help`, the last with the highest upper bound,
  +7.7 %); every interval stays under the 10 % budget and includes zero, and one series differs from the next by
  several percent. On desktop, layout before the first paint of `/features` still takes about 6.5 ms more than before
  (more grid containers, and `text-wrap`). Lighthouse is faster on every route; its TBT is 4 ms on `/help` against 0
  before (threshold 200 ms). Section 5.
- Theme toggle: from the keyboard, or by an assistive technology that sends a click without a pointer, it restyles
  every released block, as on `efd60e7` (home page under 4× CPU about 100 ms on desktop and 80 ms on mobile, under
  the 200 ms INP budget); with the pointer, the headings outside the window leave the accessibility tree for about
  0.2 s on the home page while the blocks are released again (section 6). Deferred rendering also aligns the content
  of a block still skipped to whole pixels (0.5 px at most, before its release), and the page height settles just
  after load as the blocks are released below the window (no visible shift).
- Chromium only; no screen-reader session.
- Visual details left as they are after the review: straight apostrophes in the display headings (the typographic
  one is outside the font subsets), a footer link alone on its line at some widths, two-line names in the player
  database preview at 320 px (the module's real columns, nothing cut), space inside the shorter frame of section 05 now that both columns end level, a long
  parenthesis or list that wraps inside a sentence, and the longest criterion of the report preview on three lines at
  320 px now that "(bande 80-100)" stays whole; after the third verification, a "·" at the end of a line inside an
  enumeration (by rule), text columns aligned to the top of a taller figure (the step text sticks in normal motion),
  and the offer tag under "Recrutement :" in the step 4 context card at 320 and 330 px
  ([decisions.md](decisions.md#visual-review-before-merge)).
- The sticky narrative starts at 1,024 × 720 px; smaller or shorter windows get the stacked version by design. The
  shortest stuck phase is that of step 3 at 1,024 × 720 px, a few pixels longer than the 80 px tile animation: its
  offer note holds on one line there with 3 px to spare. Longer offer labels from the catalogue would put it on two lines and let the
  tile finish up to about 20 px after the text stops sticking; `check:site` fails in that case.

## 15. Screenshots

`screenshots/` holds the redesigned home page (desktop 1,440 × 900 and mobile 390 × 844, dark and light), the
narrative (taken mid-scroll: the current progress tile of step 3 is still small, its text has not stuck yet) and the
comparison room, and the first screen of `/features`, `/pricing` and `/help` (desktop, dark), at
device pixel ratio 1, taken on the final build (`efd60e7`; seven of the nine are byte for byte those of `ed06b9b`, the
narrative and the comparison room differ by anti-aliasing only); on `/features`, `/pricing` and `/help` only the
header navigation differs from the set of the phase 5D (now on the page axis). Every figure in them is fictional. Screenshots of the previous pages:
[`../phase-5d/screenshots/after-*`](../phase-5d/screenshots/).

For the owner's review before merge, the following were taken on the final build (`efd60e7`; `79147d8` changes only
what a pointer click on the theme toggle does, and gives the same pixels after it) and shared outside the repository
(about 27.2 MB): full-page screenshots of the home page (desktop 1,440 px and mobile 390 px, both themes, device pixel
ratio 2, reduced motion, deferred sections forced to render); recordings (a full scroll in each of those four
versions, 15.9 s on desktop and 26.6 s on mobile, and a captioned demonstration of 40 s of the transitions ending with the
same page under reduced motion, all captured frame by frame at 60 frames per second); and twelve framings of the
fixes of the visual reviews (section 8) as before / after pairs, `4c3aae8` against `efd60e7`, same framing, device
pixel ratio 2.
