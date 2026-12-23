"""
Contrôle « source inchangée » avant tout calcul (scripts/release.py preflight) et empreinte du code de pipeline.
Releases simulées, compétitions fictives.

  python3 -m unittest tests.test_release_preflight -v        # ou : npm run test:data
"""

from __future__ import annotations

import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import pandas as pd

import prepare_data
import release as rel
from .test_release import NOW, FakeRelease, archive_of, make_data, ready_manifest

CODE = "a" * 64              # empreinte du code de pipeline
COLLECTED = "2026-12-18T15:17:00Z"


def asset(name: str, updated_at: str, asset_id: int = 1) -> dict:
    return {"id": asset_id, "name": name, "size": 10, "updated_at": updated_at}


def source_releases() -> list[dict]:
    """Source fictive : une saison close, la saison en cours (dont une archive déjà publiée dans la saison close),
    une archive « ALL » et un fichier qui n'est pas une table, plus une release qui n'est pas une source."""
    return [
        {"tag_name": "data-v2-current", "assets": [
            asset("tables-AAA-2026-27.tar", COLLECTED), asset("tables-BBB-2026.tar", "2026-12-18T15:02:00Z"),
            asset("tables-AAA-2025-26.tar", "2026-12-18T15:10:00Z"),          # doublon : la saison close prime
            asset("tables-ALL-2026-27.tar", "2026-12-19T09:00:00Z"), asset("global.tar", "2026-12-18T15:16:00Z"),
            asset("notes.txt", "2026-12-20T09:00:00Z")]},
        {"tag_name": "data-v2-2025-26", "assets": [
            asset("tables-AAA-2025-26.tar", "2026-06-02T08:00:00Z"), asset("tables-BBB-2025.tar", "2026-01-10T08:00:00Z")]},
        {"tag_name": "scoutvision-data", "assets": [asset("market_value.parquet", "2026-12-18T15:20:00Z")]},
    ]


class SourceRelease(FakeRelease):
    """Release simulée, avec la liste des releases du dépôt de données et la date des valeurs de marché."""

    def __init__(self):
        super().__init__()
        self.releases = source_releases()
        self.market_at: str | None = "2026-12-18T15:20:00Z"
        self.listing_fails = False

    def all_releases(self) -> list[dict]:
        if self.listing_fails:
            raise rel.ReleaseError("liste des releases : panne simulée")
        return self.releases

    def assets(self) -> dict[str, dict]:
        assets = super().assets()
        if self.market_at:
            assets[rel.MARKET_VALUES] = asset(rel.MARKET_VALUES, self.market_at, 7)
        return assets


class SourceFingerprint(unittest.TestCase):
    def test_same_asset_pattern_as_the_preparation(self):
        self.assertEqual(rel.TABLES_ASSET.pattern, prepare_data.TABLES_ASSET.pattern)

    def test_same_sources_as_the_preparation_writes_in_the_manifest(self):
        releases = source_releases()
        listed = {r["tag_name"]: {a["name"]: {"id": a["id"], "size": a["size"], "updated_at": a["updated_at"]} for a in r["assets"]}
                  for r in releases}
        with mock.patch.object(prepare_data, "_releases", listed):
            selected = prepare_data.list_table_assets()
            used = [(tag, name) for tag, name, _ in selected.values()] + [("data-v2-current", "global.tar")]
            written = prepare_data.source_build_info(pd.DataFrame(), used)["sources"]
        self.assertEqual(rel.source_fingerprint(releases), written)
        self.assertEqual(written, {"data-v2-2025-26": {"assets": 2, "updatedAt": "2026-06-02T08:00:00Z"},
                                   "data-v2-current": {"assets": 3, "updatedAt": COLLECTED}})


