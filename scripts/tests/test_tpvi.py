"""
Tests de l'indice de valeur sportive (scripts/tpvi.py), sur un monde simulé : compétitions, clubs et joueurs
fictifs, niveau vrai connu. Lignée des données, absence de dépendance à Transfermarkt, coupure historique,
reproductibilité, bornes, valeurs manquantes, identité joueur-saison, saison en cours, normalisation par poste,
statuts de qualité et cohérence des fichiers publiés.

  python3 -m unittest tests.test_tpvi -v        # ou : npm run test:data
"""

from __future__ import annotations

import json
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

import tpvi

SEASONS = ["2031-32", "2032-33", "2033-34"]
CURRENT = "2033-34"
LEVELS = {"L1": 0.0, "L2": -1.0, "L3": -2.0, "L4": -1.0, "L5": -2.0}
TIERS = {"L1": 1, "L2": 2, "L3": 3, "L4": 2, "L5": 3}
SQUAD = [("GK", "GK"), ("CB", "CB"), ("CB", "CB"), ("FB", "FB"), ("FB", "WB"), ("CM", "CM"), ("DM", "DM"),
         ("W", "W"), ("AM", "AM"), ("ST", "ST"), ("ST", "ST")]
TEAMS = 16
MATCHES = {"2031-32": 20, "2032-33": 20, "2033-34": 6}       # la dernière saison est en cours
SIGNAL = {"bs_expected_goals": 0.4, "bs_chances_created": 1.2, "bs_accurate_passes": 6.0, "bs_tackles": 2.0,
          "bs_expected_assists": 0.4, "bs_touches": 8.0, "adv_passing__progressive_passes": 3.0,
          "adv_possession_value__vaep_offensive": 0.6}
EFFECT = 0.2             # effet du niveau relatif sur le taux de chaque statistique
GUEST_MATCHES = 8        # matchs joués la même saison dans une autre compétition par un joueur sur dix


def setUpModule():
    # monde simulé réduit : le seuil de lignes pour ajuster un groupe de poste est abaissé le temps des tests
    global _MIN_FIT_ROWS
    _MIN_FIT_ROWS, tpvi.MIN_FIT_ROWS = tpvi.MIN_FIT_ROWS, 80


def tearDownModule():
    tpvi.MIN_FIT_ROWS = _MIN_FIT_ROWS


