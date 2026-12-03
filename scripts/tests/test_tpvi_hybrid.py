"""
Tests de l'étude du TPVI hybride (scripts/tpvi_hybrid.py), sur le monde simulé de tests/test_tpvi.py prolongé
d'une saison et d'une note de match fictive : lignée des données, indice v1.0 intact, coupure chronologique,
note absente, comparaisons appariées, reproductibilité, gardiens et règle de décision.

  python3 -m unittest tests.test_tpvi_hybrid -v        # ou : npm run test:data
"""

from __future__ import annotations

import copy
import json
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

import tpvi
import tpvi_hybrid as hybrid
from tests import test_tpvi as base

SEASONS = ["2031-32", "2032-33", "2033-34", "2034-35"]
MATCHES = {"2031-32": 20, "2032-33": 20, "2033-34": 20, "2034-35": 6}       # la dernière saison est en cours
UNRATED = "L5"           # compétition servie sans note de match
REPS = 200


def setUpModule():
    global _SAVED
    # monde simulé réduit : les seuils de lignes sont abaissés le temps des tests
    _SAVED = (tpvi.MIN_FIT_ROWS, hybrid.MIN_PAIRS, base.SEASONS, base.MATCHES)
    tpvi.MIN_FIT_ROWS, hybrid.MIN_PAIRS, base.SEASONS, base.MATCHES = 80, 80, SEASONS, MATCHES


def tearDownModule():
    tpvi.MIN_FIT_ROWS, hybrid.MIN_PAIRS, base.SEASONS, base.MATCHES = _SAVED
    _WORLD.clear()


def add_study_columns(frames: dict, truth: pd.DataFrame, seed: int = 11, signal: float = 0.5) -> dict:
    """Ajoute à chaque match une note fictive (liée au niveau relatif du joueur), le score et les statistiques de gardien."""
    rng = np.random.default_rng(seed)
    rel = truth.set_index(["comp", "season", "player_id"])["rel"]
    rel = rel[~rel.index.duplicated()]
    hands = {p: rng.normal() for p in truth["player_id"].unique()}       # trait stable de relance des gardiens
    out = {}
    for (comp, season), pm in sorted(frames.items()):
        pm = pm.copy()
        home = truth.drop_duplicates(["season", "player_id"]).set_index(["season", "player_id"])["rel"]
        level = rel.reindex(pd.MultiIndex.from_arrays([[comp] * len(pm), [season] * len(pm), pm["player_id"]])).to_numpy(float)
        guest = home.reindex(pd.MultiIndex.from_arrays([[season] * len(pm), pm["player_id"]])).to_numpy(float)      # joueur invité : niveau de sa saison
        level = np.where(np.isfinite(level), level, np.nan_to_num(guest))
        rating = 6.8 + signal * level + rng.normal(0, 0.7, len(pm))
        rating[rng.random(len(pm)) < 0.02] = np.nan
        pm["bs_rating_title"] = np.nan if comp == UNRATED else np.clip(rating, 3.0, 10.0)
        pm["goals_for"], pm["goals_against"] = rng.poisson(1.4, len(pm)), rng.poisson(1.3, len(pm))
        gk = (pm["position_slot"] == "GK").to_numpy()
        trait = pm["player_id"].map(hands).to_numpy(float)
        pm["bs_saves"] = np.where(gk, rng.poisson(3.0, len(pm)), np.nan)
        pm["bs_goals_prevented"] = np.where(gk, rng.normal(0, 0.6, len(pm)), np.nan)            # bruit pur
        pm["bs_accurate_passes_total"] = np.where(gk, 30.0, np.nan)
        pm["bs_accurate_passes"] = np.where(gk, rng.binomial(30, 1 / (1 + np.exp(-(0.8 + 0.5 * trait)))), np.nan)
        out[(comp, season)] = pm
    return out


def study_inputs(frames: dict):
    parts = [hybrid.match_rows(pm, comp, season) for (comp, season), pm in sorted(frames.items())]
    cat = lambda key: pd.concat([p[key] for p in parts if len(p[key])], ignore_index=True)      # noqa: E731
    return cat("rating"), cat("goalkeepers"), hybrid.merge_audits([p["audit"] for p in parts])


