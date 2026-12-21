"""
Validation et publication de l'archive de données (scripts/release.py), sur un jeu fictif et une release simulée.

  python3 -m unittest tests.test_release -v        # ou : npm run test:data
"""

from __future__ import annotations

import json
import os
import tarfile
import tempfile
import unittest
from unittest import mock
from datetime import datetime, timezone
from pathlib import Path

import release as rel

NOW = datetime(2026, 12, 21, 12, 0, tzinfo=timezone.utc)           # horloge figée : aucun test ne lit la date du jour
PLAYER_COLUMNS = ["Player ID", "Player", "Team ID", "Team", "Competition", "Season", "Position", "Matches played", "Minutes played", "RAPM net"]
TEAM_COLUMNS = ["team_id", "team", "competition", "season", "Matches"]


def write(path: Path, payload, raw: str | None = None) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(raw if raw is not None else json.dumps(payload), encoding="utf-8")


def make_data(root: Path, generated: str = "2026-12-21T10:00:00+00:00", players: int = 40, matches: int = 12,
              competitions: tuple[str, ...] = ("AAA", "BBB"), reliability: bool = True) -> Path:
    """Jeu fictif : deux saisons, deux compétitions, joueurs et équipes au format colonnes / lignes."""
    comps = []
    for i, key in enumerate(competitions):
        comp = {"key": key, "name": f"Ligue {key}", "tier": i + 1, "country": key, "type": "league", "seasons": ["2025-26", "2026-27"]}
        if reliability and i == 0:
            comp["rapmReliability"] = {"off": 0.41, "def": 0.27, "net": 0.36}
        comps.append(comp)
    seasons = []
    for season in ("2025-26", "2026-27"):
        rows = [[f"p_{n}", f"Joueur {n}", f"t_{n % 4}", f"Club {n % 4}", competitions[n % len(competitions)], season, "CM", 10, 900.0,
                 0.01 * n if n % 2 else None] for n in range(players)]
        teams = [[f"t_{n}", f"Club {n}", competitions[n % len(competitions)], season, matches] for n in range(4)]
        write(root / "players" / f"{season}.json", {"columns": PLAYER_COLUMNS, "rows": rows})
        write(root / "teams" / f"{season}.json", {"columns": TEAM_COLUMNS, "rows": teams})
        write(root / "shots" / season / f"{competitions[0]}.json", {"columns": ["id", "xG"], "rows": [["s_1", 0.12]]})
        seasons.append({"id": season, "players": players, "teams": 4, "competitions": sorted(competitions)})
    write(root / "forecast.json", {"matches": [{"date": "2026-12-22", "match_id": "m_1"}]})
    write(root / "index.json", {"generatedAt": generated, "source": "Exemple/depot", "hasMarketValues": False,
                                "seasons": seasons, "competitions": comps, "models": {}})
    return root


def build_info(collected: str = "2026-12-18T15:17:00Z", through: str = "2026-12-20") -> dict:
    return {"pipelineSha": "abc123", "collectedAt": collected, "sources": {"data-v2-current": {"assets": 2, "updatedAt": collected}},
            "lastMatchByCompetition": {"AAA": through, "BBB": min(through, "2026-12-19")}, "matches": 1000}


