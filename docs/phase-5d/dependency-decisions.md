# Phase 5D — dependency decisions

Every package considered for the phase, with the evidence behind the decision. Versions are exact and pinned.
Maintenance evidence was read from the npm registry on 2026-12-04.

## Added (devDependencies only — nothing new ships to the browser or runs in production)

### schema-dts 2.1.0 — INTEGRATE

| Item | Detail |
|---|---|
| Repository | https://github.com/google/schema-dts |
| License | Apache-2.0 |
| Maintenance | Google-maintained; 2.1.0 published 2026-10-02 |
| Feature used | TypeScript types for the JSON-LD objects (`Organization`, `WebSite`, `SoftwareApplication`) |
| Alternatives | hand-written interfaces (no validation against schema.org vocabulary) |
| Cost | types only (`import type`), erased at build: 0 B in the client and server bundles, no runtime |
| Security and privacy | none (no code executed) |
| Proof | `server/site/seo.ts` (`structuredData`), `server/site/seo.test.ts` |
| Rollback | replace the `import type` with local interfaces; remove the package |

### playwright 1.63.0 — INTEGRATE (quality gate)

| Item | Detail |
|---|---|
| Repository | https://github.com/microsoft/playwright |
| License | Apache-2.0 |
| Maintenance | Microsoft; 1.63.0 published 2026-09-04, frequent releases |
| Feature used | Chromium automation for `scripts/site_quality.mjs` (pages, viewports, themes, keyboard, reduced motion) |
| Why this version | matches the browser build installed in the development environment; CI installs the matching Chromium with `npx playwright install --with-deps chromium` |
| Alternatives | Puppeteer (no first-class axe integration), Cypress (heavier, own runner) |
| Cost | dev install only; CI job time (~1 min of browser checks) |
| Security and privacy | runs only against a local build with throwaway credentials and no data |
| Proof | `npm run check:site`, CI job `site (axe, Lighthouse)` |
| Rollback | remove the script, the CI job and the package |

### @axe-core/playwright 4.14.1 — INTEGRATE (quality gate)

| Item | Detail |
|---|---|
| Repository | https://github.com/dequelabs/axe-core-npm (engine: https://github.com/dequelabs/axe-core) |
| License | MPL-2.0 (file-level copyleft; used unmodified as a dev tool, not distributed with Tessera) |
| Maintenance | Deque; 4.14.1 published 2026-11-24, follows `axe-core` releases |
| Feature used | `AxeBuilder.withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa'])` on every public page, desktop and mobile, dark and light |
| Alternatives | Lighthouse accessibility audits only (a subset of axe, one page state), pa11y |
| Cost | dev install only |
| Security and privacy | none beyond Playwright's |
| Proof | `scripts/site_quality.mjs`, CI job |
| Rollback | remove the axe step from the script and the package |

## Run without being added to package.json

### @lhci/cli 0.16.1 — INTEGRATE in CI via `npx` (pinned)

| Item | Detail |
|---|---|
| Repository | https://github.com/GoogleChrome/lighthouse-ci |
| License | Apache-2.0 |
| Maintenance | Google Chrome team; 0.16.1 published 2026-11-11 |
| Feature used | `lhci autorun` with `lighthouserc.json`: 3 runs per URL, median assertions, reports kept as a CI artifact (filesystem target, no upload server) |
| Why not a devDependency | it pulls a large dependency tree (Lighthouse, a server, a database driver) into every `npm ci`, including the Heroku build. Run on demand with an exact version instead. |
| Cost | CI job time (~2–3 min) |
| Security and privacy | no upload: `upload.target` is `filesystem`; temporary public storage is not used |
| Proof | `lighthouserc.json`, CI job `site (axe, Lighthouse)` |
| Rollback | remove the CI step and the config file |

Local measurements in the phase reports used Lighthouse 13.6.0 through `npx` the same way.

## Considered and rejected

| Package | License | Why rejected |
|---|---|---|
| @unhead/react 3.x | MIT | Public pages are rendered on the server with their head already written; a client head manager would add a runtime for nothing. The application pages are private and `noindex`. |
| vite-plugin-sitemap 0.11.0 | MIT | Needs the public hostname at build time; the domain must not be committed or built in. The server writes `sitemap.xml` from the route table and the request's validated origin (`server/site/seo.ts`). |
| motion 15.x | MIT | No interaction on the public pages needs JavaScript animation; short CSS transitions from the brand tokens already exist and stop under `prefers-reduced-motion`. Revisited in phase 5D-R: motion 14.14.0 and gsap 3.15.1 prototyped against CSS scroll-driven animations and rejected again ([phase-5d-r/decisions.md](../phase-5d-r/decisions.md)). |
| Docusaurus, Fumadocs, Nextra | — | Out of scope by the brief: help is one page with a FAQ. |
| Plausible (self-hosted server) | AGPL-3.0 | Not copied or deployed. Analytics stays a no-op adapter until the owner chooses a provider ([analytics-plan.md](analytics-plan.md)). |
| Umami (self-hosted) | MIT | Preferred provider, but deployment needs an owner decision and hosting: deferred. |
| Cloudflare Turnstile | proprietary service | No form exists in 5D; Turnstile would only be an escalation for a future form. |

## License inventory delta

| Scope | Before | After |
|---|---|---|
| Production dependencies (`dependencies`) | unchanged | unchanged (no addition) |
| Dev dependencies | — | + `schema-dts` (Apache-2.0), `playwright` (Apache-2.0, with `playwright-core`), `@axe-core/playwright` (MPL-2.0, with `axe-core` MPL-2.0) |
| `npm audit --omit=dev` | 0 vulnerabilities | 0 vulnerabilities |
| `npm audit` (all) | 3 in dev tooling (vitest chain, tinypool) | same 3, none introduced |

No SBOM is produced by the repository today; none was added in 5D.