def run_candidates(rows: pd.DataFrame, plus_minus: pd.DataFrame, ratings: pd.DataFrame) -> dict:
    rows = tpvi.assign_sets(rows).reset_index(drop=True)
    published = tpvi.compute(rows, plus_minus)
    target = tpvi.attach_target(rows[hybrid.KEYS + ["group", "tier", "minutes"]], plus_minus)
    return hybrid.candidates(published["rows"], ratings, target, {s: p["levels"]["levels"] for s, p in published["params"].items()})


_WORLD: dict = {}


def world() -> dict:
    """Monde simulé, calculé une seule fois pour tout le module."""
    if not _WORLD:
        frames, truth, plus_minus = base.simulate()
        frames = add_study_columns(frames, truth)
        rows = base.build_rows(frames, SEASONS)
        ratings, keepers, audit = study_inputs(frames)
        _WORLD.update(frames=frames, truth=truth, plus_minus=plus_minus, rows=rows, ratings=ratings, keepers=keepers, audit=audit,
                      cand=run_candidates(rows, plus_minus, ratings),
                      report=hybrid.report(rows, plus_minus, ratings, keepers, audit, reps=REPS))
    return _WORLD


class World(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        for name, value in world().items():
            setattr(cls, name, value)


class TestLineage(World):
    def test_v1_index_still_refuses_the_rating(self):
        self.assertEqual(tpvi.MODEL_VERSION, "tpvi-1.0.0")
        self.assertIn("rating", tpvi.FORBIDDEN_FRAGMENTS)
        with self.assertRaises(ValueError):
            tpvi.assert_lineage([hybrid.RATING_COLUMN])
        self.assertNotIn(hybrid.RATING_COLUMN, tpvi.TABLE_COLUMNS["player_match"])
        self.assertNotEqual(hybrid.MODEL_VERSION, tpvi.MODEL_VERSION)

    def test_study_adds_only_the_rating_the_score_and_goalkeeper_statistics(self):
        extra = set(hybrid.TABLE_COLUMNS["player_match"]) - set(tpvi.TABLE_COLUMNS["player_match"])
        self.assertEqual(extra, {hybrid.RATING_COLUMN, "goals_for", "goals_against", "bs_saves", "bs_goals_prevented",
                                 "bs_saves_inside_box", "bs_keeper_high_claim", "bs_keeper_sweeper", "bs_punches"})
        self.assertEqual(list(hybrid.TABLE_COLUMNS), ["player_match"])
        hybrid.assert_lineage(hybrid.TABLE_COLUMNS["player_match"])
        for col in hybrid.TABLE_COLUMNS["player_match"]:
            self.assertFalse(any(f in col for f in ("market", "contract", "birth", "transfermarkt", "estimated", "whoscored", "value_eur")), col)

    def test_restricted_columns_are_refused(self):
        for col in ("market_value_eur", "contract_until", "birth_date", "age_season_start", "estimated_value", "tm_player_id",
                    "analytics_source", "adv_possession_value__xt_total", "bs_goals_p90_pct_role", "whoscored_rating"):
            with self.assertRaises(ValueError, msg=col):
                hybrid.assert_lineage([col])

    def test_restricted_columns_in_the_input_change_nothing(self):
        key = ("L1", "2031-32")
        pm = self.frames[key].copy()
        rng = np.random.default_rng(1)
        pm["market_value_eur"] = rng.uniform(1e5, 9e7, len(pm))
        pm["age_season_start"] = rng.uniform(17, 38, len(pm))
        a, b = hybrid.match_rows(pm, *key), hybrid.match_rows(self.frames[key], *key)
        pd.testing.assert_frame_equal(a["rating"], b["rating"])
        pd.testing.assert_frame_equal(a["goalkeepers"], b["goalkeepers"])
        self.assertEqual(a["audit"], b["audit"])

    def test_no_dependency_on_the_transfermarkt_models(self):
        scripts = Path(hybrid.__file__).parent
        for name in ("tpvi_hybrid.py", "prepare_tpvi_hybrid.py"):
            code = (scripts / name).read_text(encoding="utf-8")
            for banned in ("import models", "from models", "estimated_value", "age_curves", "transfer_model", "market.json",
                           "read_global_refs", "player_birth", "attach_rapm", "market_value"):
                self.assertNotIn(banned, code, f"{name} : {banned}")

    def test_study_does_not_write_into_the_index_directory(self):
        code = (Path(hybrid.__file__).parent / "prepare_tpvi_hybrid.py").read_text(encoding="utf-8")
        self.assertIn('"lab" / "tpvi-hybrid"', code)
        self.assertNotIn("TPVI_DIR", code)
        self.assertNotIn("tpvi.artifacts", code)

    def test_the_index_is_not_modified_by_the_study(self):
        rows = self.rows.copy()
        before = json.dumps(tpvi.artifacts(rows, self.plus_minus, SEASONS[-1], with_validation=False), sort_keys=True)
        hybrid.report(rows, self.plus_minus, self.ratings, self.keepers, self.audit, reps=20)
        pd.testing.assert_frame_equal(rows, self.rows)
        self.assertEqual(before, json.dumps(tpvi.artifacts(rows, self.plus_minus, SEASONS[-1], with_validation=False), sort_keys=True))


class TestMatchRows(unittest.TestCase):
    def frame(self):
        dates = pd.to_datetime(["2031-08-01", "2031-08-08", "2031-08-15", "2031-08-22"], utc=True)
        return pd.DataFrame({"match_id": ["m1", "m2", "m3", "m4"], "date": dates, "team_id": "club-a", "player_id": "p1",
                             "minutes": [90, 60, 90, 30], "position_slot": "CM", "goals_for": [2, 0, 1, 1], "goals_against": [0, 1, 1, 3],
                             hybrid.RATING_COLUMN: [8.0, 6.0, np.nan, 7.0]})

    def test_minute_weighted_rating_and_halves(self):
        r = hybrid.match_rows(self.frame(), "L1", "2031-32")["rating"].iloc[0]
        self.assertEqual(r["rt_min"], 180)                                    # le match sans note ne compte pas
        self.assertAlmostEqual(r["rt_sum"] / r["rt_min"], (8 * 90 + 6 * 60 + 7 * 30) / 180)
        self.assertEqual((r["rt_min_a"], r["rt_min_b"]), (90, 90))            # matchs 1 et 3, puis 2 et 4
        self.assertAlmostEqual(r["rt_sum_b"] / r["rt_min_b"], (6 * 60 + 7 * 30) / 90)

    def test_row_order_does_not_matter(self):
        pm = self.frame()
        a, b = hybrid.match_rows(pm, "L1", "2031-32"), hybrid.match_rows(pm.iloc[::-1], "L1", "2031-32")
        pd.testing.assert_frame_equal(a["rating"], b["rating"])

    def test_audit_counts_results(self):
        audit = hybrid.match_rows(self.frame(), "L1", "2031-32")["audit"]
        self.assertEqual((audit["rows"], audit["rated"]), (4, 3))
        self.assertEqual(audit["win"][0] + audit["draw"][0] + audit["loss"][0], audit["result"][0])
        self.assertEqual(audit["result"][0], 2)                               # matchs notés d'au moins 60 minutes

    def test_goalkeeper_rows_only_for_goalkeepers(self):
        pm = self.frame()
        self.assertTrue(hybrid.match_rows(pm, "L1", "2031-32")["goalkeepers"].empty)
        pm["position_slot"] = "GK"
        pm["bs_saves"] = [3, 2, 4, 1]
        g = hybrid.match_rows(pm, "L1", "2031-32")["goalkeepers"].iloc[0]
        self.assertEqual((g["minutes"], g["g_saves"]), (270, 10))
        self.assertEqual(g["g_conceded"], 1)                                  # matchs entiers seulement : 0 puis 1


class TestHalves(World):
    def test_halves_are_the_halves_of_the_index(self):
        key = ("L1", "2031-32")
        v1 = tpvi.player_rows(self.frames[key], *key, 1).set_index(["team_id", "player_id"])
        pm = self.frames[key].copy()
        pm[hybrid.RATING_COLUMN] = 7.0                                        # tous les matchs notés
        r = hybrid.match_rows(pm, *key)["rating"].set_index(["team_id", "player_id"]).reindex(v1.index)
        np.testing.assert_allclose(r["rt_min_a"], v1["a__min_core"])
        np.testing.assert_allclose(r["rt_min_b"], v1["b__min_core"])
        np.testing.assert_allclose(r["rt_min"], v1["minutes"])


class TestCandidates(World):
    def test_only_outfield_players_are_compared(self):
        self.assertTrue(self.cand["frame"]["group"].isin(tpvi.OUTFIELD_GROUPS).all())

    def test_unrated_competition_falls_back_to_the_index(self):
        f = self.cand["frame"]
        unrated = f[(f["comp"] == UNRATED) & np.isfinite(f["xhat"])]
        self.assertGreater(len(unrated), 300)
        self.assertFalse(unrated["rated"].any())
        self.assertTrue(unrated[["B_xhat", "C_xhat", "D_xhat"]].isna().all().all())
        np.testing.assert_array_equal(unrated["Cdep_xhat"], unrated["xhat"])
        np.testing.assert_array_equal(unrated["Ddep_xhat"], unrated["xhat"])
        rated = f[f["ok"]]
        self.assertGreater(len(rated), 1500)
        self.assertTrue(np.isfinite(rated["C_xhat"]).all())

    def test_simple_hybrid_weighs_both_signals_equally(self):
        f = self.cand["frame"]
        f = f[f["ok"]]
        self.assertGreater(np.corrcoef(f["C_z"], f["zt"] + f["zr"])[0, 1], 0.999)
        self.assertEqual({tuple(v["None"]) for v in self.cand["weights"]["C"].values()}, {(0.5, 0.5)})
        self.assertTrue(((f["C_r"] > 0) & (f["C_r"] < 1)).all())

    def test_learned_weights_need_past_outcomes(self):
        weights = self.cand["weights"]["D"]
        self.assertNotIn(SEASONS[0], weights)                                 # aucune issue connue à la fin de la première saison
        self.assertIn(SEASONS[1], weights)
        f = self.cand["frame"]
        first = f[(f["season"] == SEASONS[0]) & f["ok"]]
        self.assertTrue(first["D_xhat"].isna().all())
        np.testing.assert_array_equal(first["Ddep_xhat"], first["xhat"])
        self.assertGreater(weights[SEASONS[2]]["None"][1], 0)                 # la note simulée porte du signal

    def test_learned_weights_ignore_outcomes_not_yet_known(self):
        pairs = self.cand["pairs"]
        pairs = pairs[pairs["ok"]]
        altered = pairs.copy()
        later = altered["k"] >= 1
        altered.loc[later, "y"] = -altered.loc[later, "y"] * 3 + 1
        self.assertEqual(hybrid.learned_weights(pairs, 1), hybrid.learned_weights(altered, 1))
        self.assertNotEqual(hybrid.learned_weights(pairs, 2), hybrid.learned_weights(altered, 2))

    def test_past_seasons_do_not_depend_on_later_seasons(self):
        past = SEASONS[:3]
        early = run_candidates(base.build_rows(self.frames, past), self.plus_minus[self.plus_minus["season"].isin(past)],
                               self.ratings[self.ratings["season"].isin(past)])
        cols = ["B_xhat", "C_xhat", "D_xhat", "E1_xhat", "E3_xhat", "Cdep_xhat"]
        a = early["frame"].set_index(hybrid.KEYS)[cols].sort_index()
        b = self.cand["frame"][self.cand["frame"]["season"].isin(past)].set_index(hybrid.KEYS)[cols].sort_index()
        pd.testing.assert_frame_equal(a, b)
        for name in ("D", "Dc", "E1"):
            self.assertEqual(early["weights"][name], {s: w for s, w in self.cand["weights"][name].items() if s in past})

    def test_future_ratings_do_not_change_the_past(self):
        ratings = self.ratings.copy()
        last = ratings["season"] == SEASONS[-1]
        ratings.loc[last, "rt_sum"] = ratings.loc[last, "rt_sum"] * np.random.default_rng(3).uniform(0.5, 1.5, int(last.sum()))
        other = run_candidates(self.rows, self.plus_minus, ratings)["frame"]
        f = self.cand["frame"]
        keep = (f["season"] != SEASONS[-1]).to_numpy()
        pd.testing.assert_frame_equal(other.loc[keep, ["B_xhat", "C_xhat", "D_xhat"]], f.loc[keep, ["B_xhat", "C_xhat", "D_xhat"]])
        self.assertFalse(np.allclose(other.loc[~keep, "B_xhat"].fillna(0), f.loc[~keep, "B_xhat"].fillna(0)))

    def test_pairs_join_consecutive_seasons_of_the_same_player(self):
        p = self.cand["pairs"]
        self.assertFalse(p.duplicated(["player_id", "season"]).any())
        order = {s: i for i, s in enumerate(SEASONS)}
        self.assertTrue((p["season_n"].map(order) == p["season"].map(order) + 1).all())
        self.assertNotIn(SEASONS[2], set(p["season"]))                        # la saison en cours n'a pas encore d'issue


class TestComparison(unittest.TestCase):
    def data(self, noise_a: float, noise_b: float, n: int = 3000):
        rng = np.random.default_rng(5)
        skill = rng.normal(size=n)
        return pd.DataFrame({"player_id": [f"p{i % 2000}" for i in range(n)], "y": skill + rng.normal(0, 1.5, n),
                             "A_xhat": skill + rng.normal(0, noise_a, n), "B_xhat": skill + rng.normal(0, noise_b, n)})

    def test_identical_candidates_have_no_gap(self):
        d = self.data(1.0, 1.0)
        d["B_xhat"] = d["A_xhat"]
        res = hybrid.compare(d, ["A", "B"], "identical", reps=REPS)
        self.assertEqual((res["B"]["dr"], res["B"]["dr_ci"], res["B"]["drho"]), (0.0, [0.0, 0.0], 0.0))
        self.assertEqual(res["B"]["share_not_better"], 1.0)

    def test_a_better_signal_is_detected_and_a_worse_one_is_not_hidden(self):
        better = hybrid.compare(self.data(2.0, 0.5), ["A", "B"], "better", reps=REPS)["B"]
        self.assertGreater(better["dr"], 0.1)
        self.assertGreater(better["dr_ci"][0], 0)
        worse = hybrid.compare(self.data(0.5, 2.0), ["A", "B"], "worse", reps=REPS)["B"]
        self.assertLess(worse["dr"], -0.1)
        self.assertLess(worse["dr_ci"][1], 0)                                 # un résultat négatif reste un résultat
        self.assertEqual(worse["share_not_better"], 1.0)

    def test_comparison_is_paired_and_reproducible(self):
        d = self.data(1.0, 0.8)
        d.loc[:99, "B_xhat"] = np.nan
        res = hybrid.compare(d, ["A", "B"], "paired", reps=REPS)
        self.assertEqual(res["n"], len(d) - 100)                              # mêmes lignes pour les deux candidats
        self.assertLessEqual(res["players"], res["n"])
        self.assertEqual(res, hybrid.compare(d.sample(frac=1, random_state=2), ["A", "B"], "paired", reps=REPS) | {"n": res["n"]})

    def test_too_few_rows_give_no_estimate(self):
        res = hybrid.compare(self.data(1.0, 1.0, n=60), ["A", "B"], "small", reps=REPS)
        self.assertEqual(set(res), {"n", "players"})

    def test_top_decile(self):
        y = np.arange(100.0)
        self.assertEqual(hybrid._top_decile(y, y), (1.0, 94.5))
        self.assertEqual(hybrid._top_decile(-y, y)[0], 0.0)


class TestEvaluation(World):
    def test_segments_partition_the_population(self):
        dep = self.report["evaluation"]["deployment"]
        self.assertEqual(dep["all"]["n"], dep["same_club"]["n"] + dep["changed_club"]["n"])
        self.assertEqual(dep["changed_club"]["n"], dep["changed_club_same_competition"]["n"] + dep["changed_club_and_competition"]["n"])
        self.assertEqual(set(dep), set(hybrid.SEGMENTS))
        self.assertGreater(dep["all"]["n"], self.report["evaluation"]["common"]["all"]["n"])        # la compétition sans note

    def test_every_candidate_is_compared_to_the_index(self):
        ev = self.report["evaluation"]
        self.assertEqual(set(ev["common"]["all"]) - {"n", "players"}, {"A", "B", "C"})
        self.assertEqual(set(ev["common_learned"]["all"]) - {"n", "players"}, {"A", "B", "C", "D", "Dc"})
        self.assertEqual(set(ev["context"]["all"]) - {"n", "players"}, {"C", "D", "Dc", "E1", "E2", "E3", "E4"})
        for name in ("B", "C"):
            e = ev["common"]["all"][name]
            self.assertLessEqual(e["dr_ci"][0], e["dr"])
            self.assertLessEqual(e["dr"], e["dr_ci"][1])
        self.assertNotIn("dr", ev["common"]["all"]["A"])

    def test_informative_rating_improves_the_simulated_hybrid(self):
        e = self.report["evaluation"]["common"]["all"]
        self.assertGreater(e["C"]["r"], e["A"]["r"])
        self.assertGreater(e["C"]["dr_ci"][0], 0)

    def test_noise_rating_does_not_improve_the_hybrid(self):
        frames = add_study_columns({k: v.drop(columns=[hybrid.RATING_COLUMN]) for k, v in self.frames.items()}, self.truth, signal=0.0)
        ratings, _, _ = study_inputs(frames)
        cand = run_candidates(self.rows, self.plus_minus, ratings)
        pairs = cand["pairs"]
        res = hybrid.compare(pairs, ["A", "B", "C"], "noise", reps=REPS)
        self.assertLess(abs(res["B"]["r"]), 0.1)
        self.assertLess(res["C"]["dr"], 0)
        self.assertLess(res["C"]["dr_ci"][1], 0)

    def test_calibration_and_mixed_index_are_reported(self):
        cal = self.report["evaluation"]["calibration"]
        for name in ("A", "B", "C"):
            self.assertGreater(cal["split_half"][name]["coverage_80"], 0.6)
            self.assertLess(cal["split_half"][name]["coverage_80"], 0.95)
        self.assertEqual(set(cal["next_season_inside_80"]), {"n", "A", "B", "C"})
        mixed = self.report["evaluation"]["mixed_index"]
        self.assertGreater(mixed["rows"], 1000)
        self.assertGreaterEqual(mixed["index_gap"]["p90_abs"], mixed["index_gap"]["median_abs"])


class TestAudit(World):
    def test_coverage_shows_the_unrated_competition(self):
        cov = self.report["rating"]["coverage"]
        self.assertGreater(cov["rated_share"], 0.65)
        self.assertLess(cov["rated_share"], 0.85)
        self.assertEqual(cov["by_tier"]["1"]["share"], 1.0)
        self.assertLess(cov["by_tier"]["3"]["share"], 0.6)                    # L3 notée, L5 non
        for season in SEASONS:
            self.assertEqual(cov["competitions"][season], {"total": 5, "rated": 4, "unrated": 1, "partial": 0})
        self.assertAlmostEqual(cov["match_rows"]["rated_share"], 0.8 * 0.98, delta=0.02)

    def test_audit_blocks(self):
        audit = self.report["rating"]
        self.assertEqual(audit["column"], "bs_rating_title")
        for block in ("distribution", "playing_time", "match_result", "components", "criterion_overlap", "stability", "competition_levels"):
            self.assertIn(block, audit)
        self.assertLess(abs(audit["match_result"]["rating_vs_team_goal_difference"]), 0.05)      # score simulé indépendant
        self.assertGreater(audit["components"]["rating_vs_index"]["r"], 0.2)
        self.assertGreater(audit["stability"]["split_half"]["rating"]["r"], 0.3)

    def test_decomposition(self):
        dec = self.report["decomposition"]
        self.assertTrue(dec["explained_variance"])
        self.assertTrue(all(v < 1 for v in dec["explained_variance"].values()))
        self.assertEqual(set(dec["unshrunk"]["all"]) - {"n", "players"}, {"A", "B", "C", "P", "R", "CP", "CR"})
        # toutes les lignes sauf celles d'une première saison trop mince pour apprendre des poids ; la compétition sans note comprise
        self.assertGreater(dec["distilled"]["rows_with_score"], 0.8 * dec["distilled"]["scored_rows"])
        self.assertGreater(dec["distilled"]["unrated_rows"]["all"]["next_season"]["n"], 100)


class TestGoalkeepers(World):
    def test_no_goalkeeper_index_is_produced(self):
        gk = self.report["goalkeepers"]
        self.assertEqual(set(gk["indicators"]), set(hybrid.GK_INDICATORS))
        self.assertNotIn("index", json.dumps(gk))
        self.assertGreater(gk["regular_rows"], 100)

    def test_stable_trait_is_reliable_and_noise_is_not(self):
        ind = self.report["goalkeepers"]["indicators"]
        self.assertGreater(ind["pass_accuracy"]["split_half"]["r"], 0.6)
        self.assertGreater(ind["pass_accuracy"]["next_season"]["all"]["r"], 0.5)
        self.assertLess(abs(ind["goals_prevented"]["split_half"]["r"]), 0.2)
        self.assertLess(abs(ind["goals_prevented"]["next_season"]["all"]["r"]), 0.2)

    def test_unserved_statistics_are_missing_not_zero(self):
        ind = self.report["goalkeepers"]["indicators"]
        self.assertEqual(ind["high_claims"]["coverage"], 0.0)
        self.assertIsNone(ind["high_claims"]["split_half"]["r"])


class TestSelection(World):
    def fake(self, gain=0.05, coverage=1.0):
        entry = {"dr": gain, "dr_ci": [gain - 0.01, gain + 0.01]}
        table = {seg: {"C": dict(entry)} for seg in hybrid.SEGMENTS}
        evaluation = {"common": table, "destination_team": copy.deepcopy(table), "context": {"all": {}},
                      "calibration": {"split_half": {"A": {"coverage_80": 0.78}, "C": {"coverage_80": 0.78}}, "next_season_inside_80": {"A": 0.62, "C": 0.62}}}
        audit = {"coverage": {"by_season_and_tier": {"2031-32": {"1": 1.0, "2": coverage}}}}
        return evaluation, audit

    def test_index_is_kept_while_rights_are_not_confirmed(self):
        self.assertFalse(hybrid.RIGHTS_CONFIRMED)
        res = hybrid.selection(*self.fake())
        self.assertEqual({k for k, v in res["criteria"].items() if not v}, {"provenance_cleared"})
        self.assertEqual(res["decision"], "keep_baseline")

    def test_every_criterion_is_required(self):
        saved = hybrid.RIGHTS_CONFIRMED
        hybrid.RIGHTS_CONFIRMED = True
        try:
            self.assertEqual(hybrid.selection(*self.fake())["decision"], "replace_baseline")
            self.assertEqual(hybrid.selection(*self.fake(coverage=0.6))["decision"], "keep_baseline")
            self.assertEqual(hybrid.selection(*self.fake(gain=0.01))["decision"], "keep_baseline")
            evaluation, audit = self.fake()
            evaluation["common"]["stronger_competition"]["C"] = {"dr": -0.05, "dr_ci": [-0.08, -0.02]}
            res = hybrid.selection(evaluation, audit)
            self.assertFalse(res["criteria"]["no_material_deterioration"])
            self.assertEqual(res["decision"], "keep_baseline")
            evaluation, audit = self.fake()
            evaluation["calibration"]["next_season_inside_80"]["C"] = 0.5
            self.assertFalse(hybrid.selection(evaluation, audit)["criteria"]["calibration_preserved"])
            evaluation, audit = self.fake()
            evaluation["destination_team"]["changed_club"]["C"]["dr_ci"] = [-0.01, 0.03]
            self.assertEqual(hybrid.selection(evaluation, audit)["decision"], "keep_baseline")
        finally:
            hybrid.RIGHTS_CONFIRMED = saved

    def test_simulated_world_keeps_the_index(self):
        sel = self.report["selection"]
        self.assertEqual((sel["baseline"], sel["challenger"], sel["decision"]), ("tpvi-1.0.0", "C", "keep_baseline"))
        self.assertFalse(sel["criteria"]["complete_coverage"])                # une compétition sans note
        self.assertFalse(sel["criteria"]["provenance_cleared"])


class TestReport(World):
    def test_report_is_strict_json_and_reproducible(self):
        text = json.dumps(self.report, allow_nan=False, sort_keys=True)
        again = hybrid.report(self.rows.sample(frac=1, random_state=4), self.plus_minus, self.ratings.sample(frac=1, random_state=4),
                              self.keepers, self.audit, reps=REPS)
        self.assertEqual(text, json.dumps(again, allow_nan=False, sort_keys=True))

    def test_report_holds_aggregates_only(self):
        text = json.dumps(self.report, ensure_ascii=False)
        self.assertNotIn("p-L", text)                                         # aucun identifiant de joueur
        self.assertNotIn("club-", text)
        self.assertEqual((self.report["model"], self.report["status"], self.report["baseline"]), ("tpvi-hybrid-0.1.0", "research", "tpvi-1.0.0"))
        self.assertEqual(self.report["seasons"], SEASONS)

    def test_no_market_wording_and_sources_are_declared(self):
        text = json.dumps(self.report, ensure_ascii=False).lower()
        for word in ("valeur marchande estimée", "prix du joueur", "market value", "transfer fee", "indemnité"):
            self.assertNotIn(word, text)
        sources = json.dumps(self.report["sources"], ensure_ascii=False)
        self.assertIn("bs_rating_title", sources)
        self.assertIn("non publiée", sources)
        self.assertEqual({e["source"] for e in self.report["excluded"]}, {"Transfermarkt", "WhoScored", "Wikidata"})


if __name__ == "__main__":
    unittest.main()
