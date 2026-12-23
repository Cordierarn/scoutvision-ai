"""
Tests du paquet sources (phase 5G) sans réseau : transport simulé, horloge et sommeil injectés, noms fictifs.

  python3 -m unittest tests.test_sources -v        # ou : npm run test:data
"""

from __future__ import annotations

import datetime as dt
import gzip
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from sources import flags, registry
from sources.http import DailyQuota, Fetcher, QuotaExhausted, SourceError
from sources.identity import IdentityLink, IdentityMap, map_teams_by_fixtures, name_score
from sources.openfootball import map_match as of_match, reconcile
from sources.pappalardo import MixedDatasetError, PappalardoImporter, assert_not_current, map_match as wy_match
from sources.pitchapi import (PitchApiAdapter, map_lineups, map_match, map_player_stats, map_shots, season_slug,
                              with_minutes_fallback)
from sources.raw import RawZone
from sources.shadow import aggregate_b, compare, critical, spearman
from sources.wikidata import merge, parse

ROOT = Path(__file__).resolve().parents[2]
KEY = "pk_test_cle-fictive-0000"
NOW = dt.datetime(2026, 12, 9, 10, 0, tzinfo=dt.timezone.utc)


class FakeTransport:
    """File de réponses (status, headers, body) ; enregistre URL, paramètres et en-têtes reçus."""

    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def __call__(self, url, params, headers, timeout):
        self.calls.append((url, dict(params), dict(headers)))
        status, headers_out, body = self.responses.pop(0)
        if isinstance(body, Exception):
            raise body
        return status, headers_out, body if isinstance(body, bytes) else json.dumps(body).encode()


def fetcher(responses, *, raw=None, quota=None, cache_ttl=None, headers=None):
    sleeps = []
    t = FakeTransport(responses)
    f = Fetcher("pitchapi", "https://api.example.test/v1", headers=headers or {"X-API-KEY": KEY}, transport=t, raw=raw,
                quota=quota, sleep=sleeps.append, now=lambda: NOW, terms_version="2026-11-29", api_version="v1", cache_ttl=cache_ttl)
    return f, t, sleeps


class RegistryTests(unittest.TestCase):
    def test_registry_is_valid(self):
        self.assertEqual(registry.validate(registry.load()), [])

    def test_verdicts_of_the_mandate(self):
        verdicts = {s["id"]: s["verdict"] for s in registry.load()["sources"]}
        self.assertEqual(verdicts["pitchapi"], "INTEGRATE")
        for sid in ("wikidata", "openfootball", "pappalardo"):
            self.assertEqual(verdicts[sid], "PROTOTYPE")
        for sid in ("openligadb", "football-data-org", "skillcorner-open-data", "statsbomb-open-data"):
            self.assertEqual(verdicts[sid], "REFERENCE ONLY")
        for sid in ("transfermarkt", "whoscored", "fbref", "understat", "fpl", "unlicensed-repositories"):
            self.assertIn(verdicts[sid], ("REJECT", "BLOCKED"))

    def test_require_refuses_blocked_reference_and_undeclared_use(self):
        for sid in ("transfermarkt", "whoscored", "statsbomb-open-data", "fbref"):
            with self.assertRaises(registry.SourceNotAllowed):
                registry.require(sid, "current")
        with self.assertRaises(registry.SourceNotAllowed):
            registry.require("pappalardo", "current")   # historique seulement
        with self.assertRaises(registry.SourceNotAllowed):
            registry.require("openfootball", "current")  # rapprochement seulement, jamais une source affichée
        self.assertEqual(registry.require("pitchapi", "current").terms_version, "2026-11-29")

    def test_validation_catches_inconsistencies(self):
        reg = registry.load()
        bad = json.loads(json.dumps(reg))
        src = next(s for s in bad["sources"] if s["id"] == "whoscored")
        src["uses"], src["runtime"] = ["current"], True
        errors = registry.validate(bad)
        self.assertTrue(any("usage déclaré" in e for e in errors))
        self.assertTrue(any("runtime" in e for e in errors))

    def test_no_blocked_host_in_tracked_code_or_fixtures(self):
        """Aucun hôte d'une source REJECT/BLOCKED/REFERENCE ONLY dans le code, les tests ou les fixtures suivis."""
        hosts = registry.blocked_hosts()
        self.assertTrue(any(h.endswith("transfermarkt.com") for h in hosts))  # le registre nourrit bien la garde
        files = subprocess.run(["git", "ls-files"], cwd=ROOT, capture_output=True, text=True, check=True).stdout.split()
        offenders = []
        for f in files:
            if f.startswith("docs/") or f.endswith((".png", ".jpg", ".webp", ".woff2", ".pdf", ".mp4", ".ico", ".ttf")):
                continue
            path = ROOT / f
            if not path.is_file():
                continue
            text = path.read_text(encoding="utf-8", errors="ignore")
            offenders += [f"{f}: {h}" for h in hosts if h in text]
        self.assertEqual(offenders, [])