class Validation(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        previous_dir = make_data(self.root / "previous", generated="2026-11-06T17:54:18+00:00", matches=8)
        self.previous = rel.build_manifest(previous_dir, build_info("2026-11-05T08:36:00Z", "2026-11-05"), now=NOW)

    def check(self, data: Path, info: dict | None = "default", previous="default") -> dict:
        manifest = rel.build_manifest(data, build_info() if info == "default" else info, now=NOW)
        return rel.compare(manifest, self.previous if previous == "default" else previous, now=NOW)["validation"]

    def test_a_fresh_complete_build_is_ready(self):
        validation = self.check(make_data(self.root / "new"))
        self.assertEqual(validation["status"], rel.READY, validation)
        self.assertTrue(any("matchs joués par les équipes 32 → 48" in note for note in validation["notes"]))

    def test_manifest_keeps_the_four_dates_apart(self):
        manifest = rel.build_manifest(make_data(self.root / "new"), build_info(), now=NOW)
        self.assertEqual(manifest["dates"], {"collectedAt": "2026-12-18T15:17:00Z", "dataThrough": "2026-12-20",
                                             "generatedAt": "2026-12-21T10:00:00+00:00", "validatedAt": "2026-12-21T12:00:00+00:00", "publishedAt": None})
        self.assertEqual(manifest["releaseId"], "data-20261221T100000Z")
        self.assertEqual(manifest["files"]["count"], 8)
        self.assertEqual(len(manifest["files"]["entries"]["index.json"]["sha256"]), 64)
        self.assertEqual(manifest["rapm"], {"competitionsWithReliability": 1, "competitionsWithoutReliability": ["BBB"]})
        self.assertEqual(manifest["seasons"][1]["playersWithRapm"], 20)

    def test_a_missing_rapm_reliability_is_a_note_not_a_defect(self):
        validation = self.check(make_data(self.root / "new", reliability=False))
        self.assertEqual(validation["status"], rel.READY)
        self.assertIn("RAPM : fiabilité calculée pour 0 compétition(s), absente pour 2", validation["notes"])

    def test_a_nan_token_in_any_file_blocks(self):
        for token in ("NaN", "Infinity", "-Infinity"):
            with self.subTest(token=token):
                data = make_data(self.root / f"nan{token}")
                write(data / "shots" / "2026-27" / "AAA.json", None, raw='{"columns":["id","xG"],"rows":[["s_1",%s]]}' % token)
                validation = self.check(data)
                self.assertEqual(validation["status"], rel.BLOCKED)
                self.assertTrue(any("shots/2026-27/AAA.json : JSON invalide" in e for e in validation["blocking"]))

    def test_truncated_empty_or_unexpected_files_block(self):
        data = make_data(self.root / "broken")
        write(data / "teams" / "2026-27.json", None, raw='{"columns":["team_id"],"rows":[["t_1"')
        write(data / "shots" / "2025-26" / "AAA.json", None, raw="")
        write(data / "notes.txt", None, raw="x")
        blocking = " | ".join(self.check(data)["blocking"])
        for expected in ("teams/2026-27.json : JSON invalide", "shots/2025-26/AAA.json : fichier vide", "notes.txt : fichier inattendu"):
            self.assertIn(expected, blocking)

    def test_schema_and_coherence_defects_block(self):
        cases = {
            "colonne absente": lambda p: p["columns"].remove("Minutes played") or [r.pop(8) for r in p["rows"]],
            "ligne de mauvaise longueur": lambda p: p["rows"][0].append("x"),
            "doublon": lambda p: p["rows"].__setitem__(1, list(p["rows"][0])),
            "minutes négatives": lambda p: p["rows"][0].__setitem__(8, -5.0),
            "identifiant absent": lambda p: p["rows"][0].__setitem__(0, None),
            "compétition inconnue": lambda p: p["rows"][0].__setitem__(4, "ZZZ"),
        }
        for name, mutate in cases.items():
            with self.subTest(case=name):
                data = make_data(self.root / name.replace(" ", "_"))
                path = data / "players" / "2026-27.json"
                payload = json.loads(path.read_text(encoding="utf-8"))
                mutate(payload)
                write(path, payload)
                self.assertEqual(self.check(data)["status"], rel.BLOCKED)

    def test_a_row_count_different_from_the_index_blocks(self):
        data = make_data(self.root / "count")
        index = json.loads((data / "index.json").read_text(encoding="utf-8"))
        index["seasons"][1]["players"] = 41
        write(data / "index.json", index)
        self.assertTrue(any("40 lignes pour 41 annoncées" in e for e in self.check(data)["blocking"]))

    def test_a_half_filled_rapm_reliability_blocks(self):
        data = make_data(self.root / "rapm")
        index = json.loads((data / "index.json").read_text(encoding="utf-8"))
        index["competitions"][0]["rapmReliability"]["def"] = None
        write(data / "index.json", index)
        self.assertTrue(any("rapmReliability de AAA incomplète" in e for e in self.check(data)["blocking"]))

    def test_a_lost_competition_or_a_large_drop_blocks(self):
        lost = self.check(make_data(self.root / "lost", competitions=("AAA",)))
        self.assertTrue(any("compétition(s) disparue(s) : BBB" in e for e in lost["blocking"]))
        drop = self.check(make_data(self.root / "drop", players=30))
        self.assertTrue(any("saison 2026-27 : players 40 → 30" in e for e in drop["blocking"]))
        self.assertTrue(any("saison 2025-26 : players 40 → 30" in e for e in drop["blocking"]))

    def test_a_small_drop_of_the_current_season_is_reported_not_blocked(self):
        data = make_data(self.root / "small")
        for season, players in (("2025-26", 40), ("2026-27", 38)):
            path = data / "players" / f"{season}.json"
            payload = json.loads(path.read_text(encoding="utf-8"))
            payload["rows"] = payload["rows"][:players]
            write(path, payload)
        index = json.loads((data / "index.json").read_text(encoding="utf-8"))
        index["seasons"][1]["players"] = 38
        write(data / "index.json", index)
        validation = self.check(data)
        self.assertEqual(validation["status"], rel.READY, validation)
        self.assertTrue(any("players 40 → 38" in n for n in validation["notes"]))

    def test_an_old_generation_is_never_published_as_new(self):
        # Le cas observé en production : une archive réenvoyée le 8 décembre portait encore la génération du 6 novembre
        stale = self.check(make_data(self.root / "stale", generated="2026-11-06T17:54:18+00:00"))
        self.assertEqual(stale["status"], rel.BLOCKED)
        self.assertTrue(any("plus de 24 h" in e for e in stale["blocking"]))
        self.assertTrue(any("pas plus récente que l'archive en ligne" in e for e in stale["blocking"]))

    def test_source_freshness_is_judged_on_source_dates_not_on_the_publication(self):
        late = self.check(make_data(self.root / "late"), info=build_info(collected="2026-12-08T15:00:00Z"))
        self.assertEqual(late["status"], rel.DEGRADED)
        self.assertTrue(any("dernière collecte de la source le 2026-12-08" in e for e in late["degraded"]))
        old = self.check(make_data(self.root / "old"), info=build_info(through="2026-12-01"))
        self.assertTrue(any("dernier match joué le 2026-12-01" in e for e in old["degraded"]))
        unknown = self.check(make_data(self.root / "unknown"), info=None)
        self.assertTrue(any("fraîcheur non démontrée" in e for e in unknown["degraded"]))

    def test_data_going_backwards_blocks_and_no_new_match_degrades(self):
        backwards = self.check(make_data(self.root / "back", matches=6))
        self.assertTrue(any("matchs joués par les équipes 32 → 24, en baisse" in e for e in backwards["blocking"]))
        older = self.check(make_data(self.root / "older"), info=build_info(collected="2026-12-18T15:17:00Z", through="2026-11-01"))
        self.assertTrue(any("plus ancien que dans l'archive en ligne" in e for e in older["blocking"]))
        same = self.check(make_data(self.root / "same", matches=8))
        self.assertEqual(same["status"], rel.DEGRADED)
        self.assertTrue(any("aucun match de plus" in e for e in same["degraded"]))

    def test_stale_forecasts_of_the_source_degrade(self):
        data = make_data(self.root / "forecast")
        write(data / "forecast.json", {"matches": [{"date": "2026-11-20", "match_id": "m_1"}]})
        validation = self.check(data)
        self.assertEqual(validation["status"], rel.DEGRADED)
        self.assertTrue(any("pronostics : premier match le 2026-11-20" in e for e in validation["degraded"]))

    def test_a_competition_in_its_break_is_listed_without_changing_the_state(self):
        info = build_info()
        info["lastMatchByCompetition"]["BBB"] = "2026-10-20"
        validation = self.check(make_data(self.root / "break"), info=info)
        self.assertEqual(validation["status"], rel.READY)
        self.assertTrue(any("sans match depuis plus de 45 jours" in n and "BBB" in n for n in validation["notes"]))

    def test_first_publication_has_nothing_to_compare(self):
        validation = self.check(make_data(self.root / "first"), previous=None)
        self.assertEqual(validation["status"], rel.READY)

    def test_summary_shows_counts_and_dates_only(self):
        manifest = rel.compare(rel.build_manifest(make_data(self.root / "new"), build_info(), now=NOW), self.previous, now=NOW)
        text = rel.summary_markdown(manifest, self.previous)
        self.assertIn("### Archive de données : READY", text)
        self.assertIn("| Dernier match joué | 2026-12-20 |", text)
        self.assertIn("| 2026-27 | 40 | 4 | 2 | 48 | 20 |", text)
        self.assertNotIn("Joueur 1", text)


class FakeRelease(rel.Release):
    """Release simulée en mémoire : assets nommés, renommage, suppression, pannes programmées."""

    def __init__(self):
        super().__init__(run=lambda *a, **k: self.fail("appel gh réel"), sleep=lambda s: None)
        self.store: dict[int, dict] = {}
        self.next_id = 100
        self.failures: dict[str, int] = {}          # opération -> nombre d'échecs à provoquer
        self.calls: list[str] = []
        self.on_upload = None

    def add(self, name: str, content: bytes) -> int:
        self.next_id += 1
        self.store[self.next_id] = {"id": self.next_id, "name": name, "content": content}
        return self.next_id

    def named(self, name: str) -> dict | None:
        return next((a for a in self.store.values() if a["name"] == name), None)

    def _maybe_fail(self, op: str) -> None:
        self.calls.append(op)
        if self.failures.get(op, 0) > 0:
            self.failures[op] -= 1
            raise rel.ReleaseError(f"{op} : panne simulée")

    def info(self) -> dict:
        return {"assets": [{"id": a["id"], "name": a["name"], "size": len(a["content"]), "state": "uploaded"} for a in self.store.values()]}

    def rename(self, asset_id: int, name: str) -> None:
        self._maybe_fail(f"rename:{name}")
        if self.named(name) is not None:
            raise rel.ReleaseError(f"nom déjà pris : {name}")
        self.store[asset_id]["name"] = name

    def delete(self, asset_id: int) -> None:
        self._maybe_fail("delete")
        del self.store[asset_id]

    def upload(self, path: Path) -> None:
        self._maybe_fail(f"upload:{path.name}")
        existing = self.named(path.name)
        if existing:
            del self.store[existing["id"]]
        content = path.read_bytes()
        self.add(path.name, content[:10] if self.failures.pop("truncate", 0) else content)
        if self.on_upload:
            hook, self.on_upload = self.on_upload, None
            hook()

    def download(self, asset_id: int, dest: Path) -> None:
        self._maybe_fail("download")
        dest.write_bytes(self.store[asset_id]["content"])


def archive_of(data: Path, dest: Path) -> Path:
    with tarfile.open(dest, "w:gz") as tar:
        tar.add(data, arcname=".")
    return dest


def ready_manifest(status: str = rel.READY) -> dict:
    return {"releaseId": "data-20261221T100000Z", "dates": {"generatedAt": "2026-12-21T10:00:00+00:00", "publishedAt": None},
            "validation": {"status": status, "blocking": [], "degraded": [], "notes": []},
            "files": {"count": 0, "bytes": 0, "entries": {}}, "archive": None, "patches": []}


class Publication(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.old = archive_of(make_data(self.root / "old", generated="2026-11-06T17:54:18+00:00"), self.root / "old.tar.gz")
        self.new = archive_of(make_data(self.root / "new"), self.root / "new.tar.gz")
        self.release = FakeRelease()
        self.old_id = self.release.add(rel.ARCHIVE, self.old.read_bytes())
        self.release.add("market_value.parquet", b"valeurs")

    def online(self) -> bytes:
        return self.release.named(rel.ARCHIVE)["content"]

    def test_publish_swaps_and_keeps_the_previous_archive(self):
        manifest = rel.publish(self.release, self.new, ready_manifest(), now=NOW)
        self.assertEqual(self.online(), self.new.read_bytes())
        self.assertEqual(self.release.named(rel.PREVIOUS)["id"], self.old_id)          # renommée, pas réenvoyée
        self.assertEqual(self.release.named(rel.PREVIOUS)["content"], self.old.read_bytes())
        self.assertIsNone(self.release.named(rel.NEXT))
        self.assertEqual(self.release.named("market_value.parquet")["content"], b"valeurs")
        self.assertEqual(manifest["archive"]["sha256"], rel.sha256_file(self.new))
        self.assertEqual(manifest["dates"]["publishedAt"], "2026-12-21T12:00:00+00:00")
        stored = json.loads(self.release.named(rel.MANIFEST)["content"])
        self.assertEqual(stored["archive"]["assetId"], self.release.named(rel.ARCHIVE)["id"])

    def test_blocked_and_unapproved_degraded_manifests_are_refused_before_any_call(self):
        for status, allow in ((rel.BLOCKED, False), (rel.BLOCKED, True), (rel.DEGRADED, False), ("", False)):
            with self.subTest(status=status, allow=allow):
                with self.assertRaises(rel.ReleaseError):
                    rel.publish(self.release, self.new, ready_manifest(status), allow_degraded=allow, now=NOW)
                self.assertEqual(self.online(), self.old.read_bytes())
                self.assertEqual(self.release.calls, [])

    def test_an_approved_degraded_manifest_is_published(self):
        rel.publish(self.release, self.new, ready_manifest(rel.DEGRADED), allow_degraded=True, now=NOW)
        self.assertEqual(self.online(), self.new.read_bytes())

    def test_an_incomplete_upload_changes_nothing_online(self):
        self.release.failures["truncate"] = 1
        with self.assertRaisesRegex(rel.ReleaseError, "incomplète après l'envoi"):
            rel.publish(self.release, self.new, ready_manifest(), now=NOW)
        self.assertEqual(self.online(), self.old.read_bytes())
        self.assertIsNone(self.release.named(rel.PREVIOUS))

    def test_an_upload_that_keeps_failing_changes_nothing_online(self):
        self.release.failures[f"upload:{rel.NEXT}"] = 3
        with self.assertRaisesRegex(rel.ReleaseError, "échec après 3 essais"):
            rel.publish(self.release, self.new, ready_manifest(), now=NOW)
        self.assertEqual(self.online(), self.old.read_bytes())

    def test_a_passing_error_during_the_swap_is_retried(self):
        self.release.failures[f"rename:{rel.ARCHIVE}"] = 2
        rel.publish(self.release, self.new, ready_manifest(), now=NOW)
        self.assertEqual(self.online(), self.new.read_bytes())

    def test_an_interrupted_swap_puts_the_original_archive_back(self):
        self.release.failures[f"rename:{rel.ARCHIVE}"] = 3            # la candidate ne peut pas prendre sa place
        with self.assertRaisesRegex(rel.ReleaseError, "l'archive d'origine est de nouveau en ligne"):
            rel.publish(self.release, self.new, ready_manifest(), now=NOW)
        self.assertEqual(self.online(), self.old.read_bytes())
        self.assertEqual(self.release.named(rel.ARCHIVE)["id"], self.old_id)
        self.assertIsNone(self.release.named(rel.MANIFEST))

    def test_a_second_publication_replaces_the_backup_with_the_last_valid_archive(self):
        rel.publish(self.release, self.new, ready_manifest(), now=NOW)
        third = archive_of(make_data(self.root / "third", generated="2026-12-25T10:00:00+00:00"), self.root / "third.tar.gz")
        rel.publish(self.release, third, ready_manifest(), now=NOW)
        self.assertEqual(self.online(), third.read_bytes())
        self.assertEqual(self.release.named(rel.PREVIOUS)["content"], self.new.read_bytes())
        self.assertIsNotNone(self.release.named(rel.MANIFEST_PREVIOUS))

    def test_rollback_restores_the_previous_archive_and_keeps_the_failed_one(self):
        rel.publish(self.release, self.new, ready_manifest(), now=NOW)
        rel.rollback(self.release)
        self.assertEqual(self.online(), self.old.read_bytes())
        self.assertEqual(self.release.named(rel.FAILED)["content"], self.new.read_bytes())
        self.assertIsNone(self.release.named(rel.PREVIOUS))

    def test_rollback_restores_the_previous_manifest(self):
        rel.publish(self.release, self.new, ready_manifest(), now=NOW)
        second = ready_manifest()
        second["releaseId"] = "data-20261225T100000Z"
        rel.publish(self.release, self.old, second, now=NOW)
        rel.rollback(self.release)
        self.assertEqual(json.loads(self.release.named(rel.MANIFEST)["content"])["releaseId"], "data-20261221T100000Z")

    def test_rollback_without_a_backup_is_refused_and_changes_nothing(self):
        with self.assertRaisesRegex(rel.ReleaseError, "aucun retour arrière possible"):
            rel.rollback(self.release)
        self.assertEqual(self.online(), self.old.read_bytes())

    def test_an_interrupted_rollback_leaves_the_current_archive_online(self):
        rel.publish(self.release, self.new, ready_manifest(), now=NOW)
        self.release.failures[f"rename:{rel.ARCHIVE}"] = 3
        with self.assertRaises(rel.ReleaseError):
            rel.rollback(self.release)
        self.assertEqual(self.online(), self.new.read_bytes())


class OnlineStatus(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.archive = archive_of(make_data(self.root / "data"), self.root / "data.tar.gz")
        self.release = FakeRelease()

    def test_a_validated_recent_release_is_healthy(self):
        rel.publish(self.release, self.archive, ready_manifest(), now=NOW)
        self.assertEqual(rel.online_status(self.release, 8, now=NOW)[:2], (True, []))

    def test_an_old_generation_is_reported_even_if_the_asset_is_recent(self):
        rel.publish(self.release, self.archive, ready_manifest(), now=NOW)
        later = datetime(2027, 1, 5, tzinfo=timezone.utc)
        healthy, problems, _ = rel.online_status(self.release, 8, now=later)
        self.assertFalse(healthy)
        self.assertIn("plus de 8 jours", problems[0])

    def test_an_archive_replaced_outside_the_tool_is_reported(self):
        rel.publish(self.release, self.archive, ready_manifest(), now=NOW)
        current = self.release.named(rel.ARCHIVE)
        del self.release.store[current["id"]]
        self.release.add(rel.ARCHIVE, b"autre")
        healthy, problems, _ = rel.online_status(self.release, 8, now=NOW)
        self.assertFalse(healthy)
        self.assertIn("ne décrit pas l'archive en ligne", problems[0])

    def test_no_manifest_or_no_archive_is_reported(self):
        self.assertEqual(rel.online_status(self.release, 8, now=NOW)[:2], (False, [f"{rel.ARCHIVE} absente de la release"]))
        self.release.add(rel.ARCHIVE, b"x")
        self.assertIn("aucun manifeste", rel.online_status(self.release, 8, now=NOW)[1][0])


class Drill(unittest.TestCase):
    def test_drill_runs_publish_patch_and_rollback_on_a_trial_release(self):
        release = FakeRelease()
        release.tag = "scoutvision-data-drill"
        steps = rel.drill(release, now=NOW)
        self.assertEqual(len(steps), 5)
        self.assertIsNotNone(release.named(rel.FAILED))
        self.assertEqual(json.loads(release.named(rel.MANIFEST)["content"])["dates"]["generatedAt"], "2026-01-01T00:00:00+00:00")

    def test_drill_is_refused_on_the_production_release(self):
        release = FakeRelease()
        with self.assertRaisesRegex(rel.ReleaseError, "refusé sur la release de production"):
            rel.drill(release, now=NOW)
        self.assertEqual(release.store, {})

    def test_drill_stops_when_a_step_does_not_give_the_expected_state(self):
        release = FakeRelease()
        release.tag = "scoutvision-data-drill"
        release.failures[f"rename:{rel.ARCHIVE}"] = 3
        with self.assertRaises(rel.ReleaseError):
            rel.drill(release, now=NOW)


class Patch(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.data = make_data(self.root / "data")
        self.archive = archive_of(self.data, self.root / "data.tar.gz")
        self.release = FakeRelease()
        manifest = rel.compare(rel.build_manifest(self.data, build_info(), now=NOW), None, now=NOW)
        rel.publish(self.release, self.archive, manifest, now=NOW)
        self.suggestions = self.root / "suggestions.json"
        write(self.suggestions, {"generatedAt": "2026-12-21T14:00:00Z", "matches": []})

    def extracted(self) -> Path:
        out = Path(tempfile.mkdtemp(dir=self.root))
        (out / "a.tar.gz").write_bytes(self.release.named(rel.ARCHIVE)["content"])
        with tarfile.open(out / "a.tar.gz") as tar:
            tar.extractall(out / "data", filter="data")
        return out / "data"

    def test_patch_replaces_one_file_and_keeps_every_data_date(self):
        before = json.loads(self.release.named(rel.MANIFEST)["content"])
        with mock.patch.dict(os.environ, {"GITHUB_RUN_ID": "4242"}):          # identifiant du passage : fixé, pas celui de la CI
            rel.patch(self.release, "forecast/suggestions/index.json", self.suggestions, now=NOW)
        data = self.extracted()
        self.assertEqual(json.loads((data / "forecast/suggestions/index.json").read_text())["generatedAt"], "2026-12-21T14:00:00Z")
        self.assertEqual((data / "players/2026-27.json").read_bytes(), (self.data / "players/2026-27.json").read_bytes())
        after = json.loads(self.release.named(rel.MANIFEST)["content"])
        self.assertEqual(after["dates"], before["dates"])                    # ni génération ni fraîcheur ne bougent
        self.assertEqual(after["patches"], [{"file": "forecast/suggestions/index.json", "at": "2026-12-21T12:00:00+00:00", "runId": "4242"}])
        self.assertEqual(after["archive"]["assetId"], self.release.named(rel.ARCHIVE)["id"])
        self.assertIn("forecast/suggestions/index.json", after["files"]["entries"])
        self.assertIsNone(self.release.named(rel.REPLACED))
        self.assertIsNone(self.release.named(rel.PREVIOUS))                  # un patch ne remplace pas la sauvegarde

    def test_a_patch_never_overwrites_a_publication_made_meanwhile(self):
        # Deux workflows en même temps : la mise à jour des données publie pendant que le Labo prépare son patch
        fresh = archive_of(make_data(self.root / "fresh", generated="2026-12-22T10:00:00+00:00"), self.root / "fresh.tar.gz")

        def other_workflow_publishes():
            current = self.release.named(rel.ARCHIVE)
            del self.release.store[current["id"]]
            self.release.add(rel.ARCHIVE, fresh.read_bytes())

        self.release.on_upload = other_workflow_publishes
        with self.assertRaisesRegex(rel.ReleaseError, "a changé depuis sa lecture"):
            rel.patch(self.release, "forecast/suggestions/index.json", self.suggestions, now=NOW)
        self.assertEqual(self.release.named(rel.ARCHIVE)["content"], fresh.read_bytes())     # les données fraîches restent
        self.assertIsNone(self.release.named(rel.NEXT))

    def test_patch_refuses_invalid_json_and_unsafe_paths(self):
        write(self.suggestions, None, raw='{"edge": NaN}')
        with self.assertRaises(ValueError):
            rel.patch(self.release, "forecast/suggestions/index.json", self.suggestions, now=NOW)
        write(self.suggestions, {"ok": True})
        for path in ("../index.json", "/etc/x.json", "forecast/suggestions/index.txt", ".release.json"):
            with self.subTest(path=path), self.assertRaisesRegex(rel.ReleaseError, "chemin refusé"):
                rel.patch(self.release, path, self.suggestions, now=NOW)
        self.assertEqual(self.release.named(rel.ARCHIVE)["content"], self.archive.read_bytes())

    def test_patch_after_a_publication_without_manifest_still_works(self):
        manifest_asset = self.release.named(rel.MANIFEST)
        del self.release.store[manifest_asset["id"]]
        rel.patch(self.release, "forecast/suggestions/index.json", self.suggestions, now=NOW)
        self.assertTrue((self.extracted() / "forecast/suggestions/index.json").exists())
        self.assertIsNone(self.release.named(rel.MANIFEST))


if __name__ == "__main__":
    unittest.main()
