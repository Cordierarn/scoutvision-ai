# Phase 5G — field matrix, before and after

One row per canonical field family of what Tessera delivers. "Before" is the state at `16f7df7` (phases 5F and
5D-R); "after" is the state proposed by phase 5G. Visibility: owner / Free / Pro / public / AI. Gates are those of
[launch-gates.json](../launch/launch-gates.json); the column-level classification stays in
[data-rights.json](../launch/data-rights.json). **Phase 5G changes no delivered field, no entitlement and no
visibility**: the "after" column says which source could carry the field and under which condition.

| Canonical field | Current source | Licence / status | Consumers | Visibility | Gate | Replacement possible (5G) |
|---|---|---|---|---|---|---|
| Player, club, competition identity; appearances, starts, minutes | PitchAPI via the private release | Vendor terms 2026-11-29 (commercial use and redistribution allowed); `UNCERTAIN` until the owner decides | every view, percentiles, similarity, prospect hunter, recruitment, AI facts, CSV, PDF | owner, Free, Pro, AI | DR-PITCHAPI-STATS (MANUAL_GATE) | PitchAPI adapter, same ids: **identical** on 3 of 4 samples, D1 explained on the 4th |
| Per-90 statistics, rates, possession-adjusted metrics | PitchAPI (pipeline aggregation) | as above | same | same | DR-PITCHAPI-STATS | inputs identical (goals, assists, xG 100 % on closed seasons); per-90 smoothing unchanged |
| Shots, xG, xGOT, shot coordinates | PitchAPI | as above | shot maps, team shots, models | owner, Free, Pro | DR-PITCHAPI-STATS | adapter: 21,767 shots compared, identical except 4 revised matches (D2); units documented |
| Lineups, formations, positions | PitchAPI | as above | team analysis, recruitment slots | owner, Free, Pro | DR-PITCHAPI-STATS | adapter keeps `position_id`, pitch slot (null on the bench) |
| Events, heatmaps, pass networks, VAEP, xT | PitchAPI analytics (2024/25 onwards), WhoScored reconstruction (2021/22 to 2023/24) | PitchAPI as above; WhoScored `BLOCKED` | team analysis, percentiles of past seasons | owner, Pro (past seasons) | DR-PITCHAPI-STATS, DR-WHOSCORED-METRICS | PitchAPI analytics for the seasons it serves (Free plan: current and previous; archive from 2021 on the Pro plan of PitchAPI); WhoScored rows stay legacy, unchanged (F4) |
| Results and fixtures | PitchAPI | as above | forecasts (owner), team views | owner, Free, Pro | DR-PITCHAPI-STATS | openfootball CC0 as a **reconciliation** check only: 760 of 760 closed-season matches equal; never a fallback |
| Nationality | PitchAPI | as above + personal data | profiles, filters, AI | owner, Free, Pro, AI | DR-PITCHAPI-STATS, LEGAL-PRIVACY | Wikidata P27 as a cross-check only |
| Date of birth | Transfermarkt-derived (98.9 %) + Wikidata (1.1 %) | `RESTRICTED` (Transfermarkt), owner-only | age curves, owner views | owner | DR-BIOGRAPHIES | **Wikidata CC0 with references**: 62 % of a league sample, 153 of 153 equal; needs the identity map and a pipeline change upstream |
| Age (whole years) | computed from the date of birth | `UNCERTAIN` | filters, recruitment, AI | owner, Free, Pro, AI | DR-AGE | recompute from Wikidata dates where linked; unknown otherwise (`null`, never zero) |
| Height | Transfermarkt-derived | `RESTRICTED`, owner-only | profiles (owner) | owner | DR-BIOGRAPHIES | Wikidata: 110 of 157 exact, 148 within ±3 cm, 9 conflicts kept for review |
| Preferred foot | Transfermarkt-derived | `RESTRICTED`, owner-only | profiles (owner) | owner | DR-BIOGRAPHIES | none found (Wikidata P552 empty on the sample): stays owner-only or unknown |
| Market value, contract, estimated value | Transfermarkt (+ Tessera model) | `BLOCKED` / `RESTRICTED`, owner-only | market views, recruitment (owner) | owner | DR-TRANSFERMARKT, DR-MARKET-VALUES-CONTRACTS, DR-RECRUITMENT | **none** among the authorised sources; stays gated, not removed |
| Player photos, club logos | PitchAPI CDN | not covered by the data terms | every view | owner, Free, Pro | DR-PLAYER-PHOTOS, DR-CLUB-LOGOS | unchanged (Product Owner decision) |
| Flags | flagcdn.com | `UNCERTAIN` | nationality display | owner, Free, Pro | DR-FLAGS | unchanged (out of the 5G source list) |
| Historical match events (2016-2018) | none today | CC BY 4.0 (stated, not verified) | — | none | — | Pappalardo, **historical zone only**, tests and regression; never shown as current |
| Tessera models (percentiles, roles, similarity, RAPM, forecasts, TPVI) | computed by Tessera | Tessera work on the inputs above | all | per 5F | per 5F | unchanged; with identical inputs, identical outputs |

Every field introduced by phase 5G (`scripts/sources`) has a source with a verdict, a licence and a verification date
in [source-registry.json](source-registry.json); none of them reaches `public/data` or the application.
