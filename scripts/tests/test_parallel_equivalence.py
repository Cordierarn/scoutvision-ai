"""
Travaux indépendants répartis entre processus (scripts/parallel.py) et recherche de prévisions dans plusieurs
processus : mêmes prédictions, mêmes rapports et mêmes replays qu'en exécution séquentielle
(scripts/backtest/run_models.py, season_replay.py). Championnat fictif.

  python3 -m unittest tests.test_parallel_equivalence -v        # ou : npm run test:data
"""

from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import pandas as pd

import parallel
from backtest import predictions, run_models, season_replay as sr, walk_forward
from forecast_models import elo, frequency
from .test_forecast_models import big_fixture

SEASON = "2024-25"


def without_durations(report: dict) -> dict:
    return {key: {k: v for k, v in entry.items() if not k.endswith("Seconds")} for key, entry in report.items()}


class WalkForwards(unittest.TestCase):
    """run_phase : un walk-forward par modèle, écritures dans l'ordre des candidats."""

    @classmethod
    def setUpClass(cls):
        cls.dataset, _ = big_fixture(seed=3, teams=12, seasons=3)

    def models(self) -> list:
        grid = elo.ELO_GRID[0]
        return [("league_frequency", frequency.LeagueFrequency(min_matches=20), None),
                ("home_advantage", frequency.HomeAdvantage(), None), ("elo", elo.Elo(**grid), grid)]

    def run_phase(self, jobs: int, out: Path) -> tuple[dict, pd.DataFrame, list[dict]]:
        with mock.patch.object(run_models, "OUT", out), mock.patch.object(run_models, "PRED_DIR", out / "predictions"), \
                mock.patch("builtins.print"):
            report = run_models.run_phase(self.dataset, "h", self.models(), [SEASON], {}, quick=False, jobs=jobs)
        written = predictions.read(out / "predictions" / f"{SEASON}.parquet")
        registry = json.loads((out / "forecast_registry.json").read_text(encoding="utf-8"))["entries"]
        return report, written, [{k: v for k, v in entry.items() if k != "date"} for entry in registry]

    def test_separate_processes_give_the_same_predictions_reports_and_registry(self):
        with tempfile.TemporaryDirectory() as tmp:
            one, preds_one, registry_one = self.run_phase(1, Path(tmp) / "one")
            three, preds_three, registry_three = self.run_phase(3, Path(tmp) / "three")
        self.assertEqual(list(three), list(one))                                   # même ordre des candidats
        self.assertEqual(len(one), 3)
        self.assertEqual(without_durations(three), without_durations(one))         # dont le hash des prédictions
        self.assertTrue(all(entry["predictionHash"][SEASON] for entry in one.values()))
        self.assertEqual(predictions.logical_hash(preds_three), predictions.logical_hash(preds_one))
        self.assertEqual(preds_three["model_id"].tolist(), preds_one["model_id"].tolist())   # même ordre d'écriture
        self.assertEqual(registry_three, registry_one)

    def test_an_error_in_one_walk_forward_comes_back_as_it_is(self):
        # Jeu sans colonne « season » : la jointure des prédictions échoue, dans le processus qui l'exécute
        broken = self.dataset.drop(columns=["season"])
        tasks = [(model, pd.Timestamp("2024-08-01"), pd.Timestamp("2024-09-01"), "h", None, {}) for _, model, _ in self.models()]
        for jobs in (1, 3):
            with self.subTest(jobs=jobs), self.assertRaises(KeyError):
                list(parallel.ordered(run_models._walk, tasks, jobs, initializer=run_models._set_dataset, initargs=(broken,)))