def simulate(seed: int = 7):
    """Matchs de joueurs fictifs : le taux de chaque statistique croît avec le niveau du joueur relatif à sa compétition."""
    rng = np.random.default_rng(seed)
    players = []
    for comp in LEVELS:
        for t in range(TEAMS):
            for k, (slot, role) in enumerate(SQUAD):
                players.append({"player_id": f"p-{comp}-{t}-{k}", "comp": comp, "team_id": f"club-{comp}-{t}", "slot": slot,
                                "role": role, "theta": LEVELS[comp] + rng.normal()})
    players = pd.DataFrame(players)
    frames, truth, ratings = {}, [], []
    comps = list(LEVELS)
    for s, season in enumerate(SEASONS):
        if s:      # un joueur sur six change de compétition (même niveau vrai) : les niveaux deviennent comparables
            move = rng.random(len(players)) < 1 / 6
            new = rng.choice(comps, size=len(players))
            players.loc[move, "comp"] = new[move]
            players.loc[move, "team_id"] = [f"club-{c}-{rng.integers(TEAMS)}" for c in new[move]]
        guest = rng.random(len(players)) < 0.1
        away = np.array([comps[(comps.index(c) + 1 + rng.integers(len(comps) - 1)) % len(comps)] for c in players["comp"]])
        for comp in comps:
            squad = players[players["comp"] == comp]
            visitors = players[guest & (away == comp)].assign(team_id=lambda d: [f"club-{comp}-{i % TEAMS}" for i in range(len(d))])
            n = MATCHES[season]
            rep = pd.concat([squad.loc[squad.index.repeat(n)], visitors.loc[visitors.index.repeat(min(n, GUEST_MATCHES))]], ignore_index=True)
            j = np.concatenate([np.tile(np.arange(n), len(squad)), np.tile(np.arange(min(n, GUEST_MATCHES)), len(visitors))])
            squad = pd.concat([squad, visitors], ignore_index=True)
            rel = (rep["theta"] - LEVELS[comp]).to_numpy()
            pm = pd.DataFrame({
                "match_id": [f"m-{comp}-{season}-{x}" for x in j],
                "date": pd.Timestamp(f"{2031 + s}-08-10", tz="UTC") + pd.to_timedelta(7 * j, unit="D"),
                "team_id": rep["team_id"], "player_id": rep["player_id"], "minutes": rng.choice([90, 90, 90, 70], size=len(rep)),
                "position_slot": rep["slot"], "position_role": rep["role"], "analytics_available": True,
            })
            for stat, base in SIGNAL.items():
                pm[stat] = rng.poisson(base * np.exp(EFFECT * rel) * pm["minutes"] / 90.0).astype(float)
            if comp == "L2" and s == 0:
                pm["analytics_source"] = "whoscored"      # analyse reconstruite : jamais lue
            if comp == "L3" and s == 0:
                pm["analytics_available"] = False
            frames[(comp, season)] = pm
            truth.append(squad.assign(season=season, rel=squad["theta"] - LEVELS[comp]))
            minutes = pm.groupby("player_id")["minutes"].sum()
            ratings.append(pd.DataFrame({"player_id": squad["player_id"].to_numpy(), "comp": comp, "season": season,
                                         "pm_net": 0.04 * (squad["theta"] - LEVELS[comp]).to_numpy() + rng.normal(0, 0.03, len(squad)),
                                         "pm_minutes": minutes.reindex(squad["player_id"]).to_numpy()}))
    return frames, pd.concat(truth, ignore_index=True), pd.concat(ratings, ignore_index=True)


def build_rows(frames: dict, seasons=SEASONS) -> pd.DataFrame:
    return pd.concat([tpvi.player_rows(pm, comp, season, TIERS[comp]) for (comp, season), pm in sorted(frames.items())
                      if season in seasons], ignore_index=True)


