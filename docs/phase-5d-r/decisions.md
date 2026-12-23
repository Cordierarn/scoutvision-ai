# Phase 5D-R — dependency, prototype and design decisions

Phase 5D-R ("Public Marketing Experience Refactor", direction "Evidence Assembly Room") redesigns the public pages,
the home page first. This note records what was tried, what was measured and what was kept. Final report:
[final-report.md](final-report.md).

## Outcome

**No dependency added, removed or upgraded.** `package.json` and `package-lock.json` are unchanged. All motion is
CSS (`position: sticky`, CSS keyframes, CSS scroll-driven animations as a progressive enhancement); the public
bundle gains no animation runtime.

## Prototypes (throw-away, outside the repository)

Three variants of the same five-step narrative were built as static pages and measured in Chromium (Playwright),
desktop 1,440 × 900, desktop with 4× CPU throttling, mobile 390 × 844 with 4× CPU throttling, and desktop under
`prefers-reduced-motion: reduce`. Each variant was also run with scroll-driven animations disabled, to emulate a
browser without support.

| Variant | Script added (gzip) | Long tasks, desktop 4× CPU | Long tasks, mobile 4× CPU | Reduced motion | Reading order |
|---|---|---|---|---|---|
| A. CSS only: sticky step, named `view-timeline`, keyframes | 0 KB | 0 | 0 | static, 0 animations | DOM order = visual order |
| A + Motion 14.14.0, `scroll()` + `animate()` only | 6.9 KB | 1 (4 ms) | 1 (9 ms) | static, 0 animations | DOM order = visual order |
| A + Motion 14.14.0, full entry | 29.2 KB | 1 (10 ms) | 1 (31 ms) | static, 0 animations | DOM order = visual order |
| B. GSAP 3.15.1 + ScrollTrigger: pinned stage, layered figures | 45.5 KB | 1 (72 ms) | 0 | static, 0 animations | five stacked figures visible to assistive technology at once while pinned |

Frame times (95th percentile) were 16.7–16.8 ms in every case; only the Motion variants had frames above 33 ms
(0.9 to 1.7 % of frames), the CSS-only and GSAP variants none. Frame rate does not separate the variants on this
hardware, so the decision rests on weight, main-thread work, robustness without script and reading order.

**Kept: A.** Zero script, nothing to load or hydrate, and the rendered markup is already the final state: without
support for scroll-driven animations, or without CSS, the page reads the same. The shipped implementation is stricter
than the prototype: the prototype faded figures in (`opacity`), the final version only translates and scales, so no
number is ever transparent.

**Rejected: Motion** (MIT). Even the minimal `scroll()` + `animate()` entry adds 6.9 KB gzip and main-thread work
for an effect CSS already gives; it would need a client-side reduced-motion branch that CSS gets for free.

**Rejected: GSAP** (licence declared in its package metadata: "Standard 'no charge' license", a vendor licence,
not an OSI licence). 45.5 KB gzip, the longest
task under throttling (72 ms), and the pinned layered stage exposes all step figures at once while visually showing
one, which breaks the reading order. The brief allowed GSAP for prototypes only.

**Not considered** (excluded by the brief): Lenis or any global smooth scrolling, React Three Fiber, Three.js, WebGL,
Rive, Lottie.

## Arbitrations between the brief and the brand rules

The brand rules (`brand/DESIGN.md`, `brand/guidelines/`) are MUST rules; where the brief's wording allowed a reading
that conflicts with them, the brand rule won:

| Brief wording | Brand rule | Decision |
|---|---|---|
| "Copper = selection / relation / validation" | Copper never codes a performance | Copper marks the selected piece, the current step and the primary action; never a "good" value. |
| "Football pitch only as data support" | No decorative pitch or ball | One pitch on the whole site: the pass-network preview, with the direction of attack written and a table of the links. |
| Logo in the assembly motif | The logo is never animated | The Assembled T stays static; only dossier pieces move. |
| Fragments "assembling" | No fade on figures | Pieces translate and scale into place; their text and numbers stay fully opaque. |

