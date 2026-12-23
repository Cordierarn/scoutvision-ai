"""
Fichiers de la migration biographique (phase 5H) : dossiers, rapport, copie candidate et retour arrière.

  .research/sources/biography/records.jsonl         un dossier par joueur (valeurs privées, hors Git)
  .research/sources/biography/report.json           effectifs seulement, par compétition, saison et poste
  .research/sources/biography/candidate/            TESSERA_BIOGRAPHY=candidate : copie des fichiers joueurs
     players/<saison>.json      mêmes colonnes, mêmes lignes ; seules des cases vides peuvent être remplies
     provenance/<saison>.json   source de chaque valeur, ligne par ligne (à part : aucune colonne n'est ajoutée)
     changes.jsonl              chaque case modifiée, avec l'ancienne valeur : c'est le retour arrière
     manifest.json              empreinte des fichiers d'origine et du candidat

La release (public/data) n'est jamais écrite : la copie refuse ce répertoire. Aucun modèle n'est recalculé.
"""

from __future__ import annotations

import hashlib
import json
from collections import Counter, defaultdict
from pathlib import Path

from . import biography as bio
from .registry import ROOT
from .shadow import load_columnar

OUT = ROOT / ".research" / "sources" / "biography"
FIELDS = {"birth_date": "Birth date", "height": "Height"}


class UnsafeTarget(ValueError):
    pass


def write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":"), allow_nan=False), encoding="utf-8")