class World(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.frames, cls.truth, cls.ratings = simulate()
        cls.rows = build_rows(cls.frames)
        cls.files = tpvi.artifacts(cls.rows, cls.ratings, CURRENT)
        cls.records = pd.concat([pd.DataFrame(f["players"]["rows"], columns=f["players"]["columns"])
                                 for name, f in cls.files.items() if name[:4].isdigit()], ignore_index=True)


class TestLineage(World):
    def test_forbidden_columns_are_refused(self):
        for col in ("market_value_eur", "contract_until", "birth_date", "age_season_start", "height_cm", "preferred_foot",
                    "estimated_value", "bs_rating_title", "bs_touches_p90_pct_role", "bs_goals_p90_shrunk", "bs_goals__prior"):
            with self.assertRaises(ValueError, msg=col):
                tpvi.assert_lineage([col])

    def test_allowed_columns_carry_no_restricted_fragment(self):
        tpvi.assert_lineage(tpvi.PLAYER_MATCH_KEYS + tpvi.ALL_STATS)
        for table, cols in tpvi.TABLE_COLUMNS.items():
            self.assertIn(table, tpvi.ALLOWED_TABLES + ("player_season",))
            for col in cols:
                self.assertFalse(any(f in col for f in ("market", "contract", "birth", "transfermarkt", "rating", "estimated")), col)
        self.assertEqual(tpvi.TABLE_COLUMNS["player_season"], ("team_id", "player_id", "league_tier"))
        for stats in tpvi.FEATURE_SETS.values():
            self.assertTrue(set(stats) <= set(tpvi.ALL_STATS))

    def test_restricted_columns_in_the_input_change_nothing(self):
        key = ("L1", "2031-32")
        pm = self.frames[key].copy()
        rng = np.random.default_rng(1)
        pm["market_value_eur"] = rng.uniform(1e5, 9e7, len(pm))
        pm["age_season_start"] = rng.uniform(17, 38, len(pm))
        pm["bs_rating_title"] = rng.uniform(5, 9, len(pm))
        pd.testing.assert_frame_equal(tpvi.player_rows(pm, *key, 1), tpvi.player_rows(self.frames[key], *key, 1))

    def test_no_dependency_on_the_transfermarkt_models(self):
        scripts = Path(tpvi.__file__).parent
        for name in ("tpvi.py", "plus_minus.py", "prepare_tpvi.py"):
            code = (scripts / name).read_text(encoding="utf-8")
            for banned in ("import models", "from models", "estimated_value", "age_curves", "transfer_model", "market.json",
                           "read_global_refs", "player_birth", "attach_rapm"):
                self.assertNotIn(banned, code, f"{name} : {banned}")

    def test_external_analytics_are_never_read(self):
        key = ("L2", "2031-32")
        altered = self.frames[key].copy()
        for col in altered.columns:
            if col.startswith("adv_"):
                altered[col] = altered[col] * 50 + 3
        altered["position_role"] = "ST"
        a = tpvi.assign_sets(tpvi.player_rows(self.frames[key], *key, 2))
        b = tpvi.assign_sets(tpvi.player_rows(altered, *key, 2))
        self.assertTrue((a["set"] == "basic").all())
        self.assertTrue((a["min_adv"] == 0).all() and (a["external_share"] == 1).all())
        adv = [c for c in a.columns if "__adv_" in c]
        self.assertTrue((a[adv] == 0).all().all())
        pd.testing.assert_frame_equal(a.drop(columns=["role"]), b.drop(columns=["role"]))
        pd.testing.assert_series_equal(a["group"], b["group"])
        rec = self.records[(self.records["comp"] == "L2") & (self.records["season"] == "2031-32") & self.records["index"].notna()]
        self.assertTrue(len(rec) > 100)
        self.assertTrue(rec["flags"].map(lambda f: "external_analytics_excluded" in f and "basic_metrics" in f).all())
        self.assertTrue((rec["quality"] == "limited").all())


class TestChronology(World):
    def test_past_seasons_do_not_depend_on_later_seasons(self):
        early = tpvi.artifacts(build_rows(self.frames, SEASONS[:2]), self.ratings[self.ratings["season"].isin(SEASONS[:2])],
                               None, with_validation=False)
        for season in SEASONS[:2]:
            self.assertEqual(json.dumps(early[f"{season}.json"]["players"]), json.dumps(self.files[f"{season}.json"]["players"]))
            self.assertEqual(json.dumps(early[f"{season}.json"]["parameters"]), json.dumps(self.files[f"{season}.json"]["parameters"]))

    def test_cutoff_is_the_last_match_of_the_season(self):
        for season, year in zip(SEASONS, (2031, 2032, 2033)):
            last = (pd.Timestamp(f"{year}-08-10") + pd.Timedelta(days=7 * (MATCHES[season] - 1))).strftime("%Y-%m-%d")
            self.assertEqual(self.files[f"{season}.json"]["cutoff"], last)
            rec = self.records[self.records["season"] == season]
            self.assertTrue((rec["cutoff"] == last).all())

    def test_lagged_parameters_use_only_earlier_seasons(self):
        lagged = tpvi.compute(self.rows, self.ratings, lag=1)
        self.assertEqual(sorted(lagged["params"]), SEASONS[1:])
        only_first = tpvi.compute(self.rows[self.rows["season"] == SEASONS[0]], self.ratings)
        a, b = lagged["params"][SEASONS[1]]["weights"]["full"], only_first["params"][SEASONS[0]]["weights"]["full"]
        for g in a:
            np.testing.assert_allclose(a[g], b[g], rtol=1e-9, atol=1e-12)

    def test_current_season_is_provisional(self):
        index = {s["id"]: s for s in self.files["index.json"]["seasons"]}
        self.assertEqual([s for s in index if index[s]["provisional"]], [CURRENT])
        cur = self.records[self.records["season"] == CURRENT]
        self.assertTrue(cur["provisional"].all())
        self.assertTrue(set(cur["quality"]) <= {"provisional", "not_scored"})
        self.assertTrue(cur["flags"].map(lambda f: "provisional" in f).all())
        self.assertFalse(self.records.loc[self.records["season"] != CURRENT, "provisional"].any())
        # peu de matchs : fiabilité plus faible et intervalle plus large que la saison complète
        full = self.records[(self.records["season"] == SEASONS[1]) & self.records["index"].notna()]
        part = cur[cur["index"].notna()]
        self.assertLess(part["reliability"].mean(), full["reliability"].mean() - 0.05)
        self.assertGreater((part["high"] - part["low"]).mean(), (full["high"] - full["low"]).mean())


class TestScores(World):
    def test_reproducible_and_independent_of_row_order(self):
        again = tpvi.artifacts(build_rows(self.frames), self.ratings, CURRENT)
        self.assertEqual(json.dumps(again, sort_keys=True), json.dumps(self.files, sort_keys=True))
        shuffled = {k: pm.sample(frac=1.0, random_state=3) for k, pm in self.frames.items()}
        rows = build_rows(shuffled).sample(frac=1.0, random_state=4)
        other = tpvi.records(rows, tpvi.compute(rows, self.ratings.sample(frac=1.0, random_state=5))["rows"], CURRENT)
        merged = self.records.merge(other[["player_id", "season", "index"]], on=["player_id", "season"], suffixes=("", "_o"))
        self.assertEqual(len(merged), len(self.records))
        np.testing.assert_allclose(merged["index"].astype(float), merged["index_o"].astype(float).round(1), atol=0.11, equal_nan=True)

    def test_bounds(self):
        r = self.records[self.records["index"].notna()]
        for col in ("index", "low", "high", "performance", "league"):
            self.assertTrue(r[col].between(0, 100).all(), col)
        for col in ("reliability", "confidence"):
            self.assertTrue(r[col].between(0, 1).all(), col)
        self.assertTrue((r["low"] <= r["index"]).all() and (r["index"] <= r["high"]).all())
        np.testing.assert_allclose(tpvi.to_index([-50.0, 0.0, 1.0, 50.0]), [0.0, 60.0, 70.0, 100.0])

    def test_files_are_strict_json_without_nan(self):
        for name, payload in self.files.items():
            json.dumps(payload, allow_nan=False)
        unscored = self.records[self.records["index"].isna()]
        self.assertTrue(len(unscored) > 0)
        for col in ("low", "high", "performance", "reliability", "confidence", "level_sd"):
            self.assertTrue(unscored[col].isna().all(), col)
        self.assertTrue(unscored["reason"].notna().all())
        # un joueur non noté garde son identité, ses minutes et sa date de coupure
        self.assertTrue(unscored[["minutes", "cutoff", "comp", "team_id"]].notna().all().all())
        self.assertTrue((self.records["minutes"] > 0).all())
        self.assertTrue(self.records["potential"].isna().all())

    def test_one_record_per_player_season(self):
        self.assertFalse(self.records.duplicated(["player_id", "season"]).any())
        expected = self.rows.drop_duplicates(["player_id", "season"])
        self.assertEqual(len(self.records), len(expected))
        # un joueur dans deux compétitions la même saison : un seul enregistrement, minutes cumulées
        key = ("L1", SEASONS[1])
        guest = self.frames[("L4", SEASONS[1])]
        pid = guest["player_id"].iloc[0]
        extra = self.frames[key].head(0).copy()
        extra = pd.concat([extra, guest[guest["player_id"] == pid].assign(team_id="club-L1-0", match_id=lambda d: "x-" + d["match_id"])])
        frames = dict(self.frames)
        frames[key] = pd.concat([self.frames[key], extra], ignore_index=True)
        rows = build_rows(frames)
        rec = tpvi.records(rows, tpvi.compute(rows, self.ratings)["rows"], CURRENT)
        mine = rec[(rec["player_id"] == pid) & (rec["season"] == SEASONS[1])]
        self.assertEqual(len(mine), 1)
        self.assertEqual(int(mine["competitions"].iloc[0]), 2)
        self.assertIn("multi_competition", mine["flags"].iloc[0])
        self.assertEqual(float(mine["minutes"].iloc[0]), float(2 * guest.loc[guest["player_id"] == pid, "minutes"].sum()))

    def test_scores_are_normalised_by_position(self):
        scored = tpvi.compute(self.rows, self.ratings)["rows"]
        scored = scored[np.isfinite(scored["z"])]
        means = scored.groupby(["comp", "season", "group"])["z"].agg(["mean", "std", "size"])
        self.assertTrue((means["size"] >= tpvi.MIN_GROUP).all())
        np.testing.assert_allclose(means["mean"], 0.0, atol=1e-9)
        np.testing.assert_allclose(means["std"] * np.sqrt((means["size"] - 1) / means["size"]), 1.0, atol=1e-9)
        # un poste aux volumes très différents n'est pas avantagé : les rangs moyens par poste restent proches de 50
        perf = self.records[self.records["index"].notna()].groupby("group")["performance"].mean()
        self.assertEqual(sorted(perf.index), sorted(tpvi.OUTFIELD_GROUPS))
        self.assertTrue(perf.between(45, 55).all())

    def test_small_position_group_is_not_scored(self):
        key = ("L5", SEASONS[1])
        pm = self.frames[key]
        strikers = pm.loc[pm["position_slot"] == "ST", "player_id"].drop_duplicates()
        frames = dict(self.frames)
        frames[key] = pm[~pm["player_id"].isin(strikers.iloc[tpvi.MIN_GROUP - 1:])]
        rows = build_rows(frames)
        scored = tpvi.compute(rows, self.ratings)["rows"]
        group = scored[(scored["comp"] == "L5") & (scored["season"] == SEASONS[1]) & (scored["group"] == "ST")]
        self.assertEqual(len(group), tpvi.MIN_GROUP - 1)
        self.assertTrue(group["x"].isna().all())
        rec = tpvi.records(rows, scored, CURRENT)
        few = rec[(rec["comp"] == "L5") & (rec["season"] == SEASONS[1]) & (rec["group"] == "ST")]      # ligne principale dans L5
        self.assertTrue(0 < len(few) <= tpvi.MIN_GROUP - 1)
        self.assertTrue(few["index"].isna().all())
        self.assertEqual(set(few["reason"]), {"small_group"})

    def test_quality_flags(self):
        r = self.records
        keepers = r[r["group"] == "GK"]
        self.assertTrue(len(keepers) > 0 and keepers["index"].isna().all())
        self.assertEqual(set(keepers["reason"]), {"goalkeeper"})
        self.assertEqual(set(keepers["quality"]), {"not_scored"})
        closed = r[(r["season"] != CURRENT) & r["index"].notna()]
        self.assertEqual(set(closed["quality"]), {"ok", "limited"})
        basic = closed[closed["set"] == "basic"]
        self.assertEqual(set(zip(basic["comp"], basic["season"])), {("L2", "2031-32"), ("L3", "2031-32")})
        self.assertTrue((basic["quality"] == "limited").all())
        ok = closed[closed["quality"] == "ok"]
        self.assertTrue((ok["set"] == "full").all() and (ok["reliability"] >= tpvi.LOW_RELIABILITY).all())
        low = closed[closed["reliability"] < tpvi.LOW_RELIABILITY]
        self.assertTrue(low["flags"].map(lambda f: "low_reliability" in f).all())

    def test_missing_statistics(self):
        # une compétition sans statistiques avancées ni disposition riche : notée sur le jeu réduit ou pas du tout, jamais NaN
        key = ("L4", SEASONS[1])
        pm = self.frames[key].drop(columns=[c for c in self.frames[key] if c.startswith("adv_")] + ["bs_expected_assists"])
        pm["analytics_available"] = False
        pm.loc[pm.index[::7], "bs_tackles"] = np.nan
        frames = dict(self.frames)
        frames[key] = pm
        rows = build_rows(frames)
        sets = tpvi.assign_sets(rows)
        self.assertEqual(set(sets.loc[(sets["comp"] == "L4") & (sets["season"] == SEASONS[1]), "set"]), {"core"})
        files = tpvi.artifacts(rows, self.ratings, CURRENT, with_validation=False)
        json.dumps(files, allow_nan=False)
        rec = pd.DataFrame(files[f"{SEASONS[1]}.json"]["players"]["rows"], columns=files[f"{SEASONS[1]}.json"]["players"]["columns"])
        mine = rec[rec["comp"] == "L4"]
        self.assertTrue(((mine["index"].notna() & (mine["set"] == "core")) | mine["reason"].notna()).all())
        # un joueur sans aucune statistique servie : enregistré, non noté, motif explicite
        empty = self.frames[key].copy()
        for col in empty.columns:
            if col.startswith(("bs_", "adv_")):
                empty[col] = np.nan
        frames[key] = empty
        rows = build_rows(frames)
        rec = tpvi.records(rows, tpvi.compute(rows, self.ratings)["rows"], CURRENT)
        mine = rec[(rec["comp"] == "L4") & (rec["season"] == SEASONS[1])]
        self.assertTrue(len(mine) > 0 and mine["index"].isna().all())
        self.assertEqual(set(mine.loc[mine["group"] != "GK", "reason"]), {"no_metrics"})


class TestModel(World):
    def test_index_recovers_the_simulated_level(self):
        r = self.records[self.records["index"].notna() & (self.records["season"] == SEASONS[1])]
        truth = self.truth[self.truth["season"] == SEASONS[1]]
        m = r.merge(truth[["player_id", "theta", "rel"]], on="player_id")
        self.assertGreater(np.corrcoef(m["index"].astype(float), m["theta"])[0, 1], 0.7)
        self.assertGreater(np.corrcoef(m["performance"].astype(float), m["rel"])[0, 1], 0.5)

    def test_competition_levels_are_ordered(self):
        levels = {lv["comp"]: lv for lv in self.files[f"{SEASONS[1]}.json"]["parameters"]["levels"]}
        self.assertTrue(all(lv["ranked"] for lv in levels.values()))
        for strong, weak in (("L1", "L2"), ("L1", "L4"), ("L2", "L3"), ("L4", "L5")):
            self.assertGreater(levels[strong]["level"], levels[weak]["level"] + 0.3)
        self.assertAlmostEqual(float(np.mean([lv["level"] for lv in levels.values()])), 0.0, places=2)   # ancre : toutes, faute de référence

    def test_fit_levels_recovers_planted_gaps_and_flags_unlinked_competitions(self):
        rng = np.random.default_rng(2)
        true = {"A": 0.0, "B": -1.5, "C": -2.5}
        rows = []
        for i in range(900):
            a, b = rng.choice(list(true), size=2, replace=False)
            theta = rng.normal()
            for comp in (a, b):
                rows.append({"player_id": f"q{i}", "comp": comp, "season": "2031-32", "u": theta - true[comp] + rng.normal(0, 0.5),
                             "var_u": 0.25, "minutes": 1500.0})
        pairs = tpvi.level_links(pd.DataFrame(rows), {"2031-32": 0})
        fit = tpvi.fit_levels(pairs, {"A": 1, "B": 2, "C": 3, "D": 4}, reference=("A",))
        self.assertAlmostEqual(fit["levels"]["A"]["level"], 0.0, places=6)
        self.assertAlmostEqual(fit["levels"]["B"]["level"], -1.5, delta=0.15)
        self.assertAlmostEqual(fit["levels"]["C"]["level"], -2.5, delta=0.15)
        self.assertLess(fit["levels"]["B"]["se"], 0.2)
        self.assertGreaterEqual(fit["levels"]["D"]["se"], tpvi.MAX_LEVEL_SE)      # aucune paire, aucun voisin de niveau : non classée

    def test_noise_constant(self):
        rng = np.random.default_rng(3)
        n, nu = 20000, 500.0
        ma, mb = rng.uniform(300, 1500, n), rng.uniform(300, 1500, n)
        theta = rng.normal(0, 0.8, n)
        a, b = theta + rng.normal(0, np.sqrt(nu / ma)), theta + rng.normal(0, np.sqrt(nu / mb))
        self.assertAlmostEqual(tpvi.noise_constant(a, b, ma, mb), nu, delta=25)
        self.assertTrue(np.isnan(tpvi.noise_constant(a[:10], b[:10], ma[:10], mb[:10])))

    def test_weights_are_fitted_between_team_mates(self):
        # une statistique qui ne reflète que la force de l'équipe ne reçoit aucun poids
        rng = np.random.default_rng(4)
        n, teams = 3000, 150
        team = rng.integers(teams, size=n)
        strength = rng.normal(size=teams)[team]
        skill = rng.normal(size=n)
        z = np.column_stack([skill + rng.normal(0, 0.5, n), strength + rng.normal(0, 0.1, n)])
        target = skill + 2.0 * strength + rng.normal(0, 0.5, n)
        within = tpvi.fit_weights(z, target, np.ones(n), team, team % tpvi.CV_FOLDS, within_team=True)["weights"]
        raw = tpvi.fit_weights(z, target, np.ones(n), team, team % tpvi.CV_FOLDS, within_team=False)["weights"]
        self.assertLess(abs(within[1]), 0.25 * abs(within[0]))
        self.assertGreater(abs(raw[1]), abs(raw[0]))


class TestArtifacts(World):
    def test_index_matches_season_files(self):
        index = self.files["index.json"]
        self.assertEqual(index["model"], tpvi.MODEL_VERSION)
        self.assertEqual([s["id"] for s in index["seasons"]], SEASONS)
        self.assertEqual(sorted(self.files), sorted([f"{s}.json" for s in SEASONS] + ["index.json", "validation.json"]))
        for s in index["seasons"]:
            payload = self.files[s["file"]]
            rec = pd.DataFrame(payload["players"]["rows"], columns=payload["players"]["columns"])
            self.assertEqual(payload["players"]["columns"], list(tpvi.RECORD_COLUMNS))
            self.assertEqual((payload["season"], payload["model"], payload["provisional"]), (s["id"], tpvi.MODEL_VERSION, s["provisional"]))
            self.assertEqual(len(rec), s["players"])
            self.assertEqual(int(rec["index"].notna().sum()), s["scored"])
            self.assertEqual(sum(s["quality"].values()), s["players"])
            self.assertEqual(sum(s["not_scored"].values()), s["players"] - s["scored"])
            self.assertTrue((rec["model"] == tpvi.MODEL_VERSION).all() and (rec["season"] == s["id"]).all())
            for name, groups in payload["parameters"]["weights"].items():
                for weights in groups.values():
                    self.assertEqual(list(weights), list(tpvi.FEATURE_SETS[name]))
        sources = json.dumps(index["sources"])
        self.assertNotIn("Transfermarkt", sources)
        self.assertEqual({e["source"] for e in index["excluded"]} >= {"Transfermarkt", "WhoScored"}, True)

    def test_no_market_wording(self):
        text = json.dumps({k: v for k, v in self.files.items() if k != "index.json"}, ensure_ascii=False)
        for word in ("€", "eur", "market", "price", "prix"):
            self.assertNotIn(word, text.lower())
        self.assertIn("Ni une valeur marchande", self.files["index.json"]["description"])

    def test_validation_report(self):
        v = self.files["validation.json"]
        self.assertEqual(v["model"], tpvi.MODEL_VERSION)
        for block in ("concurrent", "predictive", "stability", "calibration", "levels", "missing_data", "historical_consistency"):
            self.assertIn(block, v)
        self.assertEqual(set(v["predictive"]["all"]), {"tpvi", "playing_time", "vaep", "xg_xa", "goals_assists"})
        self.assertGreater(v["concurrent"]["overall"]["tpvi"]["all"]["r"], 0.3)
        cov = v["calibration"]["split_half"]["all"]
        self.assertTrue(0.7 <= cov["coverage_80"] <= 0.9, cov)
        self.assertGreater(v["levels"]["estimated_levels"]["r"], v["levels"]["no_adjustment"]["r"])
        self.assertEqual(v["historical_consistency"][SEASONS[-1]]["r"], 1.0)


if __name__ == "__main__":
    unittest.main()