class Preflight(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.archive = archive_of(make_data(self.root / "data"), self.root / "data.tar.gz")
        self.release = SourceRelease()

    def publish(self, status: str = rel.READY, code: str | None = CODE, sources: dict | None = None) -> None:
        manifest = ready_manifest(status)
        manifest["pipelineFingerprint"] = code
        manifest["dates"]["collectedAt"] = COLLECTED
        manifest["sources"] = rel.source_fingerprint(source_releases()) if sources is None else sources
        rel.publish(self.release, self.archive, manifest, allow_degraded=True, now=NOW)

    def test_same_source_same_code_needs_no_run(self):
        self.publish()
        changed, reason = rel.preflight(self.release, CODE)
        self.assertFalse(changed)
        self.assertIn("source inchangée depuis la collecte du 2026-12-18T15:17:00Z", reason)

    def test_a_newer_source_archive_needs_a_run(self):
        self.publish()
        self.release.releases[0]["assets"][0]["updated_at"] = "2026-12-21T09:40:00Z"
        self.assertEqual(rel.preflight(self.release, CODE),
                         (True, "la source a changé depuis l'archive en ligne (data-v2-current)"))

    def test_one_more_or_one_less_archive_needs_a_run(self):
        self.publish()
        self.release.releases[0]["assets"].append(asset("tables-CCC-2026-27.tar", "2026-12-18T15:00:00Z"))
        self.assertTrue(rel.preflight(self.release, CODE)[0])
        self.release.releases = source_releases()
        del self.release.releases[1]["assets"][1]
        self.assertEqual(rel.preflight(self.release, CODE),
                         (True, "la source a changé depuis l'archive en ligne (data-v2-2025-26)"))

    def test_another_pipeline_code_needs_a_run(self):
        self.publish()
        reason = "le code du pipeline a changé depuis l'archive en ligne, ou son empreinte n'y figure pas"
        self.assertEqual(rel.preflight(self.release, "b" * 64), (True, reason))
        self.assertEqual(rel.preflight(self.release, None), (True, reason))

    def test_a_manifest_written_before_the_fingerprint_needs_a_run(self):
        self.publish(code=None)
        self.assertTrue(rel.preflight(self.release, CODE)[0])
        self.assertTrue(rel.preflight(self.release, None)[0])

    def test_an_archive_that_is_not_ready_needs_a_run(self):
        self.publish(status=rel.DEGRADED)
        self.assertEqual(rel.preflight(self.release, CODE), (True, "l'archive en ligne n'est pas READY"))

    def test_a_manifest_without_sources_needs_a_run(self):
        self.publish(sources={})
        self.assertTrue(rel.preflight(self.release, CODE)[0])

    def test_no_manifest_or_an_archive_replaced_outside_the_tool_needs_a_run(self):
        self.assertTrue(rel.preflight(self.release, CODE)[0])
        self.publish()
        current = self.release.named(rel.ARCHIVE)
        del self.release.store[current["id"]]
        self.release.add(rel.ARCHIVE, b"autre")
        changed, reason = rel.preflight(self.release, CODE)
        self.assertTrue(changed)
        self.assertIn("ne décrit pas l'archive en ligne", reason)

    def test_newer_or_missing_market_values_need_a_run(self):
        self.publish()
        self.release.market_at = "2026-12-21T11:00:00Z"        # après la génération de l'archive en ligne (10:00)
        self.assertEqual(rel.preflight(self.release, CODE),
                         (True, "valeurs de marché absentes ou plus récentes que l'archive en ligne"))
        self.release.market_at = None
        self.assertTrue(rel.preflight(self.release, CODE)[0])

    def test_the_answer_is_written_for_the_workflow(self):
        self.publish()
        output = self.root / "output.txt"
        with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": str(output)}), mock.patch("builtins.print"):
            os.environ.pop("GITHUB_STEP_SUMMARY", None)
            rel._emit_preflight(self.release, CODE)
            rel._emit_preflight(self.release, "b" * 64)
        self.assertEqual(output.read_text(encoding="utf-8"), "changed=false\nchanged=true\n")

    def test_a_reading_error_asks_for_the_full_run(self):
        self.publish()
        self.release.listing_fails = True
        output = self.root / "output.txt"
        with mock.patch.dict(os.environ, {"GITHUB_OUTPUT": str(output)}), mock.patch("builtins.print") as printed:
            os.environ.pop("GITHUB_STEP_SUMMARY", None)
            rel._emit_preflight(self.release, CODE)
        self.assertEqual(output.read_text(encoding="utf-8"), "changed=true\n")
        self.assertIn("contrôle impossible (ReleaseError", printed.call_args_list[0].args[0])


class PipelineFingerprint(unittest.TestCase):
    """Empreinte du code de pipeline : fichiers suivis de scripts/ (hors tests), rôles, workflow."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        for name, text in (("scripts/prepare_data.py", "A = 1\n"), ("scripts/backtest/build.py", "B = 2\n"),
                           ("scripts/tests/test_a.py", "T = 1\n"), ("utils/rolePresets.json", "{}\n"),
                           (".github/workflows/update-data.yml", "name: x\n"), ("App.tsx", "export {}\n")):
            (self.root / name).parent.mkdir(parents=True, exist_ok=True)
            (self.root / name).write_text(text, encoding="utf-8")
        self.git("init", "-q")
        self.git("add", "-A")

    def git(self, *args: str) -> None:
        subprocess.run(["git", "-C", str(self.root), *args], check=True, capture_output=True)

    def test_only_pipeline_files_change_the_fingerprint(self):
        before = rel.pipeline_fingerprint(self.root)
        self.assertRegex(before, r"^[0-9a-f]{64}$")
        (self.root / "App.tsx").write_text("export const a = 1\n", encoding="utf-8")            # application
        (self.root / "scripts/tests/test_a.py").write_text("T = 2\n", encoding="utf-8")         # tests
        (self.root / "scripts/__pycache__").mkdir()
        (self.root / "scripts/__pycache__/x.pyc").write_bytes(b"x")                               # non suivi
        self.assertEqual(rel.pipeline_fingerprint(self.root), before)
        for name in ("scripts/backtest/build.py", "utils/rolePresets.json", ".github/workflows/update-data.yml"):
            with self.subTest(name=name):
                original = (self.root / name).read_text(encoding="utf-8")
                (self.root / name).write_text(original + "#\n", encoding="utf-8")
                self.assertNotEqual(rel.pipeline_fingerprint(self.root), before)
                (self.root / name).write_text(original, encoding="utf-8")
        self.assertEqual(rel.pipeline_fingerprint(self.root), before)

    def test_a_new_or_a_renamed_pipeline_file_changes_it(self):
        before = rel.pipeline_fingerprint(self.root)
        (self.root / "scripts/parallel.py").write_text("C = 3\n", encoding="utf-8")
        self.git("add", "-A")
        added = rel.pipeline_fingerprint(self.root)
        self.assertNotEqual(added, before)
        self.git("mv", "scripts/parallel.py", "scripts/jobs.py")
        self.assertNotEqual(rel.pipeline_fingerprint(self.root), added)

    def test_without_git_there_is_no_fingerprint(self):
        with tempfile.TemporaryDirectory() as bare:
            self.assertIsNone(rel.pipeline_fingerprint(Path(bare)))

    def test_the_manifest_carries_the_fingerprint_of_this_repository(self):
        with tempfile.TemporaryDirectory() as tmp:
            manifest = rel.build_manifest(make_data(Path(tmp) / "data"), now=NOW)
        self.assertEqual(manifest["pipelineFingerprint"], rel.pipeline_fingerprint())
        self.assertRegex(manifest["pipelineFingerprint"], r"^[0-9a-f]{64}$")


if __name__ == "__main__":
    unittest.main()
