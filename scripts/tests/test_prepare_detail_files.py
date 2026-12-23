"""Fichiers de détail de prepare_data.py (réseaux de passes, compositions, cartes de chaleur) écrits dans des
processus à part : mêmes octets qu'en exécution séquentielle, mêmes conditions d'écriture, mêmes arrêts sur erreur.
Archives fabriquées, noms fictifs."""

from __future__ import annotations

import io
import json
import tarfile
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import pandas as pd


import prepare_data
from prepare_data import DetailFiles, write_detail_files


def heatmap(shift: int = 0) -> pd.DataFrame:
    rows = []
    for match in ("m1", "m2", "m3"):
        for player, team in (("p1", "t1"), ("p2", "t1"), ("p3", "t2")):
            for cell in range(4):
                rows.append({"match_id": match, "player_id": player, "team_id": team, "cell_x": (cell + shift) % 16,
                             "cell_y": (cell * 3 + shift) % 12, "actions": cell + 1 + shift})
    rows.append({"match_id": "m1", "player_id": None, "team_id": "t1", "cell_x": 0, "cell_y": 0, "actions": 9})
    return pd.DataFrame(rows)


def nodes(shift: int = 0) -> pd.DataFrame:
    rows = []
    for match in ("m1", "m2"):
        for i, (player, team) in enumerate((("p1", "t1"), ("p2", "t1"), ("p3", "t1"), ("p4", "t2"), ("p5", "t2"))):
            rows.append({"match_id": match, "team_id": team, "player_id": player, "player_name": f"Joueur {player}",
                         "avg_x": 20.0 + 7 * i + shift, "avg_y": 10.0 + 9 * i, "passes": 12 + i + shift,
                         "passes_received": 9 + i, "betweenness": 0.1 * i})
    return pd.DataFrame(rows)


def edges(shift: int = 0) -> pd.DataFrame:
    rows = []
    for match in ("m1", "m2"):
        for a, b, team, n in (("p1", "p2", "t1", 5), ("p2", "p3", "t1", 3), ("p3", "p1", "t1", 4), ("p4", "p5", "t2", 6)):
            rows.append({"match_id": match, "team_id": team, "from_player_id": a, "to_player_id": b, "passes": n + shift})
    return pd.DataFrame(rows)


def lineup(shift: int = 0, pitch_x: float | None = 0.5) -> pd.DataFrame:
    rows = []
    for match, formation in (("m1", "4-3-3"), ("m2", "4-3-3"), ("m3", "4-4-2")):
        for slot in range(1, 12):
            rows.append({"match_id": match, "team_id": "t1", "role": "starter", "formation": formation,
                         "position_id": slot, "player_id": f"p{slot + shift}", "player_name": f"Joueur {slot + shift}",
                         "pitch_x": None if pitch_x is None else round(pitch_x * slot / 11, 3),
                         "pitch_y": round(((slot * 7) % 11) / 11, 3)})
        rows.append({"match_id": match, "team_id": "t1", "role": "substitute", "formation": formation,
                     "position_id": None, "player_id": "p99", "player_name": "Joueur 99", "pitch_x": None, "pitch_y": None})
    return pd.DataFrame(rows).astype({"pitch_x": "float64", "pitch_y": "float64"})


def archive(path: Path, **tables: pd.DataFrame) -> Path:
    """Une archive tables-*.tar : une partition Parquet par table, comme celles du dépôt de données."""
    with tarfile.open(path, "w") as tar:
        for table, frame in tables.items():
            buffer = io.BytesIO()
            frame.to_parquet(buffer)
            info = tarfile.TarInfo(f"{table}/season=2031/part-0.parquet")
            info.size = buffer.getbuffer().nbytes
            buffer.seek(0)
            tar.addfile(info, buffer)
    return path


def tree(root: Path) -> dict[str, bytes]:
    return {str(p.relative_to(root)): p.read_bytes() for p in sorted(root.rglob("*")) if p.is_file()}


