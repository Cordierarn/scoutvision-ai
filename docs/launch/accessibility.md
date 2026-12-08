# Accessibility readiness — WCAG 2.2 AA (phase 5E)

## Automated checks (run on every PR)

| Check | Scope | Result on 2026-12-04 |
|---|---|---|
| axe-core, WCAG 2.0/2.1/2.2 A and AA rules (`npm run check:site`) | public pages `/`, `/features`, `/pricing`, `/help`, `/legal`, `/privacy`, `/terms` (desktop and mobile viewports); dark and light themes — the sign-in and account pages are not in this run | 0 violations |
| Keyboard (`check:site`) | skip link first, visible focus, menu open and close with Escape, no trap | pass |
| Reflow (`check:site`) | 320, 640, 768, 1,024 and 1,600 px (320 and 640 px are the 400 % and 200 % zoom widths of a 1,280 px window) | no horizontal scroll, no clipped control |
| Reduced motion (`check:site`, phase 5D-R, 2026-12-07) | every public route under `prefers-reduced-motion: reduce`, after scrolling the whole page | no animation, no perceptible transition, no sticky element, no transition started by the theme toggle |
| Motion budget (`check:site`, phase 5D-R) | home page, desktop and mobile | animations on `transform` only, no infinite loop; sticky narrative text on desktop only |
| Target size (`check:site`, phase 5D-R) | `/`, `/features`, `/pricing`, `/help`, desktop and mobile | every control at least 44 × 44 px (the WCAG 2.5.5 size; 2.5.8 asks for 24 px), links inside a sentence excepted; a link alone in its block is measured |
| Lighthouse CI (`lighthouserc.json`) | four public URLs, three runs each | accessibility ≥ 0.95 asserted, all passed |
| Unit tests | `components/ui` primitives, tables, dialogs (Vitest, Testing Library roles) | pass |

Automated tools find roughly a third of WCAG issues. They do not replace the manual pass below.

## Screen reader pass — not done

No screen reader (NVDA, JAWS, VoiceOver, TalkBack) is available in the build environment, and the authenticated
pages need a test account that does not exist (gate TECH-AUTH-SMOKE-PROD). **No screen reader result is claimed.**
Gate TECH-A11Y-MANUAL stays `MANUAL_GATE` until the owner (or an auditor) runs the checklist and records the
results here.

Recommended pairs: NVDA + Firefox or Chrome on Windows; VoiceOver + Safari on macOS and iOS.

## Manual checklist

Run on each page group; record pass, fail (with WCAG criterion and severity) or n/a.

| # | Check | WCAG 2.2 | Landing and public pages | Sign-in, sign-up, recovery | Dashboard | Player and team analysis | Watchlist | Recruitment (owner only) | Account |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Page title announced and unique | 2.4.2 | | | | | | | |
| 2 | Landmarks (banner, navigation, main, contentinfo) and one `h1`; heading levels in order | 1.3.1, 2.4.6 | | | | | | | |
| 3 | Skip link reaches the main content | 2.4.1 | | | | | | | |
| 4 | Every control reachable and operable with the keyboard; order follows the visual order | 2.1.1, 2.4.3 | | | | | | | |
| 5 | Focus visible and never hidden behind a sticky header or drawer | 2.4.7, 2.4.11 | | | | | | | |
| 6 | Buttons and links have a name that matches their visible label | 2.5.3, 4.1.2 | | | | | | | |
| 7 | Form fields: label, required state, error announced and linked to the field; no error only by colour | 1.3.1, 3.3.1, 3.3.2 | | | | | | | |
| 8 | Password fields allow paste and password managers; no cognitive test | 3.3.8 | | | | | | | |
| 9 | Status messages (saved, sent, loading, error) announced without moving focus | 4.1.3 | | | | | | | |
| 10 | Tables: headers, sort state announced (`aria-sort`), caption or label | 1.3.1 | | | | | | | |
| 11 | Charts (radar, shot map, heatmap, pass network): text alternative or data table with the same facts | 1.1.1 | | | | | | | |
| 12 | Dialogs and drawers: focus moves in, is contained, returns on close; Escape closes | 2.1.2, 2.4.3 | | | | | | | |
| 13 | Missing values read as "N/D" or "non disponible", not as a dash only | 1.1.1, 1.3.1 | | | | | | | |
| 14 | Targets at least 24 × 24 px or spaced | 2.5.8 | | | | | | | |
| 15 | Dragging not required (watchlist ordering, sliders have a keyboard alternative) | 2.5.7 | | | | | | | |
| 16 | Text resize 200 % and reflow at 320 px without loss | 1.4.4, 1.4.10 | | | | | | | |
| 17 | Contrast of text, icons and focus in both themes | 1.4.3, 1.4.11 | | | | | | | |
| 18 | Session expiry: the user is warned or can sign in again without losing work | 2.2.1 | | | | | | | |
| 19 | Language of the page (`lang="fr"`) and of English terms where relevant | 3.1.1, 3.1.2 | | | | | | | |
| 20 | Help and contact in the same place on every page | 3.2.6 | | | | | | | |

Severity: **blocking** (a task cannot be completed), major (completed with difficulty), minor.
Blocking defects found by the pass are fixed before launch; the others are scheduled in `docs/roadmap.md`.

## Known limits

- Frozen pages were brought to the project's keyboard and responsive rules in earlier phases (list in
  `.claude/skills/frontend-quality/SKILL.md`); they were not audited with a screen reader.
- Public pages (phase 5D-R): checked in Chromium only; Firefox and WebKit were not available in the build
  environment. Every chart of the home page has a data table or a list as its text equivalent.
- Charts are SVG with textual summaries on the main pages; dense charts (heatmaps, pass networks) are the most
  likely source of screen reader gaps (check 11).
- An accessibility statement may be required (see [legal-readiness.md](legal-readiness.md)).
