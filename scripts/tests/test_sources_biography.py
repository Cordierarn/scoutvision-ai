"""
Tests de la migration biographique (phase 5H), sans réseau : réponses simulées, horloge injectée, noms fictifs.

  cd scripts && python3 -m unittest tests.test_sources_biography -v        # ou : npm run test:data
"""

from __future__ import annotations

import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path

from sources import biography as bio, biography_store as store, flags
from sources.http import Fetcher, SourceError
from sources.identity import normalize
from sources.raw import RawZone
from sources.wikidata import DETAILS, USER_AGENT, link_players, parse
from sources.wikidata_facts import build_items, name_batches, reference_class

NOW = dt.datetime(2026, 12, 23, 10, 0, tzinfo=dt.timezone.utc)
E = "http://www.wikidata.org/entity/"


class PrototypeDefects(unittest.TestCase):
    """Défauts du prototype 5G, un test par défaut."""

    def test_year_only_date_is_not_a_first_of_january(self):
        rows = parse({"results": {"bindings": [
            {"item": {"value": E + "Q1"}, "dob": {"value": "2001-01-01T00:00:00Z"}, "dobPrecision": {"value": "9"}, "dobRefs": {"value": "1"}}]}}, "t")
        self.assertIsNone(rows[0]["dob"])

    def test_a_left_handed_player_is_not_left_footed(self):
        foot = lambda q: parse({"results": {"bindings": [{"item": {"value": E + "Q1"}, "foot": {"value": E + q}}]}}, "t")[0]["foot"]
        self.assertEqual([foot(q) for q in ("Q2183543", "Q1843233", "Q457332")], ["Left", "Right", "Both"])
        self.assertNotIn(foot("Q789447"), ("Left", "Right", "Both"))   # latéralité de la main
        self.assertIn("wdt:P8006", DETAILS)

    def test_fifa_and_iso_country_codes_are_the_same_country(self):
        cand = {"qid": "Q1", "label": "Alban Testard", "clubs": [], "countries": ["DEU"]}
        link = link_players([{"player_id": "p_a", "name": "Alban Testard", "teams": [], "country": "GER"}], [cand]).links[0]
        self.assertIn("nationality 1", link.evidence)

    def test_letters_without_decomposition_are_kept(self):
        self.assertEqual(normalize("Børge Łastræß"), normalize("Borge Lastraess"))

    def test_user_agent_names_neither_the_product_nor_a_person(self):
        self.assertNotRegex(USER_AGENT.lower(), r"tessera|scoutvision|@")

    def test_cached_answer_keeps_its_own_retrieval_date(self):
        clock = [NOW]
        with tempfile.TemporaryDirectory() as d:
            f = Fetcher("wikidata", "https://example.test", raw=RawZone(Path(d)), cache_ttl=1e9, now=lambda: clock[0],
                        transport=lambda *a: (200, {}, b"{}"))
            f.get_json("sparql", {"query": "x"})
            clock[0] = NOW + dt.timedelta(days=3)
            self.assertEqual(f.get_dated_json("sparql", {"query": "x"}), ({}, NOW.isoformat()))

    def test_raw_zone_reads_a_query_with_a_unicode_line_separator(self):
        with tempfile.TemporaryDirectory() as d:
            put = lambda q: RawZone(Path(d)).put("wikidata", "sparql", {"query": q}, b"{}", retrieved_at="t", api_version=None, terms_version=None)
            put("Alban\u2028Testard")
            self.assertIsNotNone(RawZone(Path(d)).latest("wikidata", "sparql", {"query": "Alban\u2028Testard"}))

    def test_error_message_does_not_print_the_query(self):
        f = Fetcher("wikidata", "https://example.test", transport=lambda *a: (431, {}, b""))
        with self.assertRaises(SourceError) as ctx:
            f.get_json("sparql", {"query": "SELECT … " + '"Alban Testard"@en ' * 20, "format": "json"})
        self.assertNotIn("Testard", str(ctx.exception))