class DetailFilesCase(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.archives = [
            ("2031-32", "AAA", archive(self.root / "a.tar", heatmap=heatmap(), pass_network_node=nodes(),
                                       pass_network_edge=edges(), lineup=lineup())),
            ("2031-32", "BBB", archive(self.root / "b.tar", heatmap=heatmap(1), pass_network_node=nodes(2),
                                       pass_network_edge=edges(1), lineup=lineup(3))),
            ("2030-31", "AAA", archive(self.root / "c.tar", heatmap=heatmap(2), pass_network_node=nodes(1),
                                       pass_network_edge=edges(2), lineup=lineup(5))),
        ]

    def run_all(self, jobs: int, out: Path) -> list[str]:
        with DetailFiles(jobs) as details:
            for season, comp, tar_path in self.archives:
                details.submit(tar_path, out, season, comp)
            return details.wait()


class SequentialReference(DetailFilesCase):
    def test_the_three_files_are_what_the_builders_return(self):
        season, comp, tar_path = self.archives[0]
        out = self.root / "out"
        written = write_detail_files(tar_path, out, season, comp)
        self.assertEqual(written, ["networks/2031-32/AAA.json", "lineups/2031-32/AAA.json", "heatmaps/2031-32/AAA.json"])
        tables = prepare_data.read_tables(tar_path, prepare_data.DETAIL_TABLES)
        expected = {
            "networks": prepare_data.build_networks(tables["pass_network_node"], tables["pass_network_edge"]),
            "lineups": prepare_data.build_lineups(tables["lineup"]),
            "heatmaps": prepare_data.build_heatmaps(tables["heatmap"]),
        }
        for kind, payload in expected.items():
            self.assertEqual(json.loads((out / kind / season / f"{comp}.json").read_text(encoding="utf-8")),
                             json.loads(json.dumps(payload)))

    def test_a_missing_or_empty_table_writes_no_file_as_before(self):
        out = self.root / "out"
        no_edges = archive(self.root / "d.tar", heatmap=heatmap(), pass_network_node=nodes(), lineup=lineup().iloc[0:0])
        self.assertEqual(write_detail_files(no_edges, out, "2031-32", "CCC"), ["heatmaps/2031-32/CCC.json"])
        empty_edges = archive(self.root / "e.tar", pass_network_node=nodes(), pass_network_edge=edges().iloc[0:0])
        self.assertEqual(write_detail_files(empty_edges, out, "2031-32", "DDD"), [])
        self.assertEqual(sorted(tree(out)), ["heatmaps/2031-32/CCC.json"])

    def test_one_process_runs_in_place(self):
        with mock.patch("prepare_data.parallel.pool") as pool:
            written = self.run_all(1, self.root / "out")
        pool.assert_not_called()
        self.assertEqual(len(written), 9)


class Equivalence(DetailFilesCase):
    def test_separate_processes_write_the_same_bytes(self):
        sequential, parallel = self.root / "seq", self.root / "par"
        written_seq = self.run_all(1, sequential)
        written_par = self.run_all(3, parallel)
        self.assertEqual(written_par, written_seq)
        self.assertEqual(len(tree(sequential)), 9)
        self.assertEqual(tree(parallel), tree(sequential))

    def test_two_parallel_runs_write_the_same_bytes(self):
        first, second = self.root / "one", self.root / "two"
        self.run_all(4, first)
        self.run_all(2, second)
        self.assertEqual(tree(first), tree(second))


class Failures(DetailFilesCase):
    def test_a_non_finite_value_in_a_separate_process_stops_the_update(self):
        # Une case dont aucune position n'est connue : moyenne non finie, refusée par l'écriture stricte
        bad = archive(self.root / "bad.tar", lineup=lineup(pitch_x=None))
        for jobs in (1, 3):
            with self.subTest(jobs=jobs), self.assertRaises(ValueError) as caught:
                with DetailFiles(jobs) as details:
                    details.submit(self.archives[0][2], self.root / f"out{jobs}", "2031-32", "AAA")
                    details.submit(bad, self.root / f"out{jobs}", "2031-32", "ZZZ")
                    details.wait()
            self.assertIn("ZZZ.json : valeur non finie", str(caught.exception))
            self.assertFalse((self.root / f"out{jobs}" / "lineups" / "2031-32" / "ZZZ.json").exists())

    def test_the_error_names_the_archive(self):
        with self.assertRaises(FileNotFoundError) as caught:
            with DetailFiles(2) as details:
                details.submit(self.root / "absente.tar", self.root / "out", "2031-32", "YYY")
                details.wait()
        self.assertIn("Fichiers de détail de l'archive YYY 2031-32.", caught.exception.__notes__)

    def test_a_failure_is_seen_at_the_next_request(self):
        with self.assertRaises(FileNotFoundError):
            with DetailFiles(2) as details:
                details.submit(self.root / "absente.tar", self.root / "out", "2031-32", "YYY")
                details._pending[0][1].exception()   # attend la fin du premier travail
                details.submit(self.archives[0][2], self.root / "out", "2031-32", "AAA")


class Downloads(unittest.TestCase):
    """Téléchargement d'une archive de la source : essais bornés, cache jamais partiel."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.cache = Path(self.tmp.name)
        self.content = b"archive fictive"
        self.outcomes: list = []
        self.waits: list[float] = []
        listed = {"data-v2-current": {"tables-AAA-2031-32.tar": {"id": 7, "size": len(self.content), "updated_at": None}}}
        for target, value in (("CACHE_DIR", self.cache), ("_releases", listed)):
            patcher = mock.patch.object(prepare_data, target, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        patcher = mock.patch.object(prepare_data.subprocess, "run", side_effect=self.fake_gh)
        self.gh = patcher.start()
        self.addCleanup(patcher.stop)

    def fake_gh(self, command, check, stdout, env):
        outcome = self.outcomes.pop(0)
        if outcome == "error":
            raise prepare_data.subprocess.CalledProcessError(1, command)
        stdout.write(self.content[:4] if outcome == "cut" else self.content)

    def download(self) -> Path:
        with mock.patch("builtins.print"):
            return prepare_data.download("data-v2-current", "tables-AAA-2031-32.tar", len(self.content), sleep=self.waits.append)

    def test_a_passing_failure_is_tried_again(self):
        self.outcomes = ["error", "cut", "ok"]
        dest = self.download()
        self.assertEqual(dest.read_bytes(), self.content)
        self.assertEqual(self.waits, [2, 6])
        self.assertEqual([p.name for p in dest.parent.iterdir()], ["tables-AAA-2031-32.tar"])     # aucun fichier partiel

    def test_three_failures_stop_the_run_and_leave_nothing_in_the_cache(self):
        for outcomes, error in ((["error"] * 3, prepare_data.subprocess.CalledProcessError), (["cut"] * 3, OSError)):
            with self.subTest(outcomes=outcomes):
                self.outcomes, self.waits = list(outcomes), []
                with self.assertRaises(error):
                    self.download()
                self.assertEqual(self.waits, [2, 6])
                self.assertEqual(list((self.cache / "data-v2-current").iterdir()), [])

    def test_a_complete_file_in_the_cache_is_not_downloaded_again(self):
        self.outcomes = ["ok"]
        self.download()
        self.download()
        self.assertEqual(self.gh.call_count, 1)


if __name__ == "__main__":
    unittest.main()