class FlagTests(unittest.TestCase):
    def test_off_by_default_and_refuses_unknown_modes(self):
        self.assertEqual(flags.mode({}), "off")
        with self.assertRaises(flags.SourcesDisabled):
            flags.require_shadow({})
        flags.require_shadow({"TESSERA_SOURCES": "shadow"})
        with self.assertRaises(ValueError):
            flags.mode({"TESSERA_SOURCES": "primary"})  # aucune bascule en phase 5G

    def test_cli_off_reads_nothing(self):
        from sources.__main__ import main

        import os
        os.environ.pop("TESSERA_SOURCES", None)
        self.assertEqual(main(["shadow", "--competition", "ENG", "--league", "l_x", "--season", "2026-27", "--api-season", "2026/2027"]), 2)

    def test_release_pipeline_never_imports_sources(self):
        """Retour arrière : la release reste produite sans ce paquet."""
        for f in ("prepare_data.py", "prepare_lab.py", "prepare_tpvi.py"):
            text = (ROOT / "scripts" / f).read_text(encoding="utf-8")
            self.assertNotIn("import sources", text)
            self.assertNotIn("from sources", text)


class HttpTests(unittest.TestCase):
    def test_429_honours_retry_after_then_succeeds(self):
        f, t, sleeps = fetcher([(429, {"retry-after": "7"}, {"error": {"code": "RATE_LIMIT_EXCEEDED"}}), (200, {}, {"data": [1]})])
        self.assertEqual(f.get_json("leagues"), {"data": [1]})
        self.assertEqual(sleeps, [7.0])
        self.assertEqual(f.stats["http_429"], 1)

    def test_5xx_and_network_errors_back_off_exponentially(self):
        f, t, sleeps = fetcher([(503, {}, b"{}"), (200, {}, TimeoutError("lent")), (200, {}, {"data": []})])
        f.get_json("leagues")
        self.assertEqual(sleeps, [1.0, 2.0])

    def test_4xx_is_not_retried_and_key_never_in_message(self):
        f, t, sleeps = fetcher([(401, {}, {"error": {"code": "INVALID_API_KEY", "message": KEY}})])
        with self.assertRaises(SourceError) as ctx:
            f.get_json("leagues", {"season": "2026/2027"})
        self.assertNotIn(KEY, str(ctx.exception))
        self.assertEqual(sleeps, [])
        self.assertEqual(t.calls[0][2]["X-API-KEY"], KEY)  # la clé part dans l'en-tête, jamais en paramètre
        self.assertNotIn(KEY, json.dumps(t.calls[0][1]))

    def test_gives_up_after_max_attempts(self):
        f, _, sleeps = fetcher([(500, {}, b"{}")] * 5)
        with self.assertRaises(SourceError):
            f.get_json("leagues")
        self.assertEqual(len(sleeps), 4)

    def test_quota_guard_stops_before_exhaustion_and_alerts(self):
        q = DailyQuota(limit=10, warn=0.5, stop=0.8)
        f, _, _ = fetcher([(200, {}, {"data": []})] * 10, quota=q)
        for _ in range(8):
            f.get_json("leagues")
        self.assertEqual(len(q.alerts), 1)
        with self.assertRaises(QuotaExhausted):
            f.get_json("leagues")
        q.charge(NOW + dt.timedelta(days=1))  # nouveau jour UTC : compteur remis à zéro
        self.assertEqual(q.used, 1)

    def test_cache_from_raw_zone_within_ttl(self):
        with tempfile.TemporaryDirectory() as d:
            raw = RawZone(Path(d))
            f, t, _ = fetcher([(200, {}, {"data": {"leagues": []}})], raw=raw, cache_ttl=3600)
            f.get_json("leagues")
            f.get_json("leagues")
            self.assertEqual(len(t.calls), 1)
            self.assertEqual(f.stats["cache_hits"], 1)


