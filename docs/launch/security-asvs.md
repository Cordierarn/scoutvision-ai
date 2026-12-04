# Security review — OWASP ASVS 5.0 gap assessment (phase 5E)

Target level: **ASVS 5.0 level 2** for the application and its account and billing endpoints. Method: code
reading, the existing test suites, and read-only requests to production (headers observed on 2026-12-04, before
this phase's deployment). This is a gap assessment, not a penetration test or a certification.

Legend: ✅ met · ⚠️ partial or accepted residual · ❌ gap · — not applicable.

## Summary by chapter

| ASVS 5.0 chapter | State | Notes |
|---|---|---|
| V1 Encoding and sanitization | ✅ | React escaping; server pages rendered with `renderToStaticMarkup`; JSON only on `/data`; log lines sanitised (5E) |
| V2 Validation and business logic | ✅ | JSON bodies require `Content-Type` (415) and size limits (1 KiB to 512 KiB per endpoint); quotas and plans enforced server-side |
| V3 Web frontend security | ⚠️ | CSP enforced (`script-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `frame-ancestors 'none'`); `style-src 'unsafe-inline'` kept (inline style attributes in charts); no CSP reporting endpoint |
| V4 API and web services | ✅ | No CORS headers (same-origin only); every state-changing request passes `sameOriginRequest` (`Sec-Fetch-Site`, then `Origin`/`Referer`, fail closed); the Stripe webhook is exempt and verified by signature |
| V5 File handling | ✅ | `/data` serves JSON under a resolved root (traversal refused); `/cdn` proxies one host, one path pattern, `image/*` only, 2 MB, no redirects |
| V6 Authentication | ⚠️ | Password ≥ 10 characters (≤ 72 bytes), neutral answers on sign-up and recovery, per-IP and per-address limits; **no MFA**; `email_not_confirmed` answer is distinct (minor enumeration of unconfirmed accounts); **no CAPTCHA** |
| V7 Session management | ✅ | `__Host-` cookies, HttpOnly, Secure, SameSite Lax (Strict for the device cookie); refresh 30 days with rotation by Supabase; recovery revokes other sessions; local and global sign-out |
| V8 Authorization | ⚠️ | Plan and owner read from the database, never from the request; no endpoint takes a user id; RLS on with no policy and all grants revoked from browser roles; the production DB role is unknown (gate TECH-DB-ROLE) |
| V9 Self-contained tokens | ✅ | JWT verified against JWKS (ES256/RS256/EdDSA) or HS256 with secret; `iss`, `aud`, `role`, `sub` format checked |
| V10 OAuth and OIDC | — | No third-party sign-in |
| V11 Cryptography | ✅ | PKCE verifiers sealed with AES-GCM; scrypt for the legacy owner password; random 256-bit flow ids |
| V12 Secure communication | ✅ | HTTPS redirect (Host checked), HSTS one year with `includeSubDomains` (no `preload`: deliberate, a commitment to decide with the domain, TM-DOMAIN) |
| V13 Configuration | ✅ | Secrets only in Config Vars; start-up refuses Supabase secret keys, Stripe live keys and live mode; configuration errors name the variable, never its value |
| V14 Data protection | ⚠️ | Data minimised (see [privacy register](privacy-register.md)); `Cache-Control` on private responses; usage counters and webhook ids kept without purge |
| V15 Secure coding and architecture | ✅ | Dependencies audited (blocking on high), SBOM (5E), dependency review once the dependency graph is enabled; server free of framework; browser never computes models |
| V16 Security logging and error handling | ⚠️ | Structured logs with request id and redaction (5E); generic error pages; **no dedicated security event log** (sign-in failures, lockouts and admin actions are not recorded as events) and **no admin audit trail** |
| V17 WebRTC | — | Not used |

## Headers, CORS and cookies (production, before 5E deployment)

| Header | Value | Verdict |
|---|---|---|
| `Content-Security-Policy` | enforced; `default-src 'self'`, `script-src 'self'`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob: https://flagcdn.com`, `connect-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'` | ✅ enforcing does not break the pages (checked by `check:site` and the 5D production pass); report-only not needed |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` | ✅ |
| `X-Frame-Options` | `DENY` | ✅ |
| `X-Content-Type-Options` | `nosniff` | ✅ |
| `Referrer-Policy` | `same-origin` (`no-referrer` on `/auth/confirm`) | ✅ |
| `Permissions-Policy` | camera, microphone, geolocation, payment, usb, browsing-topics disabled | ✅ |
| `Cross-Origin-Opener-Policy` / `-Resource-Policy` | `same-origin` | ✅ |
| `X-Robots-Tag` | `noindex, nofollow` | ✅ (indexing closed) |
| CORS | no `Access-Control-Allow-*` header on any route | ✅ |
| `X-Request-Id` | absent before 5E; added on every response by this phase | ✅ after deploy |

Cookies: `__Host-tv_at`, `__Host-tv_rt`, `__Host-sv_session`, `__Host-sv_device`; all `Secure`, `HttpOnly`,
`Path=/`, no `Domain`.

## Rate limiting and abuse

| Surface | Limit | Store |
|---|---|---|
| Supabase sign-in | 20 per 15 min per IP; 5 failures per 15 min per address hash | memory, per dyno |
| Sign-up | 5 per hour per IP (closed unless `TESSERA_SIGNUP=open`) | memory |
| Recovery, resend | 5 per hour per IP, 3 per hour per address | memory |
| Password change | 5 per 15 min per account; profile 30 per 10 min | memory |
| `/auth/confirm` | 30 per 10 min per IP | memory |
| Legacy sign-in | 5 failures per IP per 15 min, 2 concurrent scrypt, global slow-down | memory |
| AI | 20 per 10 min per IP (betting 40) plus daily and monthly quotas in the database | memory + DB |
| Billing | checkout 6, portal 12, sync 12 per 10 min | memory |
| Client errors | 20 per 10 min | memory |

5E fix: `createRateLimiter` now sweeps inactive clients once per window and caps its table at 50,000 keys (oldest
evicted), so a flood of distinct IPs cannot grow memory without bound (`server/scoutReport.test.ts`).
Residual: the limiters live in each dyno's memory (reset on restart, not shared between dynos). With one web dyno
this is acceptable; scaling out needs a shared store (TECH-ASVS-RESIDUAL).

## Redirects and recovery

- `safeNext` accepts only a same-site relative path (no scheme, no `//`, no backslash); `/auth/confirm` redirects
  only to fixed internal paths.
- E-mail links use `TESSERA_PUBLIC_ORIGIN`, falling back to the request host. Behind Heroku the host is the
  router's, and Supabase only sends links on its redirect allowlist, so poisoning needs a misconfigured allowlist
  too. 5E adds a start-up warning when the variable is missing in a Supabase mode; gate TECH-PUBLIC-ORIGIN checks it
  is set, EMAIL-REDIRECT-ALLOWLIST checks the allowlist (`scripts/supabase_auth_check.mjs`).
- Recovery session: `amr` recovery less than 15 minutes old to change the password; other sessions revoked.

## Secrets

- Environment only; never `VITE_`; `.env.local` ignored by Git.
- 5E: native secret scanner `npm run check:secrets` (high-confidence patterns, values never printed) over the tree
  and, in CI, the whole history. Result on 2026-12-04: no probable secret in 667 tracked files nor in 390 commits.
- GitHub secret scanning and push protection: the repository is public, so GitHub scans it; the setting could not
  be read from this session (API 403). The owner checks Settings → Code security.

## Supply chain

| Control | State |
|---|---|
| `npm audit` (all dependencies) | **0 vulnerabilities** after 5E (was 3 in dev tooling: `tinypool` critical ×2 through Vitest 3, `@vitest/mocker` moderate — fixed by Vitest 4.1 and an explicit `vite-node`) |
| `npm audit --omit=dev` | 0 (before and after) |
| CI `supply-chain` job | secret scan with full history, `npm audit --audit-level=high` (blocking), CycloneDX SBOM uploaded as an artifact (90 days); `actions/dependency-review-action` (fails on high) runs only once the owner enables the repository's dependency graph (Settings → Code security) and sets the repository variable `DEPENDENCY_REVIEW=on` — the first CI run showed the graph is disabled |
| SBOM | `npm sbom --omit dev --sbom-format cyclonedx`: 223 components; licences MIT 194, ISC 13, Apache-2.0 7, BSD-3-Clause 2, Unlicense 2, others permissive; `rgbcolor@1.0.1` has no licence metadata (to check); no GPL/AGPL |
| Dependabot | npm and Actions, grouped (existing) |
| Lockfile | `npm ci` frozen install in every job |

No critical or high vulnerability is open; no written exception is needed.

## Residual gaps

Each needs an owner decision recorded in `docs/roadmap.md`: accept for launch, or fix before launch (gate
TECH-ASVS-RESIDUAL).

| Gap | Risk | Proposal |
|---|---|---|
| No MFA (customers or owner) | account takeover by password reuse | owner: enable Supabase MFA (TOTP) before launch; customers: later |
| No CAPTCHA on sign-up and recovery | e-mail bombing, mass sign-up | decide with EMAIL-ABUSE-CONTROLS when sign-up opens (Supabase supports hCaptcha and Turnstile) |
| In-memory rate limits | reset on restart, not shared | accept with one dyno; shared store before scaling |
| No CSP reporting; `style-src 'unsafe-inline'` | blind to CSP violations; weaker style isolation | add `report-to` to a first-party endpoint later; remove inline styles progressively |
| No security event log, no admin audit trail | weak forensics | log sign-in failures, lockouts, plan, owner and status changes as structured events, with the operator |
| `email_not_confirmed` distinct | reveals an unconfirmed address | accept (needed for the "resend" path) or merge the messages |
| Legacy token revocation in memory | a revoked owner session survives a restart until expiry (1 to 7 days) | accept while legacy mode is owner-only, or shorten |
| Production DB role unknown | RLS bypassed by an owner role | TECH-DB-ROLE |
| HSTS without preload | first visit over HTTP | decide with the domain |