class SeasonReplays(unittest.TestCase):
    """replay_season : une compétition × saison par tâche, résultats repris dans l'ordre des tâches."""

    @classmethod
    def setUpClass(cls):
        dataset, _ = big_fixture(seed=5, teams=20, seasons=3)
        # Format d'un championnat connu du registre des règles (20 équipes, aller-retour) ; équipes fictives
        cls.dataset = dataset.assign(competition=dataset["competition"].replace({"AAA": "ENG"}))
        cls.tmp = tempfile.TemporaryDirectory()
        cls.addClassCleanup(cls.tmp.cleanup)
        cls.pred_dir = Path(cls.tmp.name) / "predictions"
        start, end = run_models.season_bounds(cls.dataset, [SEASON])
        pred, _ = walk_forward.run(frequency.HomeAdvantage(), cls.dataset, start, end, "h")
        predictions.write(cls.pred_dir / f"{SEASON}.parquet", pred, overwrite=True)

    def replays(self, jobs: int) -> list[tuple[list[dict], list[dict], list[str]]]:
        shared = (self.dataset, {}, None, ["home_advantage", sr.MARKET], None, False, 300, 7, self.pred_dir)
        tasks = [("ENG", SEASON), ("ENG", "2023-24"), ("ESP", SEASON)]
        return list(parallel.ordered(sr.replay_season, tasks, jobs, initializer=sr._set_shared, initargs=shared))

    @staticmethod
    def comparable(results: list) -> list:
        return [([{k: v for k, v in r.items() if k != "seconds"} for r in replays], impact,
                 [line.rsplit(" (", 1)[0] for line in lines]) for replays, impact, lines in results]

    def test_separate_processes_give_the_same_replays_in_the_same_order(self):
        one, three = self.replays(1), self.replays(3)
        self.assertEqual(self.comparable(three), self.comparable(one))
        statuses = [[r["status"] for r in replays] for replays, _, _ in one]
        self.assertEqual(statuses[0], ["ok"] * 4 + ["no_predictions"] * 4)        # modèle simulé, marché sans cotes
        self.assertEqual(statuses[1], ["no_predictions"] * 8)                    # saison sans prédictions
        self.assertEqual(statuses[2], ["no_data"])                               # compétition absente du jeu
        self.assertEqual([r["resultHash"] for r in three[0][0]], [r["resultHash"] for r in one[0][0]])
        self.assertEqual(len(one[0][1]), 1)                                       # impact de la politique de buts, au point q50


def square(n: int) -> int:
    if n < 0:
        raise ValueError(f"valeur refusée : {n}")
    return n * n


_offset = 0


def set_offset(value: int) -> None:
    global _offset
    _offset = value


def shifted(n: int) -> int:
    return n + _offset


class Ordered(unittest.TestCase):
    def test_results_keep_the_order_of_the_tasks_whatever_the_processes(self):
        tasks = list(range(12))
        expected = [n * n for n in tasks]
        for jobs in (1, 2, 4):
            with self.subTest(jobs=jobs):
                self.assertEqual(list(parallel.ordered(square, tasks, jobs)), expected)

    def test_one_job_or_one_task_stays_in_this_process(self):
        with mock.patch("parallel.pool") as pool:
            self.assertEqual(list(parallel.ordered(square, [3, 4], 1)), [9, 16])
            self.assertEqual(list(parallel.ordered(square, [5], 4)), [25])
        pool.assert_not_called()

    def test_the_initializer_runs_in_every_process(self):
        for jobs in (1, 3):
            with self.subTest(jobs=jobs):
                self.assertEqual(list(parallel.ordered(shifted, [1, 2, 3], jobs, initializer=set_offset, initargs=(10,))),
                                 [11, 12, 13])
        set_offset(0)

    def test_an_error_comes_back_as_it_is(self):
        for jobs in (1, 3):
            with self.subTest(jobs=jobs), self.assertRaises(ValueError) as caught:
                list(parallel.ordered(square, [1, -2, 3], jobs))
            self.assertEqual(str(caught.exception), "valeur refusée : -2")


class Jobs(unittest.TestCase):
    def test_one_process_per_core_four_at_most(self):
        for cores, expected in ((1, 1), (2, 2), (4, 4), (16, 4), (None, 1)):
            with self.subTest(cores=cores), mock.patch.dict(os.environ), mock.patch("parallel.os.cpu_count", return_value=cores):
                os.environ.pop("SCOUTVISION_JOBS", None)
                self.assertEqual(parallel.default_jobs(), expected)

    def test_the_environment_sets_the_number(self):
        for asked, expected in (("1", 1), ("6", 6), ("0", 1), (" 2 ", 2)):
            with self.subTest(asked=asked), mock.patch.dict(os.environ, {"SCOUTVISION_JOBS": asked}):
                self.assertEqual(parallel.default_jobs(), expected)


if __name__ == "__main__":
    unittest.main()