## Document weight and compression

The redesigned home page is longer than the previous one: about 85 KB of HTML (18.4 KB with gzip level 9) against
62 KB (13.1 KB). Lighthouse simulates a mobile network where the first round trip carries about 14 KB; past that,
the document needs a second round trip and first paint moves by one round trip (home page LCP 903 → 1,058 ms, +17 %,
above the 10 % budget). Brotli brings it back under one round trip, without removing content; reusing the logo
lightens the gzip document as well:

- **Brotli for public pages** (`server/site/service.ts`): the HTML of each page is compressed once with Brotli
  (quality 11, `node:zlib`, off the main thread, kept in the existing per-route cache) next to gzip, and served when
  the browser accepts `br`. Robots and sitemap never get Brotli (gzip above 1 KB; both are shorter and go
  uncompressed). Same body, same ETag, `Vary: Accept-Encoding` unchanged. Brotli's window spans the whole page, so
  it alone is enough: the home page with the footer logo drawn in full weighed 12,952 B (measured on the previous
  version, 13,031 B with `<use>`). No dependency, no configuration.
- **The footer logo reuses the header logo** (`<use>` pointing at the header `<svg>`, `SiteLogo copy`). The
  wordmark path weighs about 2.8 KB compressed per copy and the footer is too far from the header for gzip's 32 KB
  window to share them: the gzip document drops from 18.4 to 15.6 KB (measured on an earlier version), which helps clients without Brotli but
  still leaves them above the first round trip. Same geometry, same inks, same accessible name. `TesseraLogo` gains an
  optional `id`.

Home page as served, with the same `Host` header: 74,369 B of HTML, 13,042 B with Brotli and 15,755 B with gzip
level 9 on `4c3aae8`; 77,585 B, 13,222 B and 16,007 B on the final build (`ed06b9b`), after the three visual reviews.

Rejected: trimming copy or sections to fit the window (the page order and content are the brief), inlining the
styles in the document (they would push it past the first round trip again), an external logo image (two extra
requests, one per ink, for a mark that must render with the first paint).

## Base stylesheet of the public pages

**Problem.** Under 4× CPU throttling the previous version of this pull request painted `/features` 7.7 % later than
before on desktop and 12.5 % on mobile (60 passes each), and doubled its blocking time at load (20 → 37 ms). Traces of
the first paint showed style recalculation and layout both growing. The public pages loaded the application's
stylesheet: its Tailwind base sets 51 `--tw-*` custom properties on every element and pseudo-element
(`*, ::before, ::after`), so every element the redesign added cost style work whether it used them or not.

**Decision: the public pages compile their own base stylesheet.** `styles/site-base.css` imports the same
`styles/index.css` (tokens, fonts, base rules, focus, selection, `sv-*` primitives) and compiles it with
`tailwind.site.config.js`: the application's configuration, with `content` limited to the files that produce public
markup (`SITE_CONTENT`: `site.html`, `site.ts`, `components/site/`, `components/brand/`, `server/site/`) and
`experimental.optimizeUniversalDefaults`, which sets the `--tw-*` defaults only on the elements whose utilities read
them (in the current markup `.transform`, `.filter` and `.tabular-nums`). `site.ts` imports it instead of
`styles/index.css`; the application keeps `tailwind.config.js`; its stylesheet was unchanged by this fix (same file
hash at `4c3aae8`) and has since gained one unused rule, `.text-wrap { text-wrap: wrap }` (12 B gzip).