class RawZoneTests(unittest.TestCase):
    def test_immutable_hashed_and_without_secrets(self):
        with tempfile.TemporaryDirectory() as d:
            z = RawZone(Path(d))
            body = b'{"data": 1}'
            r1 = z.put("pitchapi", "leagues", {"season": "2026/2027", "api_key": KEY}, body, retrieved_at=NOW.isoformat(),
                       api_version="v1", terms_version="2026-11-29")
            r2 = z.put("pitchapi", "leagues", {"season": "2026/2027"}, body, retrieved_at=NOW.isoformat(), api_version="v1",
                       terms_version="2026-11-29")
            self.assertEqual(r1.sha256, r2.sha256)
            self.assertEqual(len(list(Path(d).rglob("*.json.gz"))), 1)
            manifest = (Path(d) / "pitchapi" / "manifest.jsonl").read_text()
            self.assertNotIn(KEY, manifest)
            self.assertEqual(z.get(r1), body)
            self.assertEqual(z.latest("pitchapi", "leagues", {"season": "2026/2027"}).source_terms_version, "2026-11-29")
            blob = next(Path(d).rglob("*.json.gz"))
            blob.write_bytes(gzip.compress(b"altere"))
            with self.assertRaises(ValueError):
                z.get(r1)


class PitchApiMappingTests(unittest.TestCase):
    def test_unfinished_match_has_no_score(self):
        m = map_match({"id": "m_1", "status": "scheduled", "season": "2026/2027", "score_home": 0, "score_away": 0,
                       "home_team": {"id": "t_a", "name": "Club Fictif"}, "away_team": {"id": "t_b", "name": "Autre Club"}}, "l_x")
        self.assertIsNone(m["home_goals"])
        self.assertEqual(m["season"], "2026-27")
        self.assertEqual(m["external_ids"], {"pitchapi": "m_1"})
        self.assertEqual(season_slug("2026"), "2026")

    def test_empty_stats_are_null_not_zero_and_fallback_is_traced(self):
        rows = map_player_stats("m_1", [
            {"player": {"id": "p_a"}, "team_id": "t_a", "stats": []},
            {"player": {"id": "p_b"}, "team_id": "t_a", "stats": [{"key": "top_stats", "stats": {
                "Minutes played": {"key": "minutes_played", "stat": {"type": "integer", "value": 90}},
                "Accurate passes": {"key": "accurate_passes", "stat": {"type": "fractionWithPercentage", "value": 40, "total": 50}}}}]},
        ])
        self.assertIsNone(rows[0]["minutes"])
        self.assertEqual(rows[1]["minutes"], 90)
        self.assertEqual((rows[1]["accurate_passes"], rows[1]["accurate_passes_total"]), (40, 50))
        out = with_minutes_fallback(rows, {"p_a": 96})
        self.assertEqual((out[0]["minutes"], out[0]["minutes_source"]), (96, "advanced"))
        self.assertEqual(out[1]["minutes_source"], "players")
        self.assertIsNone(with_minutes_fallback(rows[:1], {})[0]["minutes"])

    def test_bench_players_have_no_pitch_slot(self):
        rows = map_lineups("m_1", {"home_team": {"id": "t_a"}, "away_team": {"id": "t_b"},
                                   "home": {"starters": [{"player_id": "p_a", "position_id": 11, "pitch_x": 0.1, "pitch_y": 0.5}],
                                            "subs": [{"player_id": "p_b", "position_id": 2, "pitch_x": 0, "pitch_y": 0}]}})
        self.assertEqual((rows[0]["started"], rows[0]["pitch_x"], rows[0]["team_id"]), (True, 0.1, "t_a"))
        self.assertEqual((rows[1]["started"], rows[1]["pitch_x"]), (False, None))

    def test_shot_units_are_normalised_like_the_release(self):
        shots = map_shots("m_1", {"periods": [{"period": "FirstHalf", "shots": [
            {"id": "s_1", "player": {"id": "p_a"}, "team_id": "t_a", "x": 89.7, "y": 39.63, "expected_goals": 0.09,
             "expected_goals_on_target": None, "is_on_target": False, "minute": 5, "event_type": "Miss"}]}]})
        self.assertEqual((shots[0]["x_norm"], shots[0]["y_norm"]), (0.854, 0.583))
        self.assertIsNone(shots[0]["xgot"])

    def test_adapter_pagination_terminal_errors_and_registry_guard(self):
        f, t, _ = fetcher([
            (200, {}, {"data": {"matches": [{"id": "m_1", "status": "finished", "score_home": 2, "score_away": 1,
                                             "home_team": {"id": "t_a"}, "away_team": {"id": "t_b"}}], "next_cursor": "c2"}}),
            (200, {}, {"data": {"matches": [{"id": "m_2", "status": "finished", "score_home": 0, "score_away": 0,
                                             "home_team": {"id": "t_b"}, "away_team": {"id": "t_a"}}]}}),
            (404, {}, {"error": {"code": "ANALYTICS_UNAVAILABLE"}}),
        ])
        api = PitchApiAdapter(f)
        self.assertEqual([m["match_id"] for m in api.matches("l_x", "2026/2027")], ["m_1", "m_2"])
        self.assertEqual(t.calls[1][1]["cursor"], "c2")
        self.assertEqual(api.advanced_minutes("m_1"), {})

    def test_key_comes_from_server_environment_only(self):
        from sources import pitchapi

        with self.assertRaises(pitchapi.MissingKey):
            pitchapi.api_key({})
        self.assertEqual(pitchapi.api_key({"PITCHAPI_KEY": " x "}), "x")


