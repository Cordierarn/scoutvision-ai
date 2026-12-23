"""
Valeurs manquantes à l'écriture des données (scripts/prepare_data.py, scripts/market.py) : les deux pannes de
update-data.yml entre le 9 novembre et le 18 décembre 2026, reproduites sur des données fictives.

1. index.json : le pipeline ne calcule pas la fiabilité du RAPM d'une compétition quand trop peu de joueurs ont assez
   de minutes dans les deux moitiés de matchs (cases vides de rapm_summary.csv, relues en NaN). La valeur était
   recopiée telle quelle et write_json (allow_nan=False) refusait tout le fichier.
2. forecast.json : une cote nulle dans les matchs à venir de football-data donnait une probabilité de marché NaN
   (division par zéro), refusée de la même façon.

Une valeur manquante reste manquante : jamais remplacée par zéro, une moyenne ou une estimation.

  python3 -m unittest tests.test_prepare_missing_values -v        # ou : npm run test:data
"""

from __future__ import annotations

import io
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
import pandas as pd

import market
import prepare_data as pdata

# Trois compétitions fictives : mesurée, non mesurée (cases vides, comme dans le fichier du pipeline), hors application
SUMMARY_CSV = """league_key,seasons,stints,alpha,home_advantage_xg90,fiabilite_o,fiabilite_d,fiabilite_net,joueurs_fiabilite
AAA,"2025/2026,2026/2027",5120,3000.0,0.21,0.412,0.268,0.357,84
BBB,"2025,2026",1346,3000.0,0.22,,,,4
ZZZ,"2025/2026,2026/2027",900,1000.0,0.04,0.3,0.2,0.1,40
"""


def summary() -> pd.DataFrame:
    """Résumé relu comme en production : pd.read_csv sur le texte du rapport."""
    return pd.read_csv(io.StringIO(SUMMARY_CSV))


def competitions() -> dict:
    return {"AAA": {"key": "AAA", "name": "Ligue A", "tier": 1}, "BBB": {"key": "BBB", "name": "Ligue B", "tier": 4}}


def written(payload) -> dict:
    """Passe par write_json (JSON strict) puis relit le fichier, comme le navigateur."""
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "out.json"
        pdata.write_json(path, payload)
        return json.loads(path.read_text(encoding="utf-8"), parse_constant=lambda c: (_ for _ in ()).throw(ValueError(c)))


class RapmReliabilityIncident(unittest.TestCase):
    def test_the_source_value_is_a_numpy_nan(self):
        value = summary().set_index("league_key").loc["BBB", "fiabilite_net"]
        self.assertIsInstance(value, np.floating)
        self.assertTrue(np.isnan(value))

    def test_index_is_written_when_a_league_has_no_reliability(self):
        comps = competitions()
        pdata.add_rapm_reliability(comps, summary())
        index = written({"competitions": sorted(comps.values(), key=lambda c: c["key"])})
        self.assertEqual(index["competitions"][0]["rapmReliability"], {"off": 0.41, "def": 0.27, "net": 0.36})
        self.assertNotIn("rapmReliability", index["competitions"][1])