class FactsTests(unittest.TestCase):
    def test_name_batches_fit_the_url_budget(self):
        names = [f"Élian Marchéttï {i}" for i in range(40)] + ["Bo"]
        batches = name_batches(names, budget=2000)
        self.assertEqual(sorted(n for b in batches for n in b), sorted(names))
        self.assertTrue(all(len(b) <= 7 for b in batches))

    def test_reference_classes(self):
        self.assertEqual(reference_class([("P248", "Q2449070"), ("P813", "2020-01-01")]), "restricted")   # affirmé dans : base refusée
        self.assertEqual(reference_class([("P2446", "123")]), "restricted")                               # identifiant de cette base
        self.assertEqual(reference_class([("P143", "Q328")]), "community")
        self.assertEqual(reference_class([("P248", "Q15241312"), ("P854", "https://base-fictive.example")]), "community")
        self.assertEqual(reference_class([("P248", "Q1"), ("P2447", "77")]), "restricted")
        self.assertEqual(reference_class([("P2448", "77")]), "independent")   # fédération turque, voisine de P2447
        self.assertEqual(reference_class([("P854", "https://club-fictif.example/effectif")]), "independent")
        self.assertIsNone(reference_class([("P813", "2020-01-01"), ("P1810", "Alban Testard")]))          # aucun nom de source

    def test_items_keep_rank_precision_references_and_drop_deprecated_clubs(self):
        ont, st, ref = "http://wikiba.se/ontology#", E + "statement/", "http://www.wikidata.org/prop/reference/"
        facets = {
            "dob": [{"i": E + "Q1", "st": st + "a", "rank": ont + "NormalRank", "v": "2001-05-09T00:00:00Z", "precision": "11"}],
            "height": [{"i": E + "Q1", "st": st + "h", "rank": ont + "NormalRank", "v": "1.815"}],
            "references": [{"st": st + "a", "ref": "r1", "p": ref + "P248", "v": E + "Q2449070"},
                           {"st": st + "a", "ref": "r2", "p": ref + "P854", "v": "https://club-fictif.example/x"}],
            "clubs": [{"i": E + "Q1", "st": st + "c", "rank": ont + "NormalRank", "club": E + "Q50", "start": "2025-07-01T00:00:00Z"},
                      {"i": E + "Q1", "st": st + "d", "rank": ont + "DeprecatedRank", "club": E + "Q51"}],
            "countries": [{"i": E + "Q1", "iso": "FRA"}], "profile": [{"i": E + "Q1", "position": E + "Q201330"}]}
        it = build_items(["Q1"], facets, {"Q1": {"Alban Testard"}}, {"Q1": "2026-12-23"})["Q1"]
        self.assertEqual((it["dob"][0]["value"], it["dob"][0]["precision"], it["dob"][0]["references"]), ("2001-05-09", 11, ["independent", "restricted"]))
        self.assertEqual((it["height"][0]["value"], it["height"][0]["references"]), (181.5, []))
        self.assertEqual(it["clubs"], [{"club": "Q50", "start": "2025-07-01", "end": None}])


def item(qid="Q1", *, dob="2001-05-09", refs=("independent",), precision=11, height=None, clubs=(("Q50", "2025-07-01", None),),
         countries=("FRA",), positions=(), female=False, name="Alban Testard"):
    statement = lambda v, p=None, r=refs: {"statement": f"{qid}-{v}", "value": v, "rank": "NormalRank", "precision": p, "references": list(r),
                                           "retrieved_at": "2026-12-23"}
    return {"qid": qid, "retrieved_at": "2026-12-23", "matched": [name], "dob": [statement(dob, precision)] if dob else [],
            "height": [statement(height)] if height else [], "clubs": [{"club": c, "start": a, "end": b} for c, a, b in clubs],
            "countries": list(countries), "positions": list(positions), "female": female}


def player(pid="p_a", *, country="FRA", spells=(("t_a", "2025-26"),), keeper=False, birth_date=None, height=None):
    return bio.Player(pid, {"Alban Testard"}, {country} if country else set(), set(spells), {("FIC", s) for _, s in spells}, keeper, birth_date, height)