class IdentityTests(unittest.TestCase):
    def test_collision_goes_to_review_and_low_is_rejected(self):
        im = IdentityMap()
        im.add(IdentityLink("player", "p_a", "wikidata", "Q1", 1.0))
        im.add(IdentityLink("player", "p_b", "wikidata", "Q1", 0.95))
        im.add(IdentityLink("player", "p_c", "wikidata", "Q2", 0.5))
        im.add(IdentityLink("player", "p_d", "wikidata", "Q3", 0.8))
        im.resolve()
        status = {ln.tessera_id: ln.status for ln in im.links}
        self.assertEqual(status, {"p_a": "review", "p_b": "review", "p_c": "rejected", "p_d": "review"})
        self.assertEqual(im.accepted("player", "wikidata"), {})

    def test_club_names(self):
        self.assertEqual(name_score("Fictif United FC", "Fictif United", club=True), 1.0)
        self.assertLess(name_score("Fictif United", "Imaginaire City", club=True), 0.75)

    def test_teams_mapped_by_fixture_votes(self):
        primary = [{"match_id": "m_1", "date": "2026-08-01", "home_team_id": "t_a", "home_team": "Fictif United",
                    "away_team_id": "t_b", "away_team": "Imaginaire City", "home_goals": 1, "away_goals": 0},
                   {"match_id": "m_2", "date": "2026-08-08", "home_team_id": "t_b", "home_team": "Imaginaire City",
                    "away_team_id": "t_a", "away_team": "Fictif United", "home_goals": 2, "away_goals": 2}]
        external = [{"date": "2026-08-01", "home": "Fictif United FC", "away": "Imaginaire City FC", "home_goals": 1, "away_goals": 0},
                    {"date": "2026-08-08", "home": "Imaginaire City FC", "away": "Fictif United FC", "home_goals": 2, "away_goals": 2}]
        im = map_teams_by_fixtures(primary, external, "openfootball")
        self.assertEqual(im.accepted("team", "openfootball"), {"t_a": "Fictif United FC", "t_b": "Imaginaire City FC"})