| Measure (production builds) | Previous version | Final |
|---|---|---|
| Stylesheets on a public page (gzip level 9) | 2 files, 22,265 B | 1 file, 11,721 B (`4c3aae8`); 12,342 B (`ed06b9b`) |
| Style recalculation before first paint, `/features` 4× CPU (21 passes per run; desktop / mobile) | 41.6 / 38.6 ms, 32.3 / 44.8 ms, 39.0 / 34.4 ms, 28.0 / 28.5 ms (four runs) | 33.6 / 28.7 ms (`4c3aae8`), 32.4 / 32.9 ms (`a7d63ad`), 30.3 / 32.8 ms (`d557102`), 25.2 / 26.0 ms (`ed06b9b`), each in the same run as the previous version |
| `/features` LCP 4× CPU vs before the phase (60 passes; desktop / mobile) | +7.7 / +12.5 %, +9.2 / +8.2 %, +13.5 / +11.7 %, +5.6 / +8.0 % (four series) | −1.9 / +5.2 % (`4c3aae8`), +4.1 / 0.0 % (`a7d63ad`), +1.0 / +2.1 % (`d557102`), +1.1 / +3.4 % (`ed06b9b`) |
| Lighthouse LCP, all four routes (median of 5; previous version from the earlier run) | 903 to 906 ms | 753 to 755 ms (`4c3aae8`); 751 to 754 ms (`a7d63ad`); 752 to 753 ms (`ed06b9b`) |
| Full-page screenshots identical to the previous version | — | 135 of 135 |

The LCP series show the effect on every run. The traces support the style part of the explanation on mobile in all
four runs, on desktop in three of them: between runs of 21 passes the same build moves by up to 16 ms (previous
version on mobile: 38.6, 44.8, 34.4 and 28.5 ms), so they give a direction, not a size. `a7d63ad`, `d557102` and
`ed06b9b` add the fixes of the three visual reviews on top of `4c3aae8` (final report, sections 5 and 8).

**Guard.** `components/site/siteStylesheet.test.ts` renders every public route in the contexts that change the
markup, compiles the same stylesheet with the same configuration but with that rendered markup as its only content,
and requires every rule this produces (at-rule context, selector and declarations) to exist in the stylesheet compiled
on `SITE_CONTENT`: a class written by a file missing from `SITE_CONTENT` fails it, whichever file writes it (a
non-regression case adds an application primitive and an arbitrary-value utility and expects both reported). It also
fails if the universal `--tw-*` rule returns, if the shared base (tokens, `@font-face`, IBM Plex Sans,
`:focus-visible`, `::selection`) goes missing, or if `site.ts` imports `styles/index.css` again or stops importing
`styles/site-base.css`. Rule for later work: a new file that writes public markup is added to `SITE_CONTENT`.

**Cost accepted: the sign-in pages no longer find their stylesheet in cache.** Before, a visitor going from a public
page to `/login` already had the application's stylesheet; now `/login` downloads it. Over the path home → `/login`
(production builds, as served with gzip) the CSS transferred grows from 22,479 B to 29,986 B (18,599 B before the
phase), and `/login` makes one more
render-blocking download. The sign-in pages are unchanged otherwise. Because the application's stylesheet is no longer
shared with `site.ts`, the hashed file names of the application's JavaScript files changed in the build; their content
is equivalent (no source change in the application). Accepted: the public pages are the first visit, the sign-in page
comes once per session.

**Tried and not kept** (each measured on the production build under 4× CPU, against the same baseline):

- Preloading IBM Plex Sans Medium and SemiBold: removes the relayout when they replace the fallback (7 to 8 ms of
  layout on `/features`) but no LCP gain, and one more request competing with the stylesheet.
- Three simplifications of the `/features` step grid (start alignment, two tracks, inline offer tags):
  pixel-identical, no measurable gain.
