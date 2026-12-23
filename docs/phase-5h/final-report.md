# Phase 5H — Wikidata biographical data migration: final report

Date: 2026-12-23. Start: `main` at `2454f01`. Scope: find out how far the biographical fields that come from Transfermarkt
(date of birth, age, height, preferred foot) can be replaced by Wikidata (CC0), in shadow mode. No delivered value, model,
percentile, ranking, entitlement, gate, price or workflow changes. No Transfermarkt call was made; the private pipeline was read,
not modified.

## Verdict

**READY WITH MANUAL GATES**, for a small subset only. The tool, the mapping, the provenance per value and the rollback work.
The data does not allow a general replacement:

- 7,760 of 38,792 players (20 %) are linked with high confidence; 20,892 stay ambiguous and wait for validation.
- 2,037 of the 26,147 current dates of birth (7.8 %) are confirmed by a Wikidata statement that has a source outside the
  databases the registry refuses. The other 24,110 have no cleared replacement today.
- 188 of 19,202 heights (1.0 %) are in the same position. The preferred foot has no usable alternative.

**Phase 5G was too optimistic.** It reported 62 % of a league sample as replaceable, counting any reference. On the same league
today, 45 of 247 dates (18 %) have an independent reference; 108 are sourced on Wikidata from a refused database, almost always
Transfermarkt. A CC0 label does not make such a date independent of the database it was copied from. Whether it may be used is a
question for counsel, so it is kept apart, not accepted.

## Field matrix

| Field | Current source | Rights today | PitchAPI | Wikidata | Consumers | Owner / Free / Pro / AI |
|---|---|---|---|---|---|---|
| Date of birth | Transfermarkt 24,037 players, Wikidata 2,109, unknown 1 | `RESTRICTED`, DR-BIOGRAPHIES | not served (checked on `/players/{id}`) | P569, partial | player card | yes / no / no / owner only |
| Age | computed by the pipeline from the date | `UNCERTAIN`, DR-AGE | not served | computable from P569 | base, card, filters, comparison, similarity, prospect hunter, small samples, team pages, recruitment, age curves, transfer model, elevator, CSV, PDF, AI facts | yes / yes / yes / yes |
| Height | Transfermarkt | `RESTRICTED`, DR-BIOGRAPHIES | not served | P2048, weak | player card, profile filters, AI facts, PDF | yes / no / no / owner only |
| Preferred foot | Transfermarkt | `RESTRICTED`, DR-BIOGRAPHIES | not served | P8006, 340 of 7,763 players checked | as height | yes / no / no / owner only |
| Nationality | PitchAPI `country_code` | `UNCERTAIN`, DR-PITCHAPI-STATS | yes | P27, cross-check only | base, card, filters, AI facts, PDF | yes / yes / yes / yes |
| Photo | PitchAPI | DR-PLAYER-PHOTOS | yes | out of scope | every view | unchanged |
| Name, club, position, minutes | PitchAPI | DR-PITCHAPI-STATS | yes | identity evidence only | every view | unchanged |

The origin of each current date is known: the private pipeline records it per player (`match` in its `player_birth` table). The
rights registry says the rows cannot be told apart; that is true of the release, not of its source.

## Identity rule

`scripts/sources/biography.py`. The Tessera id is the PitchAPI id and never changes; a Wikidata item (QID) is only attached to it.

1. Candidates: footballers whose label or alias is exactly one of the player's names, in eight languages.
2. Excluded: goalkeeper against outfield, impossible age for the seasons played, women's football.
3. **HIGH_CONFIDENCE** needs a club of the player that Wikidata dates to the same period. A club without dates, or a contract never
   closed for more than five years, counts only with the same nationality and no other person of that name.
4. **AMBIGUOUS**: everything else that has a candidate. **NO_MATCH**: no candidate, or all excluded. **CONFLICT**: one item for two
   players, or a date of birth that differs from the current one.

The current date of birth is never evidence. It can only take confidence away. A match of dates does not make a date acceptable.

| Decision | Players | Main reasons |
|---|---:|---|
| HIGH_CONFIDENCE | 7,760 | |
| AMBIGUOUS | 20,892 | 10,337 single candidate of the same nationality but no common club; 8,539 single candidate without either; 1,929 homonyms; 86 one club and another nationality; 1 two candidates at the same club |
| NO_MATCH | 10,002 | 9,782 without any candidate of this name; 220 contradicted |
| CONFLICT | 138 | 94 different dates of birth, three of them vague dates of another year; 44 players sharing an item |

**Checks after the decision**, on data the rule does not read:

- Dates of birth: 6,922 of 7,013 equal (98.7 %). Of the 91 others, 80 are within a year, 5 share the day and month, 6 are far
  apart. All 91 are withdrawn. The rule was tightened once after a first run where these last two
  groups held 19 cases instead of 11, so this rate is not a fully independent estimate.
- The private pipeline had found an item by its own rule for 6,393 of the linked players: 6,378 are the same.
- 722 linked players have no current date, so nothing checks them; at the observed rate, about one would be a wrong person.