class OpenFootballTests(unittest.TestCase):
    PRIMARY = [{"match_id": "m_1", "date": "2026-08-01", "home_team_id": "t_a", "home_team": "Fictif United",
                "away_team_id": "t_b", "away_team": "Imaginaire City", "home_goals": 1, "away_goals": 0},
               {"match_id": "m_2", "date": "2026-08-08", "home_team_id": "t_b", "home_team": "Imaginaire City",
                "away_team_id": "t_a", "away_team": "Fictif United", "home_goals": 2, "away_goals": 2}]

    def test_both_published_score_shapes(self):
        self.assertEqual(of_match({"date": "d", "team1": "A", "team2": "B", "score": {"ft": [2, 1]}})["home_goals"], 2)
        self.assertEqual(of_match({"date": "d", "team1": "A", "team2": "B", "score": [0, 0]})["away_goals"], 0)
        self.assertIsNone(of_match({"date": "d", "team1": "A", "team2": "B"})["home_goals"])

    def test_agreement_is_ok(self):
        ext = [of_match({"date": "2026-08-01", "team1": "Fictif United FC", "team2": "Imaginaire City FC", "score": {"ft": [1, 0]}}),
               of_match({"date": "2026-08-08", "team1": "Imaginaire City FC", "team2": "Fictif United FC", "score": [2, 2]})]
        self.assertEqual(reconcile(self.PRIMARY, ext)["state"], "ok")

    def test_divergence_is_degraded_and_never_replaces_the_primary_value(self):
        primary = json.loads(json.dumps(self.PRIMARY))
        ext = [of_match({"date": "2026-08-01", "team1": "Fictif United FC", "team2": "Imaginaire City FC", "score": {"ft": [3, 0]}}),
               of_match({"date": "2026-08-09", "team1": "Imaginaire City FC", "team2": "Fictif United FC"})]
        r = reconcile(primary, ext)
        self.assertEqual(r["state"], "degraded")
        self.assertEqual(r["issue_counts"], {"score_mismatch": 1, "date_mismatch": 1, "result_missing_external": 1})
        self.assertEqual(primary, self.PRIMARY)  # aucun repli silencieux


class WikidataTests(unittest.TestCase):
    def test_parse_keeps_ambiguous_facts_out(self):
        data = {"results": {"bindings": [
            {"item": {"value": "http://www.wikidata.org/entity/Q1"}, "dob": {"value": "2000-01-02T00:00:00Z"},
             "dobRefs": {"value": "2"}, "height": {"value": "1.82"}, "clubs": {"value": "Fictif United|Imaginaire City"},
             "countries": {"value": "FRA"}},
            {"item": {"value": "http://www.wikidata.org/entity/Q2"}, "dob": {"value": "1999-01-01T00:00:00Z"}},
            {"item": {"value": "http://www.wikidata.org/entity/Q2"}, "dob": {"value": "1999-02-01T00:00:00Z"}},
        ]}}
        out = {r["qid"]: r for r in parse(data, NOW.isoformat())}
        self.assertEqual((out["Q1"]["dob"], out["Q1"]["dob_refs"], out["Q1"]["height_cm"]), ("2000-01-02", 2, 182))
        self.assertIsNone(out["Q2"]["dob"])
        self.assertTrue(out["Q2"]["dob_conflict"])

    def test_priority_rule(self):
        self.assertEqual(merge("2000-01-01", "validated", "2000-01-02", True)[0], "2000-01-01")
        self.assertIn("kept-validated", merge("2000-01-01", "validated", "2000-01-02", True)[1])
        self.assertEqual(merge("2000-01-01", "legacy", "2000-01-02", True)[0], "2000-01-02")
        self.assertEqual(merge(None, "missing", "2000-01-02", True), ("2000-01-02", None))
        self.assertEqual(merge("2000-01-01", "legacy", "2000-01-02", False), ("2000-01-01", None))  # lien non accepté