- Deferred rendering (`content-visibility: auto`) of the later steps and of the method section of `/features`, on
  small screens only or at every width, first tried on `4c3aae8`: within the noise over 40 passes (at desktop width
  the small-screen variant adds only a rule that does not apply at that width, yet measured 4 ms apart from the build
  of the time). Measured again on `ed06b9b`, 60 passes against two copies of that build in rotation, the small-screen
  variant gained 6.8 % on mobile and was kept below 1,024 px (`d1a1d42`), then limited to the first paint
  ([below](#deferred-rendering-first-paint-only)); the every-width variant still gained nothing on desktop, where the
  page almost fits in the browser's proximity margin.
- `optimizeUniversalDefaults` for the application as well: out of scope (the application's pages are frozen, and its
  stylesheet would change for every page).

## Visual review before merge

Before merge the owner asked to judge the real quality of the design and motion, not only the scores. An independent
visual review of the home page (screenshots at 320, 390, 768, 1,024 and 1,440 px in both themes, frame captures of
every animation, DOM measurements) confirmed 9 defects and listed 27 smaller or unverified ones. Every confirmed
defect was fixed, and most of the others; each fix was measured again in the browser on the production build.

**French typography at render.** Colons, question marks, percent signs, closing guillemets and the middle dot could
start a line, a season ("2025-26") or a range ("80-100") could break at its hyphen, and "par 90" or "sur 12" could
split. Rather than writing no-break spaces into every string by hand (and into every new one), the server passes
the rendered markup through `frenchTypography` (`server/site/typography.ts`): a no-break space before `: ; ! ? » %
·`, after `«`, between "sur" or "par" and a number and around "à" between two numbers, and number ranges wrapped in a
`white-space: nowrap` span outside SVG and attributes. After the second verification below, the same pass also binds a
number to "sur" and the number that follows ("4 sur 5"), to "minutes" or "matchs" after it, and "bande" to its range;
a short parenthesis that must not split ("(au-dessus)", "(percentile minimum)"), a metric with its percentile and each
entry of the tier legend are written in the same span by the component. No word changes.

- Only U+00A0 is used. The narrow no-break space (U+202F) that French typography prefers and the non-breaking hyphen
  (U+2011) are outside the Latin-1 subsets of the fonts; either would load one more font file (a test rejects any
  glyph outside the subsets). For the same reason the straight apostrophes stay: the typographic apostrophe (U+2019)
  is outside the subsets too.
- A range span must never be a flex or grid item: it would take the gap of the box (`Élian Torvel ·  2025-26`).
  `check:site` fails if one is.
- Headings use `text-wrap: balance` and paragraphs `text-wrap: pretty` where the browser supports them; elsewhere the
  usual line breaking applies. Measured under 4× CPU on `a7d63ad` against the same build without both rules: about 8 ms more layout
  before the first paint of desktop `/features` (48.1 against 40.4 ms, 21 passes), no LCP difference over 40 passes
  on `/` and `/features` (final report, section 5). Kept.

**Layout.**

- **Profile bars at 320 px.** The tier column (7.5 rem) left 7 px to the percentile bar. Under 640 px the tier now
  sits under the value (same text, same order for a screen reader) and the bar gets 91 px at 320 px.
- **Empty part of the bar.** The track gets a 1 px inset line in the control border token, so the empty part of the
  0-100 scale reads in both themes and the quartile ticks no longer look like stray marks.
- **Alignment.** Annotation marks that are absent keep their place (`visibility: hidden`) and hold an invisible "0",
  so tiers line up and sit on the baseline of their value (an empty slot had lowered them by 4.5 px); the hero
  fragments go one per row, then two of equal width from a 448 px container, where the longest label ("Fiabilité de
  l'échantillon", 187 px) holds on one line, never three per row; module previews and narrative cards keep a title
  bar on two lines whatever the length of their path; the comparison room's headers sit on their columns and its
  0 · 50 · 100 scale sits on the chart's ticks.
- **Header.** `space-between` centred the navigation between the logo (132 px) and the right-hand group (189 px), 28 px
  left of the page axis. From 768 px, where the navigation shows, the row is a grid `minmax(0, 1fr) auto
  minmax(0, 1fr)`: the navigation sits on the axis (0 px from 768 to 1,600 px, `check:site`).
- **Comparison markers.** The three candidates sit on rows 4.5, 14 and 23.5 of a 28-unit strip, at least 2.2 units
  apart (about 4 px at 1,440 px), so two markers of close values stay apart: the circle had covered a corner of the
  selected square on "Passes par 90" (P82 / P84), then, on rows 4.5 / 12 / 19.5 of a 24-unit strip, touched it
  (0.2 unit). The selected candidate is drawn last. The strip starts 32 px after the last value column, so its "0"
  no longer reads with the "C" header (21 px apart, against 49 px between two columns).
- **Offer tags.** A label and its offer tag wrap together (`OfferPair`), so "Pro" or "Pas encore ouvert aux offres"
  never starts a line after other text. Where the pair is wider than its box, the tag goes under its own label: that
  happens only in the context card of step 4 at 320 and 330 px (270 px of pair for 254 px). The step 4 note is now
  "Recrutement :" like the other notes; its longer label ("Recrutement, pour projeter un candidat dans votre équipe :")
  put the tag under it at 83 of 129 widths, and the projection is now said in the step text. Two pairs in one note are
  separated by the note's gap, without a written "·".
- **Comparison room under 640 px.** The strip chart was already hidden there (the table keeps every value); its
  legend shapes and the chart notes are now hidden with it, so no legend describes a chart that is not shown.
- **Rhythm.** The narrative section had 152 px under its last step against 96 px elsewhere; its first step no longer
  adds its top padding, and the last step keeps its bottom padding, where the entering figure can move by up to
  32 px without being clipped by the step's containment. The final call to action gets the surface band, so the bands
  alternate to the end.

**Motion.**

- **Hero assembly.** Two pairs of neighbouring tiles crossed each other on their way in. Each tile now enters from
  the side it ends on (in each row the first from the left, the last from the right, the others from above). A tile
  entering from above moves half the distance (6 px): at 12 px it covered its label, 6 px above it, at the start of
  the movement. Each dossier piece enters from its side, and since they go two per row at most, none crosses a
  neighbour. Measured at every one of 241 frames of the paused animation, at 35 widths from 320 to 1,600 px: no tile
  touches another tile or a label (`check:site` at six widths).
- **Signal chain.** All cells entered together and the effect was invisible on a large screen. Each cell now has its
  own view timeline and its content rises 12 px, one cell after the other (`--ci`), as the chain scrolls into view;
  the cell's border stays in place.
- **Narrative.** The figure enters over 5 to 35 % of the step's passage (`cover`), as the step rises. The current
  tile of the dossier progress lights over the 80 px of scrolling that follow the moment the step text sticks
  (`--site-narr-stick`: `100vh + 56px - var(--site-narrative-top)` from the step's entry, without the 56 px top
  padding for the first step); the figure, taller than the text, then scrolls beside it. A first fix put the tile over
  40 to 55 % of the passage and described it as simultaneous with the sticking; measured, it ran before the text
  stuck, and so did the figure. Measured every 4 px of scrolling at 1,024 × 720, 1,280 × 800, 1,440 × 900 and
  1,920 × 1,080 px: the tile moves during 80 px for each step and never while the text is not stuck (within one 4 px
  sample at the exact sticking point); `check:site` measures it at 1,440 × 900 and 1,024 × 720 px. The shortest stuck
  phase is that of step 3: 96 px at 1,440 × 900, 88 px at 1,024 × 720.
- Unchanged: transform only, no opacity on content, no loop, nothing under reduced motion.

**Second verification.** Before handing the screenshots and recordings over, a second verification (four reviewers
on the before / after pairs, the desktop screenshots, the mobile screenshots with the recordings, and the report's
figures, each finding checked by a sceptic) found that four of the fixes above had introduced a defect of their own
(tiers 4.5 px below their value; "4 / sur 5" split at 1,440 px and "Fiabilité de l'échantillon" on two lines with the
7 / 5 widths; dossier pieces crossing at 740 to 1,023 px), that the narrative claim above was false, and smaller
defects: a label covered by an entering tile, two comparison markers overlapping, the header 28 px off the page axis,
"de Élian" without elision, tier legend entries split from their label on mobile, splits inside short parentheses,
the preview captions 4 px off the preview content under 640 px, a 12 px gutter between the two columns of the
similarity preview, the "Lecture" caption of the comparison room 196 characters wide (now 68ch), asymmetric spacing
around the dot after a role name, the step 4 note ending a short line on "du" and its offer tag touching the line
above, a metric split from its percentile in step 4, and the last annotation title 3 px left of the numbered ones. All fixed in `8d8d231` and `d557102`. A sweep of the home page at 35 widths from
320 to 1,600 px in both themes (assembly overlaps, row alignment, tier baseline, forbidden splits, single-line spans,
horizontal overflow, marker overlaps, header axis, narrative timing at four window sizes) finds none of them; the
same sweep on `4c3aae8` reports each one that existed there. Its essential checks are in `check:site`.

**Third verification.** The screenshots and recordings of `d557102` went through the same four reviews, each finding
checked by a sceptic. Confirmed and fixed in `efb2912` and `bc61db1`:

- the two touching markers above, and the strip's "0" read with the "C" header;
- the footer logo 11 px above the first row of links, with gaps of 24 px around "Offres" against 20 px elsewhere: the
  logo now sits on the 44 px height of a link target, every link has 4 px of inline padding and the row a 12 px gap,
  so every visible gap is 20 px;
- "2025-26" and "conclusion" alone on the last line of two hero pieces (`text-wrap: pretty` on the piece text);
- the step 4 offer tag under its long label;
- the role description of the "Besoin" card as close to the first criteria group as to the role name (15 against
  18 px); the first group now gets the 23 px of the others;
- the number, title and first label of each "Du repérage au dossier" row on baselines 3 px apart (now one baseline);
- a "·" alone at the end of a line between two offer pairs (320 to 400 px);
- five balanced headings ending a line on an article ("une / preuve", "un / dossier", "le / champ", "une / population",
  "le / prochain", up to 790 px): the article is now tied to its noun;
- annotation mark 1 alone on a line under "2 140 minutes" (320 to 390 px);
- the narrative steps repeating their number in the two-digit style of the section numbers ("02", then
  "01 | Étape 1 sur 5"): the step now reads "Étape 1 sur 5" only;
- the value columns of the comparison room unequal from 320 to 335 px (49 / 49 / 55 px, now 48 px each).

In the review material: six before / after captions with a wrong or missing detail; a demo that held the start state
of the opening for 0.3 s before it moved (a visitor never sees it: the animation starts before the first paint); a
caption that described the signal chain cells as entering "one by one" (their content rises as a wave, about 3 px
apart); a pause on the step 5 tile at 86 % of its size; and several figures of the report (section 5). A sweep of the
home page from 320 to 1,600 px every 10 px (separator, headings ending on an article, mark 1, step numbers, value
columns, offer pairs) finds each of these defects on `d557102` and none on the corrected build, except the context
card pair at 320 and 330 px in the table below; the desktop fixes were measured at 1,024, 1,280 and 1,440 px.
Rejected by the sceptics, with the reason, in the table below: a "·" ending a line inside an enumeration, a short
second line in step 4, text columns aligned to the top of a taller figure.

**Final verification.** The screenshots, recordings and figures of `ed06b9b` went through the same four reviews.
Confirmed and fixed in `ca19da7`, each with a test: the "Pièce du dossier" label of the fifth signal chain cell on two
lines from 1,024 to 1,072 px (cells now have 16 px of inline padding and 8 px either side of the index rule from
1,024 px; `check:site` checks every label on one line at 1,024 and 1,440 px); "105 × 68 m" split across two lines in
the pass network caption at several widths (now non-breaking, and the pattern joined the forbidden breaks of
`check:site`); the comparison room title ending a line on "les", "du" or "de" (each now tied to the next word). In
the review material: a demo caption that ran past the right edge of the frame, a chapter label that still described
the cells moving (only their content moves), three before / after pairs shown about 10 % larger than captured, one
caption that read as if every label wrapped, and five figures or wordings of the report. The random generator of the
A/B script (a floating-point linear congruential generator with a period of 10,466 draws) was replaced by mulberry32
and the published intervals recomputed (section 5 of the report). Rejected, with the reason in the table below: a
short word ending a line in preview labels and in a tile label. Also rejected: a caption counting the rows of the
preview bar rather than its lines of text (its sense is right), and "s'allume" for the progress tile that grows from
a dot (the wording of the code and of this document).

**Not changed, with the reason.**

| Observation | Reason |
|---|---|
| Straight apostrophes in the display headings | U+2019 is outside the font subsets (one more font file) |
| A footer link alone on its line at some widths | Footer shared by every public page; the wrapping is correct and the targets stay 44 px high |
| A "·" at the end of a line in an enumeration ("… au-dessus ·", "… (nommé à partir de dix matchs) ·") | Typography rule: the separator stays at the end of a line, like a comma, never at the start |
| Step 4: a second line shorter than its neighbours | Ordinary ragged edge of left-aligned text, caused by the no-break space of "par 90 minutes" (kept: it fixed a real split) |
| Hero and steps 1 and 2: text column aligned to the top of a taller figure | In normal motion the step text sticks while its figure scrolls past; centring it would undo that. The hero keeps a top-aligned composition |
| Context card of step 4 at 320 and 330 px: offer tag under "Recrutement :" | The pair (270 px) is wider than its box (254 px); the tag stays with its own label |
| Player database preview at 320 px: names and positions on two lines | The preview keeps the module's real columns; at that width they leave two lines to a name and its position, nothing is cut or hidden |
| Page height settles just after load on the home page and on `/features` below 1,024 px | `site.ts` releases the deferred blocks one per frame after load (13 on the home page, 6 on `/features`), and each replaces its reserved size by its real height below the window; no visible shift (`check:site`: CLS under 0.01 over a full scroll) |
| Section 05: the two preview columns now end at the same height, leaving space inside the shorter frame | Preferred to frames of different heights side by side |
| A long parenthesis or a list inside a sentence can wrap ("(ajustées à la possession)", "Taille, / pied fort et date de naissance") | Ordinary line breaking of running text; only short groups whose parts make no sense apart are kept together |
| A preview label or breadcrumb ending a line on a short word at narrow widths ("contraintes / d'exemple", "réseau de / passes" from 320 to 340 px) | Labels, not headings: the rule that ties an article to its noun applies to headings; nothing is cut or overlaps |
| Tile label "Part des passes de / l'équipe, %" | Label from `metricLabel`, shared with the application; ordinary wrapping in a fixed-width tile |

## Deferred rendering, first paint only

**Problem.** The home sections after the hero and the narrative steps (`80e6e16`), then the later stages and the
method section of `/features` below 1,024 px (`d1a1d42`), used `content-visibility: auto` for its cost at load and on
a theme change. A last adversarial review of `d1a1d42` found what keeping them skipped costs in Chromium 158; each
point was reproduced on the production build:

- **Accessibility (P1, on the home page since `80e6e16`).** A skipped block is dropped from the accessibility tree
  (`ignored`, reason `notRendered`): its headings and links are missing for screen readers until the visitor scrolls
  near it. At load at 390 × 844 px, 3 of the 21 headings of the home page were exposed.
- **Restored position.** On a reload or a back navigation without cache, the browser restores the scroll position
  against the reserved sizes (900 and 640 px) rather than the real heights, so the page reopened elsewhere.
- **End key.** It stopped short of the bottom where the reserved sizes underestimated the blocks: the page grew as
  they rendered.
- **Print.** A contained section forms a stacking context; in the text of the PDF, the footer came before the end
  of the page.
- Paint containment also aligns the content of a skipped block to whole pixels when `5vw` is fractional (0.5 px at
  most, no layout change): kept, with a comment.

**Decision: skip only before the first paint.**

- The rules sit inside `@media screen`: print lays out every block.
- `site.ts` releases the blocks (`content-visibility: visible` inline) one per animation frame, starting two frames
  after `load`, so no long task follows the load; it releases all of them at once when the navigation is a reload or
  a back / forward navigation, before the browser applies the restored position (the module runs first, checked in
  Chromium).
- Without script (`data-theme` absent: `theme/boot.js` always sets it), the stylesheet defers nothing.
- The stylesheet and `site.ts` use the same four selectors (unit test). `check:site` checks, on `/features` from 320
  to 1,440 px and on the home page at 390 and 1,440 px: no block still skipped after load and the same headings in
  the accessibility tree as in the document, the End key reaching the real bottom, CLS under 0.01 over a full scroll,
  the restored position on reload in portrait and landscape, the stylesheet alone (script blocked: number of deferred
  blocks, focus ring whole and visible inside a skipped block), nothing deferred in print.

**Breakpoint of `/features`.** Kept at 1,024 px: in the same rotation (40 passes, 4× CPU, LCP against the build
before `d1a1d42`), −5.6 % at 768 × 1,024 and −6.7 % at 1,023 × 768 (90 % intervals −8.9 to −2.2 and −10.9 to −4.4),
while a 768 px breakpoint gains nothing at these sizes (0.0 %).

**Release after load.** It costs nothing measurable at the first paint (60-pass series in the final report,
section 5), and no long task follows the load (one of 52 ms in 44 loads under 4× CPU).

**Theme toggle (`79147d8`).** Once released, every block was restyled by a theme toggle: under 4× CPU (11 passes,
three builds in rotation) the toggle on the home page took 104 ms on desktop (120 at worst) and 80 ms on mobile (112),
followed by a long task of up to 92 ms, against 56 ms on both before the phase. A pointer click (`detail` above 0) now
removes the inline release before the theme changes, so the blocks outside the window are skipped again during the
restyle, and `site.ts` releases them one per frame afterwards: 64 ms on desktop (80) and 48 ms on mobile (64), no long
task after the click. From the keyboard, or from an assistive technology that sends a click without a pointer
(`detail` 0), the toggle defers nothing: it keeps the cost of `efd60e7`, under the 200 ms INP budget, and no heading
leaves the accessibility tree. **Cost accepted:** after a pointer click, the headings outside the window leave the
accessibility tree until their release, about 0.2 s on the home page and 0.1 s on `/features` (1 of 21 and 4 of 12
exposed just after the click, 5 passes at 1× and 4× CPU). `check:site` checks both paths: tree complete right after a
keyboard toggle, and after either toggle the new theme, no block left skipped, every heading exposed and no shift.

**Rejected.**

| Alternative | Why not |
|---|---|
| Keep the blocks skipped (`d1a1d42`) | Accessibility gap, restored position, End key and print (above) |
| Larger reserved sizes | Only moves the error of the restored position and of the End key; leaves the accessibility gap |
| Release every block at once after load | One task of 96 to 114 ms under 4× CPU on the home page |
| Restyle every released block on a theme toggle (`efd60e7`) | 104 ms on desktop and 80 ms on mobile under 4× CPU on the home page, then a long task of up to 92 ms |
| Defer the blocks again on every toggle, keyboard included | Headings would leave the accessibility tree for about 0.2 s for those who navigate without a pointer, the visitors who rely on it |
| No deferred rendering | Gives back the cost at first paint: the first version of the home page measured LCP 264 → 324 ms on desktop before deferral (final report, section 5); `/features` loses its gain on small screens |

## Measurements kept for the decision

Prototype logs and screenshots stay outside the repository (they contain nothing private, but are throw-away).
The numbers above are copied from those runs; the shipped pages were measured again (see
[final-report.md](final-report.md#5-performance)).
