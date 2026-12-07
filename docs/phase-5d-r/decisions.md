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
  it alone is enough: the final home page with the footer logo drawn in full would weigh 12,952 B. No dependency, no
  configuration.
- **The footer logo reuses the header logo** (`<use>` pointing at the header `<svg>`, `SiteLogo copy`). The
  wordmark path weighs about 2.8 KB compressed per copy and the footer is too far from the header for gzip's 32 KB
  window to share them: the final gzip document drops from 18.5 to 15.8 KB, which helps clients without Brotli but
  still leaves them above the first round trip. Same geometry, same inks, same accessible name. `TesseraLogo` gains an
  optional `id`.

Home page, final version: 74,443 B of HTML, 13,031 B with Brotli (15,765 B with gzip).

Rejected: trimming copy or sections to fit the window (the page order and content are the brief), inlining or
splitting styles (the stylesheet is shared with the application), an external logo image (two extra requests, one
per ink, for a mark that must render with the first paint).

## Measurements kept for the decision

Prototype logs and screenshots stay outside the repository (they contain nothing private, but are throw-away).
The numbers above are copied from those runs; the shipped pages were measured again (see
[final-report.md](final-report.md#performance)).