class PappalardoTests(unittest.TestCase):
    def test_records_are_historical_and_never_mixed(self):
        m = wy_match({"wyId": 1, "status": "Played", "dateutc": "2018-05-13 14:00:00", "seasonId": 181150,
                      "teamsData": {"10": {"side": "home", "score": 2}, "20": {"side": "away", "score": 1}}}, "Fictionland")
        self.assertTrue(m["historical"])
        self.assertEqual((m["home_team_id"], m["home_goals"], m["date"]), ("wy:10", 2, "2018-05-13"))
        with self.assertRaises(MixedDatasetError):
            assert_not_current([m, {"match_id": "m_1"}])
        assert_not_current([m])

    def test_import_checks_md5(self):
        with tempfile.TemporaryDirectory() as d:
            meta = {"doi": "10.0/fictif", "license": {"name": None},
                    "files": [{"name": "teams.json", "size": 2, "download_url": "https://files.example.test/1", "computed_md5": "0" * 32}]}
            f, _, _ = fetcher([(200, {}, meta)])
            imp = PappalardoImporter(f, download=lambda url: b"[]", root=Path(d), now=lambda: NOW)
            with self.assertRaises(ValueError):
                imp.import_files({"teams": 1})


class ShadowTests(unittest.TestCase):
    def _b(self):
        stats = [{"match_id": f"m_{i}", "team_id": "t_a", "player_id": "p_a", "minutes": 90, "goals": 1, "assists": 0,
                  "expected_goals": 0.4 if i == 0 else 0.0} for i in range(3)]
        stats += [{"match_id": "m_0", "team_id": "t_a", "player_id": "p_b", "minutes": 10, "goals": 0, "assists": 0},
                  {"match_id": "m_1", "team_id": "t_a", "player_id": "p_c", "minutes": None}]
        lineups = [{"match_id": f"m_{i}", "player_id": "p_a", "started": True, "pitch_x": 0.5} for i in range(3)]
        shots = [{"match_id": "m_0", "shot_id": "s_1", "player_id": "p_a", "team_id": "t_a", "xg": 0.4, "xgot": 0.5,
                  "x_norm": 0.9, "y_norm": 0.5}]
        return {"stats": stats, "lineups": lineups, "shots": shots, "matches": [], "finished": [], "known": [], "latest_finished": None}

    def test_eligibility_mirrors_the_pipeline_and_null_minutes_stay_null(self):
        agg = aggregate_b(self._b())
        self.assertTrue(agg[("p_a", "t_a")]["eligible"])
        self.assertFalse(agg[("p_b", "t_a")]["eligible"])  # 10 min < 40 % de 3 × 90
        self.assertEqual((agg[("p_c", "t_a")]["minutes"], agg[("p_c", "t_a")]["minutes_null"]), (0, 1))

    def test_compare_flags_divergences(self):
        release = {"players": [{"Player ID": "p_a", "Team ID": "t_a", "Minutes played": 270, "Goals": 3, "Assists": 0, "Starts": 3,
                                "Matches played": 3, "xG": 0.4}],
                   "shots": [{"id": "m_0_s_1", "xG": 0.4, "xGOT": 0.5, "X": 0.9, "Y": 0.5}], "generated_at": "2026-11-06", "match_ids": ["m_0"]}
        r = compare(release, self._b())
        self.assertEqual(r["critical"], [])
        self.assertEqual(r["fields"]["xg"]["within_0_005"], 1.0)  # xG du joueur : statistique du fournisseur
        release["players"][0]["Goals"] = 2
        self.assertTrue(any(c.startswith("goals") for c in compare(release, self._b())["critical"]))

    def test_spearman(self):
        self.assertEqual(spearman([1, 2, 3, 4], [10, 20, 30, 40]), 1.0)
        self.assertEqual(spearman([1, 2, 3, 4], [4, 3, 2, 1]), -1.0)
        self.assertIsNone(spearman([1, 2], [1, 2]))


class NoticeTests(unittest.TestCase):
    def test_notice_carries_attributions(self):
        text = (ROOT / "NOTICE").read_text(encoding="utf-8")
        for needle in ("10.6084/m9.figshare.c.4415000.v5", "CC BY 4.0", "Pappalardo", "Wikidata", "CC0", "openfootball", "PitchAPI"):
            self.assertIn(needle, text)


if __name__ == "__main__":
    unittest.main()