CLUBS = {"t_a": {"Q50"}, "t_b": {"Q60"}}


class IdentityDecisionTests(unittest.TestCase):
    def decide(self, p, *items):
        return bio.decide_identity(p, list(items), CLUBS)

    def test_name_and_club_at_the_same_period(self):
        self.assertEqual(self.decide(player(), item()).status, bio.HIGH)

    def test_a_name_alone_is_never_enough_even_with_the_right_birth_date(self):
        d = self.decide(player(birth_date="2001-05-09"), item(clubs=()))
        self.assertEqual(d.status, bio.AMBIGUOUS)

    def test_the_same_club_at_another_period_is_not_evidence(self):
        d = self.decide(player(), item(clubs=(("Q50", "2005-07-01", "2010-01-01"),)))
        self.assertEqual(d.status, bio.AMBIGUOUS)

    def test_an_undated_club_needs_the_nationality(self):
        undated = (("Q50", None, None),)
        self.assertEqual(self.decide(player(), item(clubs=undated)).status, bio.HIGH)
        self.assertEqual(self.decide(player(country="GER"), item(clubs=undated)).status, bio.AMBIGUOUS)

    def test_an_undated_or_stale_club_never_settles_between_homonyms(self):
        other = item("Q2", clubs=(("Q99", "2015-07-01", None),))
        for club in (("Q50", None, None), ("Q50", "2012-01-01", None)):   # sans date ; jamais refermé depuis 2012
            self.assertEqual(self.decide(player(), item(clubs=(club,)), other).status, bio.AMBIGUOUS)
        self.assertEqual(self.decide(player(), item(), other).status, bio.HIGH)

    def test_a_probable_link_stays_in_review_and_gives_no_value(self):
        d = self.decide(player(), item(clubs=()))
        self.assertEqual((d.status, d.qid, d.reason), (bio.AMBIGUOUS, "Q1", "only candidate, same nationality, no common club"))
        self.assertIsNone(bio.migrate({"p_a": player()}, {"p_a": d}, {"Q1": item(clubs=())})[0]["birth_date"]["new"])

    def test_one_club_and_another_nationality_waits_for_review_two_clubs_do_not(self):
        two = (("Q50", "2025-07-01", None), ("Q60", "2024-07-01", "2025-06-30"))
        spells = (("t_a", "2025-26"), ("t_b", "2024-25"))
        self.assertEqual(self.decide(player(country="GER"), item()).status, bio.AMBIGUOUS)
        self.assertEqual(self.decide(player(country="GER", spells=spells), item(clubs=two)).status, bio.HIGH)

    def test_two_homonyms_at_the_same_club_are_not_chosen(self):
        self.assertEqual(self.decide(player(), item("Q1"), item("Q2", dob="1999-01-02")).status, bio.AMBIGUOUS)

    def test_a_homonym_from_elsewhere_does_not_hide_the_right_one(self):
        d = self.decide(player(), item("Q1", clubs=(("Q99", "2025-07-01", None),)), item("Q2"))
        self.assertEqual((d.status, d.qid), (bio.HIGH, "Q2"))

    def test_contradictions_exclude_a_candidate(self):
        self.assertEqual(self.decide(player(), item(positions=(bio.GOALKEEPER,))).status, bio.NO_MATCH)
        self.assertEqual(self.decide(player(), item(female=True)).status, bio.NO_MATCH)
        self.assertEqual(self.decide(player(), item(dob="1950-01-02")).status, bio.NO_MATCH)
        self.assertEqual(self.decide(player()).status, bio.NO_MATCH)

    def test_one_item_for_two_players_is_a_conflict_for_both(self):
        ds = {pid: self.decide(player(pid), item()) for pid in ("p_a", "p_b")}
        bio.resolve_collisions(ds)
        self.assertEqual({d.status for d in ds.values()}, {bio.CONFLICT})

    def test_clubs_are_mapped_by_votes_not_by_a_national_team(self):
        clubs = {"Q50": {"labels": {"Racing Inventé"}, "kinds": {"association football club"}},
                 "Q70": {"labels": {"Fictionland national under-21 football team"}, "kinds": {"national sports team"}}}
        items, players = {}, {}
        for i in range(3):
            it = item(f"Q{i}", name=f"Joueur {'ABC'[i]}", clubs=(("Q50", "2025-07-01", None), ("Q70", "2025-07-01", None)))
            items[it["qid"]] = it
            players[f"p_{i}"] = bio.Player(f"p_{i}", {f"Joueur {'ABC'[i]}"}, set(), {("t_a", "2025-26")}, {("FIC", "2025-26")})
        self.assertEqual(bio.map_clubs(players, {"t_a": {"Nom sans rapport"}}, items, clubs), {"t_a": {"Q50"}})


    def test_a_short_club_name_needs_a_vote_from_a_club_that_contains_it(self):
        clubs = {q: {"labels": {n}, "kinds": {"association football club"}} for q, n in (("Q80", "SC Vallon Inventé"), ("Q81", "Autre Ville"))}
        voter = item("Q1", clubs=(("Q80", "2025-07-01", None), ("Q81", "2025-07-01", None)))
        p = {"p_a": player(spells=(("t_c", "2025-26"),))}
        self.assertEqual(bio.map_clubs(p, {"t_c": {"Inventé"}}, {"Q1": voter}, clubs), {"t_c": {"Q80"}})
        self.assertEqual(bio.map_clubs({}, {"t_c": {"Inventé"}}, {"Q1": voter}, clubs), {})


