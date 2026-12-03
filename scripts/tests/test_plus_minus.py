"""
Tests du plus-minus régularisé (scripts/plus_minus.py), sur des matchs fictifs : découpage en périodes à
composition constante, tirs retenus, effet d'un joueur retrouvé et rétrécissement des petits temps de jeu.

  python3 -m unittest tests.test_plus_minus -v        # ou : npm run test:data
"""

from __future__ import annotations

import unittest

import numpy as np
import pandas as pd

import plus_minus as pm


def one_match():
    match = pd.DataFrame([{"match_id": "m1", "home_team_id": "H", "away_team_id": "A"}])
    lineup = pd.DataFrame([{"match_id": "m1", "side": side, "role": "starter", "player_id": f"{side[0]}{i}"}
                           for side in ("home", "away") for i in range(11)]
                          + [{"match_id": "m1", "side": "home", "role": "sub", "player_id": "h11"}])
    event = pd.DataFrame([
        {"match_id": "m1", "event_type": "substitution", "period": "SecondHalf", "minute": 60, "minute_added": 0, "seq": 1,
         "team_id": "H", "player_id": "h0", "sub_in_player_id": "h11"},
        {"match_id": "m1", "event_type": "redcard", "period": "SecondHalf", "minute": 75, "minute_added": 0, "seq": 2,
         "team_id": "A", "player_id": "a3", "sub_in_player_id": None},
    ])
    shot = pd.DataFrame([
        {"match_id": "m1", "period": "FirstHalf", "situation": "RegularPlay", "is_own_goal": False, "expected_goals": 0.30,
         "minute": 10, "minute_added": 0, "team_id": "H"},
        {"match_id": "m1", "period": "SecondHalf", "situation": "Penalty", "is_own_goal": False, "expected_goals": 0.79,
         "minute": 50, "minute_added": 0, "team_id": "A"},
        {"match_id": "m1", "period": "SecondHalf", "situation": "RegularPlay", "is_own_goal": True, "expected_goals": 0.10,
         "minute": 55, "minute_added": 0, "team_id": "A"},
        {"match_id": "m1", "period": "SecondHalf", "situation": "FromCorner", "is_own_goal": False, "expected_goals": 0.20,
         "minute": 70, "minute_added": 0, "team_id": "A"},
        {"match_id": "m1", "period": "SecondHalf", "situation": "RegularPlay", "is_own_goal": False, "expected_goals": 0.50,
         "minute": 80, "minute_added": 0, "team_id": "H"},
        {"match_id": "m1", "period": "ExtraTimeFirstHalf", "situation": "RegularPlay", "is_own_goal": False, "expected_goals": 0.9,
         "minute": 95, "minute_added": 0, "team_id": "H"},
    ])
    return match, lineup, event, shot


class TestStints(unittest.TestCase):
    def test_changes_open_a_new_stint(self):
        st = pm.stints(*one_match())
        self.assertEqual(len(st), 3)
        self.assertEqual([len(h) for h in st["home"]], [11, 11, 11])
        self.assertEqual([len(a) for a in st["away"]], [11, 11, 10])
        self.assertIn("h0", st["home"].iloc[0])
        self.assertNotIn("h0", st["home"].iloc[1])
        self.assertIn("h11", st["home"].iloc[1])
        self.assertNotIn("a3", st["away"].iloc[2])
        # horloge continue : 2 min de temps additionnel par défaut en première période, 4 en seconde
        np.testing.assert_allclose(st["duration"], [62.0, 15.0, 19.0])
        self.assertAlmostEqual(float(st["duration"].sum()), 96.0)

    def test_penalties_own_goals_and_extra_time_are_excluded(self):
        st = pm.stints(*one_match())
        np.testing.assert_allclose(st["xg_home"], [0.30, 0.0, 0.50])
        np.testing.assert_allclose(st["xg_away"], [0.0, 0.20, 0.0])

    def test_incomplete_or_missing_tables(self):
        match, lineup, event, shot = one_match()
        self.assertTrue(pm.stints(match, None, event, shot).empty)
        short = lineup[~lineup["player_id"].isin(["h1", "h2", "h3"])]
        self.assertTrue(pm.stints(match, short, event, shot).empty)      # moins de 9 titulaires : match ignoré
        self.assertTrue(pm.fit(pm.stints(match, short, event, shot)).empty)
        self.assertTrue(pm.season_ratings({}).empty)


class TestFit(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        rng = np.random.default_rng(11)
        teams = {t: [f"t{t}-{i}" for i in range(14)] for t in range(8)}
        skill = {p: 0.0 for squad in teams.values() for p in squad}
        skill["t0-0"], skill["t1-0"] = 0.6, -0.6           # un joueur qui pèse en attaque, un qui coûte
        rows = []
        for rnd in range(40):
            order = rng.permutation(8)
            for h, a in zip(order[::2], order[1::2]):
                for part in range(3):
                    home = tuple(sorted(rng.choice(teams[h], size=11, replace=False)))
                    away = tuple(sorted(rng.choice(teams[a], size=11, replace=False)))
                    rate = lambda own: 1.3 + sum(skill[p] for p in own)      # noqa: E731
                    rows.append({"match_id": f"g{rnd}-{h}-{a}", "duration": 30.0, "home": home, "away": away,
                                 "xg_home": max(rng.normal(rate(home) / 3, 0.15), 0.0), "xg_away": max(rng.normal(rate(away) / 3, 0.15), 0.0)})
        cls.stints = pd.DataFrame(rows)
        cls.fit = pm.fit(cls.stints, alpha=20.0).set_index("player_id")

    def test_planted_effects_are_recovered(self):
        f = self.fit
        self.assertEqual(f["pm_off"].idxmax(), "t0-0")
        self.assertEqual(f["pm_off"].idxmin(), "t1-0")
        self.assertGreater(f.loc["t0-0", "pm_off"], 0.3)
        self.assertLess(f.loc["t1-0", "pm_off"], -0.3)
        np.testing.assert_allclose(f["pm_net"], f["pm_off"] + f["pm_def"])
        others = f.drop(index=["t0-0", "t1-0"])
        self.assertLess(others["pm_off"].abs().max(), 0.3)

    def test_minutes_and_shrinkage(self):
        minutes = self.fit["pm_minutes"]
        self.assertAlmostEqual(float(minutes.sum()), float(self.stints["duration"].sum() * 22))
        strong = pm.fit(self.stints, alpha=5000.0).set_index("player_id")
        self.assertLess(abs(strong.loc["t0-0", "pm_off"]), abs(self.fit.loc["t0-0", "pm_off"]))
        self.assertLess(strong["pm_net"].abs().max(), 0.1)

    def test_deterministic(self):
        again = pm.fit(self.stints.sample(frac=1.0, random_state=1), alpha=20.0).set_index("player_id")
        np.testing.assert_allclose(again.loc[self.fit.index, "pm_net"], self.fit["pm_net"], atol=1e-4)


if __name__ == "__main__":
    unittest.main()
