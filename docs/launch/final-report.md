# Phase 5E — commercial readiness and launch gates: final report

Date: 2026-12-04. Baseline: `934f9bb` (phase 5D, deployed). Scope: make Tessera technically ready for a France + EU
commercial launch **without launching**, and list every gate that only a human can lift.

## Verdict

**READY WITH MANUAL GATES.** The technical base holds (no technical gate blocked, CI green, no open vulnerability),
but the launch depends on legal, tax, pricing, data-rights, trademark, e-mail, Stripe and operational decisions that
belong to the owner and their advisers, and on the owner's explicit GO. `npm run check:launch` returns this verdict
with exit code 1 by design.

## What changed

| Area | Change |
|---|---|
| Supply chain | Vitest 4.1 and explicit `vite-node`: `npm audit` 3 → 0 (two critical in dev tooling); CI job `supply-chain`: secret scan over the full history, `npm audit --audit-level=high`, CycloneDX SBOM artifact, dependency review once the owner enables the dependency graph (`DEPENDENCY_REVIEW=on`) |
| Logs | Structured JSON lines, `X-Request-Id` on every response, redaction of e-mails, tokens, keys, cookies and sensitive parameters, no log injection |
| Health | `/healthz` answers `GET`/`HEAD` only (405 otherwise) |
| Error monitoring | Sentry adapter refuses non-EU DSNs (monitoring stays off); messages and exception values scrubbed |
| Configuration | Start-up warning when `TESSERA_PUBLIC_ORIGIN` is missing in a Supabase mode |
| Rate limiting | In-memory limiters swept each window and capped at 50,000 clients |
| Analytics | Provider-agnostic module (Plausible Cloud EU target, self-hosted Umami fallback), **off by default**: no meta tag, unchanged CSP, zero request; activation only by `TESSERA_ANALYTICS` |
| SEO | Guard tests: only `TESSERA_SITE_INDEXING=on` opens indexing; drafts always `noindex` |
| Legal pages | Missing rubrics added as placeholders (contact, cookies, processors, terms of sale with withdrawal right, consumer mediator); pages stay drafts; link and structure tests |
| Launch gates | Registry (75 gates, 10 categories) as JSON + page; validator refusing a legal, tax, pricing, trademark, data-rights or Stripe-live `PASS` without written approval; `npm run check:launch` |
| Auth and e-mail | Read-only Supabase Auth comparison script (dry run without credentials), template fingerprints snapshot |
| Docs | audit, security (ASVS 5.0), observability and incident runbook, record of processing, data-subject runbooks, data provenance, auth and e-mail, legal readiness, accessibility checklist, Stripe live runbook |

Not changed (verified by diff against `934f9bb`): `server/entitlements/`, `server/billing/`, the Python pipeline and
models, `db/migrations/`, datasets, Stripe configuration, Heroku Config Vars, Supabase, DNS.

## Residual risks

- Production monitoring, uptime monitoring and backups are not verified (owner gates).
- If production used a non-EU Sentry DSN, error monitoring is now off until an EU DSN is set.
- *Updated by phase 5F ([data rights report](PHASE_5F_DATA_RIGHTS.md)): height, foot and date of birth are now
  withheld from customer accounts; age, photos and logos are kept under manual legal gates.* Player photos, club logos
  and biographical attributes (height, foot, date of birth, age: mostly Transfermarkt-derived) were shown to every
  account, and part of the 2021/22-2023/24 metrics is reconstructed from WhoScored, without a
  right on file: they block the GO until licensed, replaced or withheld (decision 5C.3B-S already limits customer
  access to a closed non-commercial pilot).
- Authenticated production behaviour was not re-tested in this phase (no dedicated test account).
- No screen reader pass.

## Rollback

Revert the merge commit on `main` (Heroku redeploys); no migration, Config Var or external setting was changed, so
nothing else needs undoing. Analytics and monitoring stay off unless their variables are set.

## Validation

Full baseline before and after in [audit.md](audit.md#baseline-after-phase-5e): audit 3 → 0 vulnerabilities, Vitest
1,676 → 1,729 passing tests, Python 343 OK, build, `check:site` (with 28 new privacy checks) and Lighthouse CI
green; application bundles unchanged byte for byte.

The PR, CI, deployment and production checks are recorded in the pull request.