class FieldTests(unittest.TestCase):
    def migrate(self, p, it):
        ds = {p.player_id: bio.decide_identity(p, [it], CLUBS)}
        return bio.migrate({p.player_id: p}, ds, {it["qid"]: it})[0]

    def test_missing_date_is_filled_only_from_an_independent_reference(self):
        cases = {("independent",): bio.READY, ("independent", "restricted"): bio.READY, ("restricted",): bio.RESTRICTED_REFERENCE,
                 ("community",): bio.REVIEW_REFERENCE, ("community", "restricted"): bio.RESTRICTED_REFERENCE, (): bio.REVIEW_REFERENCE}
        for refs, status in cases.items():
            r = self.migrate(player(), item(refs=refs))["birth_date"]
            self.assertEqual((r["status"], r["effect"], bio.usable(r)), (status, "fills", status == bio.READY), refs)

    def test_equality_with_the_current_date_does_not_make_a_date_acceptable(self):
        r = self.migrate(player(birth_date="2001-05-09"), item(refs=("restricted",)))["birth_date"]
        self.assertEqual((r["effect"], r["status"], bio.usable(r)), ("equal", bio.RESTRICTED_REFERENCE, False))

    def test_a_different_date_is_a_conflict_and_suspends_the_whole_item(self):
        r = self.migrate(player(birth_date="2001-09-05", height=180), item(height=181.0))
        self.assertEqual((r["identity"]["status"], r["birth_date"]["status"]), (bio.CONFLICT, bio.FIELD_CONFLICT))
        self.assertEqual((r["birth_date"]["old"], r["birth_date"]["new"]), ("2001-09-05", "2001-05-09"))
        self.assertFalse(bio.usable(r["birth_date"]) or bio.usable(r["height"]))

    def test_a_vague_date_that_contradicts_the_current_one_is_a_conflict(self):
        wrong = self.migrate(player(birth_date="2003-05-09"), item(dob="1990-01-01", precision=9, height=181.0))
        self.assertEqual((wrong["identity"]["status"], wrong["birth_date"]["new"], bio.usable(wrong["height"])), (bio.CONFLICT, None, False))
        same_year = self.migrate(player(birth_date="2003-05-09"), item(dob="2003-01-01", precision=9, height=181.0))
        self.assertEqual((same_year["identity"]["status"], bio.usable(same_year["height"])), (bio.HIGH, True))

    def test_vague_or_multiple_dates_give_no_value(self):
        self.assertIsNone(bio.choose_birth_date(item(dob="2001-01-01", precision=9))["value"])
        two = item()
        two["dob"].append({**two["dob"][0], "value": "2001-05-10"})
        self.assertEqual(bio.choose_birth_date(two)["status"], bio.FACT_AMBIGUOUS)
        two["dob"][1]["rank"] = "PreferredRank"
        self.assertEqual(bio.choose_birth_date(two)["value"], "2001-05-10")
        two["dob"][1]["rank"] = "DeprecatedRank"
        self.assertEqual(bio.choose_birth_date(two)["value"], "2001-05-09")

    def test_heights(self):
        self.assertIsNone(bio.choose_height(item(height=81.0))["value"])      # unité mal saisie : jamais corrigée
        self.assertEqual(bio.choose_height(item())["status"], bio.ABSENT)
        near = self.migrate(player(height=180), item(height=182.0))["height"]
        far = self.migrate(player(height=180), item(height=186.0))["height"]
        self.assertEqual((near["status"], near["effect"], bio.usable(near)), (bio.READY, "differs", False))
        self.assertEqual((far["status"], bio.usable(far)), (bio.FIELD_CONFLICT, False))

    def test_unlinked_player_has_no_value(self):
        r = self.migrate(player(birth_date="2001-05-09"), item(clubs=()))
        self.assertEqual((r["birth_date"]["status"], r["birth_date"]["new"], r["height"]["new"]), (bio.PENDING, None, None))