## Field rule

A date is **ready** when it is the only value at the best rank, known to the day, and backed by an independent reference. A height
follows the same rule and must be between 150 and 215 cm.

| Status | Date of birth | Height | Meaning |
|---|---:|---:|---|
| ready | 2,201 | 379 | 2,037 dates equal, 164 new; 188 heights equal, 119 new, 72 differ by 1 to 3 cm and are not applied |
| restricted_reference | 3,458 | 172 | the only named source is a refused database |
| review_reference | 1,953 | 5,618 | no reference, or a contributed database |
| fact_ambiguous | 148 | 8 | several values, or a year only |
| conflict | 94 | 427 | nothing is replaced; for heights, more than 3 cm apart |
| absent | 0 | 1,188 | |
| identity_pending | 30,938 | 31,000 | no link, so no fact is read |

**Preferred foot.** Phase 5G read P552, which is the dominant hand, and found nothing. The right property, P8006, exists for 340 of the
7,763 linked players checked (4 %), 91 of them with a reference of any kind. That is too little to replace anything: the current gate
stays, and no value is read into the records.

"Independent" means "not one of the refused databases". It is not a legal clearance: 1,357 of the 2,201 ready dates cite one
publisher (the Spanish daily As), and 1,739 rest on a single source.

**Age.** The rule is unchanged: whole years on 1 July, or 1 January for a calendar-year league, on dates without time or zone.
Recomputed from the release, it gives the delivered age for 62,770 of 62,770 rows.

## Findings

| # | Severity | Finding | Action |
|---|---|---|---|
| H1 | High (rights) | A third of Wikidata dates on this population cite only Transfermarkt or FBref | References are read and classified; such values are kept apart |
| H2 | Medium (data) | The private pipeline reads Wikidata dates without their precision: 25 players carry a 1 January that is really "born that year", and a wrong age may follow | Not fixed here (private pipeline). The phase 5G prototype had the same defect: fixed, with a test |
| H3 | Medium (rights) | The weekly job of the private pipeline still downloads transfermarkt-datasets (`ages` step), last on 2026-12-21, although the decision of 2026-12-23 says no new Transfermarkt collection | Needs a mandate on the private repository |
| H4 | Low | 1,447 dates upstream rest on name and nationality only | Not used as evidence here |
| H5 | Low | The phase 5G prototype read the dominant hand (P552) as the preferred foot, compared FIFA with ISO country codes, dropped letters such as ø or ł, dated cached answers with the current time, wrote queries (names) in error messages, and sent the product name to Wikidata | Fixed, one test each |
| H6 | Info | `www.wikidata.org` limits this network (HTTP 429) | Only the query service is used, three requests at a time |

## What was built

| Element | Path |
|---|---|
| Statement reader: rank, precision, references, club dates | `scripts/sources/wikidata_facts.py` |
| Identity and field decisions, club mapping, age | `scripts/sources/biography.py` |
| Records, report, candidate copy, rollback | `scripts/sources/biography_store.py` |
| Flag `TESSERA_BIOGRAPHY` and commands `biography`, `biography-rollback` | `scripts/sources/flags.py`, `scripts/sources/__main__.py` |
| Indexed raw zone, dated cache, prototype fixes | `scripts/sources/raw.py`, `http.py`, `wikidata.py`, `identity.py` |
| Tests | `scripts/tests/test_sources_biography.py` |

Each record holds the Tessera and PitchAPI ids, the QID, the old and new values, the origin of the old one, the statement ids, the
reference classes, the status and the retrieval date. Records stay in `.research/` (private, ignored by Git).

A full run made 3,430 queries with no error and no 429, about seven minutes without cache; a replay takes 17 seconds.

## Non-regression

The candidate copy (never read by the product) was compared with the release, cell by cell, over 66,902 rows and 199 columns:

| Check | Result |
|---|---|
| Existing values changed | 0 |
| Empty cells filled | 91 dates of birth, 91 ages, 240 heights |
| Other columns (statistics, percentiles, roles, market values) | identical |
| Free and Pro: date of birth, height, foot delivered by the server's gate | 0 before, 0 after |
| Free: ages delivered | 1,212 before, 1,212 after |
| Pro: ages delivered | 62,770 before, 62,861 with the candidate copy, which is not connected |
| Rollback | the six files are restored exactly |

The age curves and projections read the age: adopting the 91 new ages would change their input. That is why the copy is not
connected and no model was recomputed.

## Conditions before any integration

1. A decision on dates whose only Wikidata source is a refused database (3,458), and on those without a reference (1,953).
2. A mandate on the private pipeline, where the date and the age are computed: provenance per row, precision (H2), end of the
   Transfermarkt step (H3).
3. A human validation of the ambiguous links before they are used, starting with the 10,337 most likely.
4. A product decision on the 91 new ages, which reach customers and the age curves.
5. The privacy work of LEGAL-PRIVACY: CC0 does not remove GDPR duties on personal data.

DR-BIOGRAPHIES, DR-AGE and the rights registry are unchanged. A gate can only be lifted by a separate written decision.