def write_jsonl(path: Path, rows: list[dict]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("".join(json.dumps(r, ensure_ascii=False, sort_keys=True, allow_nan=False) + "\n" for r in rows), encoding="utf-8")


def read_jsonl(path: Path) -> list[dict]:
    return [json.loads(line) for line in path.read_text(encoding="utf-8").split("\n") if line]


# Rapport (effectifs) --------------------------------------------------------------------------------------------
def summarize(records: list[dict]) -> dict:
    out = {"players": len(records), "identity": dict(Counter(r["identity"]["status"] for r in records)),
           "identity_reasons": dict(Counter(r["identity"]["reason"] for r in records))}
    for f in FIELDS:
        facts = [r[f] for r in records]
        out[f] = {
            "current": sum(x["old"] is not None for x in facts),
            "status": dict(Counter(x["status"] for x in facts)),
            "ready_equal": sum(x["status"] == bio.READY and x["effect"] == "equal" for x in facts),
            "ready_fills": sum(x["status"] == bio.READY and x["effect"] == "fills" for x in facts),
            "ready_differs": sum(x["status"] == bio.READY and x["effect"] == "differs" for x in facts),
            "current_without_cleared_source": sum(x["old"] is not None and not bio.usable(x) for x in facts),
        }
    out["birth_date"]["current_origin"] = dict(Counter(r["birth_date"]["old_origin"] for r in records if r["birth_date"]["old"]))
    return out


def baseline(data: Path) -> dict:
    """Couverture de la release : lignes, joueurs et champs non nuls par saison, compétition et poste."""
    columns = ("Age", "Birth date", "Height", "Foot", "Passport country")
    groups: dict[str, dict[str, Counter]] = {"season": defaultdict(Counter), "competition": defaultdict(Counter), "position": defaultdict(Counter)}
    unique: dict[str, set] = {c: set() for c in ("players", *columns)}
    files = sorted((data / "players").glob("*.json"))
    for f in files:
        for r in load_columnar(f):
            unique["players"].add(r["Player ID"])
            keys = [("season", f.stem)]
            if f == files[-1]:
                keys += [("competition", r["Competition"]), ("position", r["Position"] or "?")]
            for c in columns:
                if r.get(c) is not None:
                    unique[c].add(r["Player ID"])
            for kind, k in keys:
                groups[kind][k].update(["rows", *(c for c in columns if r.get(c) is not None)])
    return {"players": {k: len(v) for k, v in unique.items()}, "latest_season": files[-1].stem,
            **{k: {n: dict(c) for n, c in sorted(v.items())} for k, v in groups.items()}}


def by_group(records: list[dict], players: dict[str, bio.Player], latest: str) -> dict:
    comps, seasons = defaultdict(list), defaultdict(list)
    for r in records:
        spells = players[r["tessera_id"]].competitions
        for c in {c for c, s in spells if s == latest}:
            comps[c].append(r)
        for s in {s for _, s in spells}:
            seasons[s].append(r)
    return {"competition": {k: summarize(v) for k, v in sorted(comps.items())}, "season": {k: summarize(v) for k, v in sorted(seasons.items())}}


# Copie candidate ------------------------------------------------------------------------------------------------
def overlay(table: dict, records: dict[str, dict]) -> tuple[dict, list[dict], list[dict]]:
    """(table candidate, cases modifiées, provenance par ligne). Une valeur existante n'est jamais modifiée."""
    col = {c: i for i, c in enumerate(table["columns"])}
    rows, changes, provenance = [], [], []
    for n, row in enumerate(table["rows"]):
        row = list(row)
        rec = records.get(row[col["Player ID"]])
        source = {}
        for f, c in FIELDS.items():
            fact = rec[f] if rec else None
            ok = bool(fact) and bio.usable(fact)
            current = row[col[c]]
            # Une ligne d'une autre saison peut porter une autre valeur : elle garde alors son origine
            same = current is None or (current[:10] if isinstance(current, str) else round(current)) == (fact or {}).get("new")
            source[c] = "wikidata" if ok and same else "legacy" if current is not None else None
            if ok and current is None:
                changes.append({"row": n, "column": c, "old": None, "new": fact["new"], "qid": rec["qid"], "statements": fact["statements"]})
                row[col[c]] = fact["new"]
        reference = bio.season_reference(row[col["League"]])
        if source["Birth date"] == "wikidata" and row[col["Age"]] is None and reference:
            age = bio.age_on(row[col["Birth date"]][:10], reference)
            changes.append({"row": n, "column": "Age", "old": None, "new": age, "qid": rec["qid"], "statements": rec["birth_date"]["statements"]})
            row[col["Age"]] = age
        source["Age"] = source["Birth date"] if row[col["Age"]] is not None else None
        provenance.append(source)
        rows.append(row)
    return {**table, "rows": rows}, changes, provenance


def undo(table: dict, changes: list[dict]) -> dict:
    col = {c: i for i, c in enumerate(table["columns"])}
    rows = [list(r) for r in table["rows"]]
    for ch in changes:
        if rows[ch["row"]][col[ch["column"]]] != ch["new"]:
            raise ValueError(f"case modifiée depuis la copie : ligne {ch['row']}, colonne {ch['column']}")
        rows[ch["row"]][col[ch["column"]]] = ch["old"]
    return {**table, "rows": rows}


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build_candidate(data: Path, records: list[dict], target: Path, generated_at: str) -> dict:
    data, target = data.resolve(), target.resolve()
    if target == data or data in target.parents or target in data.parents or (ROOT / "public").resolve() in (target, *target.parents):
        raise UnsafeTarget("la copie candidate ne s'écrit jamais dans les données servies")
    by_id = {r["tessera_id"]: r for r in records}
    all_changes, files = [], {}
    for f in sorted((data / "players").glob("*.json")):
        table, changes, provenance = overlay(json.loads(f.read_text(encoding="utf-8")), by_id)
        write_json(target / "players" / f.name, table)
        write_json(target / "provenance" / f.name, {"columns": ["Birth date", "Height", "Age"],
                                                    "rows": [[p["Birth date"], p["Height"], p["Age"]] for p in provenance]})
        all_changes += [{"season": f.stem, **c} for c in changes]
        files[f.name] = {"source_sha256": _sha(f), "candidate_sha256": _sha(target / "players" / f.name), "changes": len(changes)}
    write_jsonl(target / "changes.jsonl", all_changes)
    manifest = {"generated_at": generated_at, "files": files, "changes": dict(Counter(c["column"] for c in all_changes))}
    write_json(target / "manifest.json", manifest)
    return manifest


def check_rollback(data: Path, target: Path) -> dict:
    """Rejoue le retour arrière : chaque fichier candidat, ses changements annulés, redonne la release."""
    manifest = json.loads((target / "manifest.json").read_text(encoding="utf-8"))
    changes = defaultdict(list)
    for c in read_jsonl(target / "changes.jsonl"):
        changes[c["season"]].append(c)
    out = {}
    for name, info in manifest["files"].items():
        source = data / "players" / name
        restored = undo(json.loads((target / "players" / name).read_text(encoding="utf-8")), changes[name.removesuffix(".json")])
        out[name] = {"source_unchanged": _sha(source) == info["source_sha256"], "restored": restored == json.loads(source.read_text(encoding="utf-8"))}
    return out