class RapmReliability(unittest.TestCase):
    def test_measured_values_are_rounded_as_before(self):
        comps = competitions()
        missing = pdata.add_rapm_reliability(comps, summary())
        self.assertEqual(comps["AAA"]["rapmReliability"], {"off": round(0.412, 2), "def": round(0.268, 2), "net": round(0.357, 2)})
        self.assertEqual({k: type(v) for k, v in comps["AAA"]["rapmReliability"].items()}, {"off": float, "def": float, "net": float})
        self.assertEqual(missing, ["BBB"])

    def test_a_league_outside_the_application_is_ignored(self):
        comps = competitions()
        pdata.add_rapm_reliability(comps, summary())
        self.assertEqual(sorted(comps), ["AAA", "BBB"])

    def test_a_partial_reliability_is_not_delivered(self):
        # Les trois nombres de rapmReliability sont obligatoires côté application : pas d'objet à moitié rempli
        for value in (float("nan"), float("inf"), float("-inf"), None, pd.NA, pd.NaT, np.float64("nan"), np.float32("inf"), "", "  "):
            with self.subTest(value=repr(value)):
                comps, part = competitions(), summary().astype({"fiabilite_d": object})
                part.loc[0, "fiabilite_d"] = value
                self.assertEqual(pdata.add_rapm_reliability(comps, part), ["AAA", "BBB"])
                self.assertNotIn("rapmReliability", comps["AAA"])
                written({"competitions": list(comps.values())})

    def test_an_empty_summary_changes_nothing(self):
        comps = competitions()
        self.assertEqual(pdata.add_rapm_reliability(comps, pd.DataFrame()), [])
        self.assertEqual(comps, competitions())

    def test_a_corrupted_value_stops_with_the_field_name(self):
        for value, error in (("abc", ValueError), (True, TypeError), ([0.4], TypeError), (pd.Timestamp("2026-11-09"), TypeError)):
            with self.subTest(value=repr(value)):
                part = summary().astype({"fiabilite_net": object})
                part.at[0, "fiabilite_net"] = value
                with self.assertRaisesRegex(error, "rapm_summary.csv AAA fiabilite_net"):
                    pdata.add_rapm_reliability(competitions(), part)


class FiniteOrNone(unittest.TestCase):
    def test_finite_values_are_kept_exactly(self):
        for value in (0, 0.0, -0.4361728387895798, 1e-12, 3, np.float64(0.2464457332235399), np.int64(7), np.float32(0.5), "0.41", " -1.5 "):
            with self.subTest(value=repr(value)):
                result = pdata.finite_or_none(value)
                self.assertIsInstance(result, float)
                self.assertEqual(result, float(value))

    def test_missing_values_stay_missing_and_never_become_zero(self):
        for value in (None, pd.NA, pd.NaT, float("nan"), float("inf"), float("-inf"), np.float64("nan"), np.float32("-inf"), "", "nan", "inf"):
            with self.subTest(value=repr(value)):
                self.assertIsNone(pdata.finite_or_none(value))


class StrictJson(unittest.TestCase):
    def test_a_non_finite_value_is_refused_and_located(self):
        payload = {"competitions": [{"key": "AAA"}, {"key": "BBB", "rapmReliability": {"off": 0.4, "def": float("nan"), "net": 0.3}}]}
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "index.json"
            with self.assertRaisesRegex(ValueError, r"index\.json : valeur non finie .* « competitions\[1\]\.rapmReliability\.def »"):
                pdata.write_json(path, payload)
            self.assertFalse(path.exists())          # rien d'écrit : pas de fichier tronqué ni de NaN publié

    def test_infinities_and_numpy_scalars_are_refused_too(self):
        for value in (float("inf"), float("-inf"), np.float64("nan")):
            with self.subTest(value=repr(value)), tempfile.TemporaryDirectory() as tmp:
                with self.assertRaisesRegex(ValueError, "valeur non finie"):
                    pdata.write_json(Path(tmp) / "x.json", {"a": [1.0, (2.0, value)]})

    def test_finite_payloads_are_written_unchanged(self):
        payload = {"a": [1, 2.5, -0.125, None, "texte", True], "b": {"c": 0.1 + 0.2}}
        self.assertEqual(written(payload), payload)

    def test_columnar_writes_null_for_every_kind_of_missing_value(self):
        frame = pd.DataFrame({"x": [1.23456, float("nan"), float("inf")], "y": pd.array([1, pd.NA, 3], dtype="Int64"), "z": ["a", None, "c"]})
        out = written(pdata.columnar(frame))
        self.assertEqual(out["rows"][0], [1.235, 1, "a"])
        self.assertEqual(out["rows"][1][:2], [None, None])
        self.assertEqual(out["rows"][2][0], None)


def fixtures(ref_home: float) -> pd.DataFrame:
    """Un match à venir avec cotes, au format de market._fixture_rows."""
    return pd.DataFrame({
        "competition": ["AAA"], "date": [pd.Timestamp("2026-11-28")], "home_name": ["Club A"], "away_name": ["Club B"],
        "ref_h": [ref_home], "ref_d": [3.4], "ref_a": [3.9], "best_h": [2.1], "best_d": [3.5], "best_a": [4.0],
        "avg_h": [2.0], "avg_d": [3.4], "avg_a": [3.8]})