class AgeTests(unittest.TestCase):
    def test_birthday_boundaries_and_leap_day(self):
        self.assertEqual(bio.age_on("2000-07-01", "2026-07-01"), 26)
        self.assertEqual(bio.age_on("2000-07-02", "2026-07-01"), 25)
        self.assertEqual(bio.age_on("2004-02-29", "2026-01-01"), 21)

    def test_reference_date_follows_the_season_format(self):
        self.assertEqual(bio.season_reference("Championnat Fictif 2026-27"), "2026-07-01")
        self.assertEqual(bio.season_reference("Championnat Fictif 2026"), "2026-01-01")
        self.assertIsNone(bio.season_reference("Championnat Fictif"))

    def test_same_rule_as_the_release_pipeline(self):
        import pandas as pd
        from prepare_data import age_at_season_start

        births = ["1999-12-31", "2000-01-01", "2000-06-30", "2000-07-01", "2000-07-02", "2004-02-29"]
        for raw, label in (("2026/2027", "Fictif 2026-27"), ("2026", "Fictif 2026")):
            self.assertEqual([bio.age_on(b, bio.season_reference(label)) for b in births],
                             [int(a) for a in age_at_season_start(pd.Series(births), raw)])


class CandidateCopyTests(unittest.TestCase):
    COLUMNS = ["Player ID", "Player", "Team ID", "Team", "Competition", "League", "Position", "Minutes played", "Passport country",
               "Age", "Birth date", "Height", "Foot", "xG per 90 pct"]

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.data = Path(self.dir.name) / "data"
        rows = [["p_a", "Alban Testard", "t_a", "Racing Inventé", "FIC", "Fictif 2025-26", "ST", 900, "FRA", None, None, None, None, 70],
                ["p_b", "Basile Essai", "t_a", "Racing Inventé", "FIC", "Fictif 2025-26", "CB", 800, "FRA", 24.0, "2000-10-02", 180.0, "Left", 55]]
        store.write_json(self.data / "players" / "2025-26.json", {"columns": self.COLUMNS, "rows": rows})
        fact = lambda old, new, effect, status=bio.READY: {"old": old, "new": new, "effect": effect, "status": status, "statements": ["s"]}
        self.records = [
            {"tessera_id": "p_a", "qid": "Q1", "birth_date": fact(None, "2001-05-09", "fills"), "height": fact(None, 181, "fills", bio.REVIEW_REFERENCE)},
            {"tessera_id": "p_b", "qid": "Q2", "birth_date": fact("2000-10-02", "2000-10-02", "equal"), "height": fact(180, 182, "differs")}]
        self.target = Path(self.dir.name) / "candidate"

    def tearDown(self):
        self.dir.cleanup()

    def read(self, base):
        return json.loads((base / "players" / "2025-26.json").read_text())

    def test_only_empty_cells_change_and_each_value_has_a_source(self):
        store.build_candidate(self.data, self.records, self.target, "2026-12-23")
        before, after = self.read(self.data), self.read(self.target)
        self.assertEqual(after["columns"], before["columns"])
        changed = {(i, before["columns"][j]) for i, (a, b) in enumerate(zip(before["rows"], after["rows"])) for j in range(len(a)) if a[j] != b[j]}
        self.assertEqual(changed, {(0, "Birth date"), (0, "Age")})
        self.assertEqual(after["rows"][0][9:12], [24, "2001-05-09", None])
        provenance = json.loads((self.target / "provenance" / "2025-26.json").read_text())
        self.assertEqual(provenance["rows"], [["wikidata", None, "wikidata"], ["wikidata", "legacy", "wikidata"]])

    def test_a_row_that_differs_from_the_fact_keeps_its_own_origin(self):
        self.records[1]["height"] = {"old": 182, "new": 182, "effect": "equal", "status": bio.READY, "statements": ["s"]}
        store.build_candidate(self.data, self.records, self.target, "2026-12-23")   # la ligne de cette saison porte 180
        provenance = json.loads((self.target / "provenance" / "2025-26.json").read_text())
        self.assertEqual((provenance["rows"][1][1], self.read(self.target)["rows"][1][11]), ("legacy", 180.0))

    def test_rollback_without_a_copy_says_so(self):
        from unittest import mock
        from sources.__main__ import main

        with mock.patch.object(store, "OUT", Path(self.dir.name) / "vide"):
            self.assertEqual(main(["biography-rollback"]), 1)

    def test_rollback_restores_the_release_and_detects_a_change(self):
        store.build_candidate(self.data, self.records, self.target, "2026-12-23")
        self.assertEqual(store.check_rollback(self.data, self.target), {"2025-26.json": {"source_unchanged": True, "restored": True}})
        table = self.read(self.target)
        table["rows"][0][10] = "1999-01-01"
        store.write_json(self.target / "players" / "2025-26.json", table)
        with self.assertRaises(ValueError):
            store.check_rollback(self.data, self.target)

    def test_never_writes_into_the_served_data(self):
        for target in (self.data, self.data / "x", self.data.parent, store.ROOT / "public" / "data", store.ROOT / "public" / "autre"):
            with self.assertRaises(store.UnsafeTarget):
                store.build_candidate(self.data, self.records, target, "2026-12-23")


