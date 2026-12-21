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


if __name__ == "__main__":
    unittest.main()