def upcoming() -> list[dict]:
    return [{"competition": "AAA", "date": "2026-11-28", "match_id": "m_1", "home": "Club A", "away": "Club B",
             "pHome": 0.5, "pDraw": 0.27, "pAway": 0.23, "xgHome": 1.5, "xgAway": 1.1}]


MAPPING = {("AAA", "Club A"): "t_a", ("AAA", "Club B"): "t_b"}
TEAM_IDS = {"m_1": ("t_a", "t_b")}


class ZeroOddsIncident(unittest.TestCase):
    def test_forecast_is_written_when_an_upcoming_match_has_a_zero_odds(self):
        matches = upcoming()
        with np.errstate(divide="ignore", invalid="ignore"):
            covered = market.attach_odds(matches, fixtures(0.0), MAPPING, TEAM_IDS)
        forecast = written({"matches": matches})
        self.assertEqual(covered, 0)
        self.assertNotIn("market", forecast["matches"][0])
        self.assertEqual(forecast["matches"][0]["pHome"], 0.5)


class InvalidOdds(unittest.TestCase):
    def test_valid_odds_are_read_exactly_as_before(self):
        raw = pd.DataFrame({"BFEH": [2.0, 1.5], "BFED": [3.4, 4.2], "BFEA": [3.9, 7.5], "AvgH": [1.9, 1.45], "AvgD": [3.3, 4.0], "AvgA": [3.8, 7.0]})
        np.testing.assert_array_equal(market._odds(raw, "BFE", "PS", "Avg"), [[2.0, 3.4, 3.9], [1.5, 4.2, 7.5]])

    def test_a_series_with_an_invalid_odds_is_incomplete_and_the_next_one_is_used(self):
        for bad in (0.0, float("inf"), float("-inf")):
            with self.subTest(bad=bad):
                raw = pd.DataFrame({"BFEH": [bad], "BFED": [3.4], "BFEA": [3.9], "AvgH": [1.9], "AvgD": [3.3], "AvgA": [3.8]})
                np.testing.assert_array_equal(market._odds(raw, "BFE", "PS", "Avg"), [[1.9, 3.3, 3.8]])
                self.assertTrue(np.isnan(market._odds(raw, "BFE")).all())          # aucune série valide : cote absente

    def test_over_under_odds_follow_the_same_rule(self):
        raw = pd.DataFrame({"Avg>2.5": [0.0, 1.9], "Avg<2.5": [1.95, 1.95]})
        out = market._odds_ou(raw, "Avg")
        self.assertTrue(np.isnan(out[0]).all())
        np.testing.assert_array_equal(out[1], [1.9, 1.95])

    def test_every_other_value_is_read_as_before(self):
        # Seules les valeurs qui faisaient échouer l'écriture changent de traitement : à intrants identiques, les
        # évaluations déjà publiées gardent leurs chiffres, y compris sur une ligne douteuse de la source.
        raw = pd.DataFrame({"Avg>2.5": [2.6, 1.01], "Avg<2.5": [-0.25, 41.0]})
        np.testing.assert_array_equal(market._odds_ou(raw, "Avg"), [[2.6, -0.25], [1.01, 41.0]])

    def test_fair_probabilities_of_valid_odds_are_unchanged(self):
        matches = upcoming()
        self.assertEqual(market.attach_odds(matches, fixtures(2.0), MAPPING, TEAM_IDS), 1)
        expected = market.devig(np.array([[2.0, 3.4, 3.9]]))[0]
        self.assertEqual(matches[0]["market"]["fair"], [round(float(x), 3) for x in expected])
        self.assertAlmostEqual(sum(expected), 1.0, places=12)
        self.assertEqual(matches[0]["market"]["best"], [2.1, 3.5, 4.0])
        written({"matches": matches})

    def test_an_infinite_or_negative_reference_never_reaches_the_file(self):
        for bad in (float("inf"), -2.0):
            with self.subTest(bad=bad):
                matches = upcoming()
                market.attach_odds(matches, fixtures(bad), MAPPING, TEAM_IDS)
                written({"matches": matches})


if __name__ == "__main__":
    unittest.main()