class BiographyFlagTests(unittest.TestCase):
    def test_legacy_by_default_and_no_primary_mode(self):
        self.assertEqual(flags.biography_mode({}), "legacy")
        self.assertEqual(flags.biography_mode({"TESSERA_BIOGRAPHY": "candidate"}), "candidate")
        for value in ("primary", "wikidata", "on"):
            with self.assertRaises(ValueError):
                flags.biography_mode({"TESSERA_BIOGRAPHY": value})

    def test_command_reads_nothing_when_sources_are_off(self):
        from unittest import mock
        from sources.__main__ import main

        with mock.patch.dict("os.environ", {"TESSERA_SOURCES": "off", "TESSERA_BIOGRAPHY": "candidate"}):
            self.assertEqual(main(["biography"]), 2)

    def test_no_release_or_application_code_reads_the_flag(self):
        import subprocess

        files = subprocess.run(["git", "ls-files"], cwd=store.ROOT, capture_output=True, text=True, check=True).stdout.splitlines()
        code = [f for f in files if f.endswith((".py", ".ts", ".tsx", ".mjs", ".sh", ".yml")) and not f.startswith(("scripts/sources/", "scripts/tests/"))]
        self.assertGreater(len(code), 100)
        self.assertEqual([f for f in code if "TESSERA_BIOGRAPHY" in (store.ROOT / f).read_text(encoding="utf-8")], [])


if __name__ == "__main__":
    unittest.main()
