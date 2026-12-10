"""
Fiabilité du RAPM écrite dans index.json (scripts/prepare_data.py) : une fiabilité non calculée par le pipeline
(trop peu de joueurs communs aux deux moitiés de matchs, NaN dans rapm_summary.csv) n'est pas remise, au lieu de
faire échouer write_json (allow_nan=False) et, avec lui, toute la mise à jour des données.

  python3 -m unittest tests.test_prepare_rapm_reliability -v        # ou : npm run test:data
"""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

import pandas as pd

import prepare_data as pdata


def summary() -> pd.DataFrame:
    """Résumé relu comme en production : une ligue mesurée, une ligue sans fiabilité (cases vides du CSV)."""
    return pd.DataFrame({
        "league_key": ["AAA", "BBB", "ZZZ"],
        "fiabilite_o": [0.412, float("nan"), 0.3],
        "fiabilite_d": [0.268, float("nan"), 0.2],
        "fiabilite_net": [0.357, float("nan"), 0.1],
        "joueurs_fiabilite": [84, 4, 40],
    })


class RapmReliability(unittest.TestCase):
    def test_measured_league_is_rounded(self):
        competitions = {"AAA": {"name": "Ligue A"}, "BBB": {"name": "Ligue B"}}
        pdata.add_rapm_reliability(competitions, summary())
        self.assertEqual(competitions["AAA"]["rapmReliability"], {"off": 0.41, "def": 0.27, "net": 0.36})

    def test_unmeasured_league_has_no_reliability(self):
        competitions = {"AAA": {"name": "Ligue A"}, "BBB": {"name": "Ligue B"}}
        pdata.add_rapm_reliability(competitions, summary())
        self.assertNotIn("rapmReliability", competitions["BBB"])

    def test_partial_reliability_is_not_delivered(self):
        competitions = {"AAA": {"name": "Ligue A"}}
        part = summary()
        part.loc[0, "fiabilite_d"] = float("nan")
        pdata.add_rapm_reliability(competitions, part)
        self.assertNotIn("rapmReliability", competitions["AAA"])

    def test_league_outside_the_app_is_ignored(self):
        competitions = {"AAA": {"name": "Ligue A"}}
        pdata.add_rapm_reliability(competitions, summary())
        self.assertEqual(sorted(competitions), ["AAA"])

    def test_index_is_written_with_an_unmeasured_league(self):
        competitions = {"AAA": {"name": "Ligue A"}, "BBB": {"name": "Ligue B"}}
        pdata.add_rapm_reliability(competitions, summary())
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "index.json"
            pdata.write_json(path, {"competitions": competitions})
            written = json.loads(path.read_text(encoding="utf-8"))
        self.assertEqual(written["competitions"]["BBB"], {"name": "Ligue B"})


if __name__ == "__main__":
    unittest.main()
