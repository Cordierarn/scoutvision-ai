"""
Tessera - validation et publication de l'archive de données (scoutvision-data.tar.gz)

Aucune archive n'est publiée sans être validée, et la publication ne laisse jamais la release sans archive :

  python scripts/release.py validate --data public/data --previous <dossier> --build-info <json> --manifest <json>
      Contrôle le dossier de données (JSON strict, schéma, complétude, cohérence, fraîcheur), le compare à l'archive
      en ligne (`--previous`, dossier extrait) et écrit le manifeste. État READY, DEGRADED ou BLOCKED ; code de
      sortie 1 si BLOCKED, 2 si DEGRADED sans `--allow-degraded`.
  python scripts/release.py publish --archive <tar.gz> --manifest <json>
      Envoie l'archive sous un nom d'attente, vérifie l'envoi, puis bascule par renommage : l'archive en ligne devient
      la sauvegarde (`scoutvision-data.previous.tar.gz`) et la nouvelle prend sa place. Refuse un manifeste BLOCKED.
  python scripts/release.py patch --file forecast/suggestions/index.json --source <fichier>
      Remplace un seul fichier de l'archive en ligne (suggestions du Labo paris) sans toucher aux dates des données ;
      abandonne si l'archive en ligne a changé entre la lecture et la bascule (deux workflows en même temps).
  python scripts/release.py rollback
      Remet la sauvegarde en ligne ; l'archive retirée est gardée (`scoutvision-data.failed.tar.gz`) pour diagnostic.
  python scripts/release.py status
      Résumé du manifeste en ligne (suivi).
  python scripts/release.py preflight
      Avant tout calcul : la source a-t-elle changé depuis l'archive en ligne ? Écrit `changed=true|false` dans
      $GITHUB_OUTPUT. « false » seulement si l'archive en ligne est READY, produite par le même code de pipeline
      (empreinte des fichiers suivis de scripts/, hors tests), à partir des mêmes archives de la source ; au moindre
      doute, « true » : le passage complet a lieu comme avant.
  python scripts/release.py drill --release <release d'essai>
      Publication, patch et retour arrière réels sur une release d'essai, avec des fichiers fictifs.

Le manifeste est un asset à part de la release privée (`scoutvision-data.manifest.json`) : il n'entre pas dans
l'archive, donc aucun fichier remis par le serveur ne change. Dates distinctes : collecte (assets de la source),
dernier match joué, génération, publication. Une publication récente ne prouve jamais des données fraîches.

GitHub est appelé par l'API REST (`gh api`), sauf l'envoi d'un asset (`gh release upload`, comme le workflow).
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_REPO = "Cordierarn/PitchApi-big-5"
DATA_RELEASE = "scoutvision-data"
ARCHIVE = "scoutvision-data.tar.gz"
NEXT = "scoutvision-data.next.tar.gz"            # archive candidate, envoyée avant la bascule
PREVIOUS = "scoutvision-data.previous.tar.gz"    # dernière archive de données valide (rollback)
REPLACED = "scoutvision-data.replaced.tar.gz"    # archive remplacée par un patch, supprimée après la bascule
FAILED = "scoutvision-data.failed.tar.gz"        # archive retirée par un rollback, gardée pour diagnostic
MANIFEST = "scoutvision-data.manifest.json"
MANIFEST_PREVIOUS = "scoutvision-data.manifest.previous.json"
MANIFEST_VERSION = 1

# Source lue par prepare_data.py : mêmes règles que list_table_assets et source_build_info (test d'accord)
SOURCE_PREFIX = "data-v2-"
SOURCE_CURRENT = "data-v2-current"
SOURCE_GLOBAL = "global.tar"
TABLES_ASSET = re.compile(r"^tables-(?P<comp>[A-Z0-9]+)-(?P<season>\d{4}(?:-\d{2})?)\.tar$")
MARKET_VALUES = "market_value.parquet"
# Ce qui, dans ce dépôt, décide du contenu des données : le pipeline, les rôles relus par le modèle de transfert, et
# l'enchaînement des étapes. Les tests n'y changent rien.
PIPELINE_INPUTS = ("scripts", "utils/rolePresets.json", ".github/workflows/update-data.yml")
PIPELINE_EXCLUDED = ("scripts/tests/",)

READY, DEGRADED, BLOCKED = "READY", "DEGRADED", "BLOCKED"

# Seuils (docs/data-pipeline.md, « Release checks »). La source est collectée le lundi et le vendredi : quatre jours
# au plus entre deux collectes, cinq avec les retards de planification observés ; au-delà de huit, une collecte a
# manqué. 75 compétitions sur deux hémisphères : il y a toujours un match joué dans la semaine quelque part.
MAX_GENERATION_AGE_HOURS = 24        # au-delà, ce n'est plus la génération de ce passage : BLOCKED
MAX_COLLECTION_AGE_DAYS = 8          # collecte de la source plus ancienne à la génération : DEGRADED
MAX_LAST_MATCH_AGE_DAYS = 8          # dernier match joué, toutes compétitions : DEGRADED
MAX_FORECAST_LAG_DAYS = 8            # premier match des pronostics plus ancien que la génération : rapports périmés, DEGRADED
STALE_COMPETITION_DAYS = 45          # compétition sans match depuis (trêve, intersaison) : listée, sans effet
MAX_DROP_CLOSED_SEASON = 0.02        # joueurs ou équipes d'une saison close : baisse au-delà = BLOCKED
MAX_DROP_CURRENT_SEASON = 0.10       # saison la plus récente : baisse au-delà = BLOCKED

PLAYER_COLUMNS = ["Player ID", "Player", "Team ID", "Team", "Competition", "Season", "Position", "Matches played", "Minutes played"]
TEAM_COLUMNS = ["team_id", "team", "competition", "season", "Matches"]
PLAYER_KEY = ("Player ID", "Team ID", "Competition", "Season")
TEAM_KEY = ("team_id", "competition", "season")


class ReleaseError(RuntimeError):
    """Publication impossible ou refusée : message destiné au journal, sans secret."""


# ============================================
# VALIDATION ET MANIFESTE
# ============================================


def _refuse_constant(name: str):
    raise ValueError(f"constante non finie « {name} »")


def load_strict(path: Path):
    """JSON strict : NaN, Infinity et -Infinity sont refusés (JSON.parse du navigateur les refuse aussi)."""
    with open(path, encoding="utf-8") as fh:
        return json.load(fh, parse_constant=_refuse_constant)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _parse_time(text: str | None) -> datetime | None:
    if not text:
        return None
    value = datetime.fromisoformat(str(text).replace("Z", "+00:00"))
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def pipeline_fingerprint(root: Path = ROOT) -> str | None:
    """Empreinte du code qui fabrique les données : chemins et contenus des fichiers suivis par Git de PIPELINE_INPUTS.

    Un commit qui ne touche que l'application, la documentation ou les tests garde la même empreinte. None si Git ne
    répond pas : sans empreinte, rien ne permet de dire que le code est le même.
    """
    done = subprocess.run(["git", "-C", str(root), "ls-files", "-z", "--", *PIPELINE_INPUTS], capture_output=True)
    if done.returncode != 0:
        return None
    names = sorted(n for n in done.stdout.decode("utf-8").split("\0") if n and not n.startswith(PIPELINE_EXCLUDED))
    if not names:
        return None
    digest = hashlib.sha256()
    for name in names:
        path = root / name
        if not path.is_file():
            return None
        digest.update(name.encode("utf-8") + b"\0" + hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def _columnar(payload, path: str, required: list[str], errors: list[str]) -> tuple[list[str], list[list]]:
    if not isinstance(payload, dict) or not isinstance(payload.get("columns"), list) or not isinstance(payload.get("rows"), list):
        errors.append(f"{path} : format colonnes / lignes attendu")
        return [], []
    columns, rows = payload["columns"], payload["rows"]
    missing = [c for c in required if c not in columns]
    if missing:
        errors.append(f"{path} : colonnes absentes ({', '.join(missing)})")
    if len(set(columns)) != len(columns):
        errors.append(f"{path} : colonnes en double")
    bad = sum(1 for r in rows if not isinstance(r, list) or len(r) != len(columns))
    if bad:
        errors.append(f"{path} : {bad} ligne(s) de longueur différente du nombre de colonnes")
    return (columns, rows) if not missing and not bad else ([], [])


def _season_stats(data: Path, season: dict, errors: list[str], files: dict) -> dict:
    """Volumes et cohérence d'une saison : joueurs, équipes, matchs, RAPM, doublons, valeurs impossibles."""
    sid = season["id"]
    out: dict = {"id": sid, "competitions": len(season.get("competitions", []))}
    for kind, required, key in (("players", PLAYER_COLUMNS, PLAYER_KEY), ("teams", TEAM_COLUMNS, TEAM_KEY)):
        rel = f"{kind}/{sid}.json"
        if rel not in files:
            errors.append(f"{rel} : fichier absent alors que la saison est dans index.json")
            continue
        if files[rel] is None:
            continue                                  # JSON illisible, déjà signalé
        columns, rows = _columnar(files[rel], rel, required, errors)
        if not columns:
            continue
        ix = {c: i for i, c in enumerate(columns)}
        out[kind] = len(rows)
        out[f"{kind}Columns"] = len(columns)
        if len(rows) != season.get(kind):
            errors.append(f"{rel} : {len(rows)} lignes pour {season.get(kind)} annoncées dans index.json")
        keys = [tuple(r[ix[c]] for c in key) for r in rows]
        duplicates = len(keys) - len(set(keys))
        if duplicates:
            errors.append(f"{rel} : {duplicates} ligne(s) en double sur {' + '.join(key)}")
        empty_ids = sum(1 for k in keys if k[0] in (None, ""))
        if empty_ids:
            errors.append(f"{rel} : {empty_ids} ligne(s) sans identifiant")
        listed = set(season.get("competitions", []))
        comp_col = "Competition" if kind == "players" else "competition"
        unknown = {r[ix[comp_col]] for r in rows} - listed
        if unknown:
            errors.append(f"{rel} : compétitions absentes de index.json ({', '.join(sorted(map(str, unknown)))})")
        cells = len(rows) * len(columns)
        out[f"{kind}MissingRate"] = round(sum(v is None for r in rows for v in r) / cells, 4) if cells else 0.0
        if kind == "players":
            for col in ("Minutes played", "Matches played"):
                negative = sum(1 for r in rows if isinstance(r[ix[col]], (int, float)) and r[ix[col]] < 0)
                if negative:
                    errors.append(f"{rel} : {negative} valeur(s) négative(s) dans « {col} »")
            out["minutes"] = round(sum(r[ix["Minutes played"]] or 0 for r in rows))
            if "RAPM net" in ix:
                out["playersWithRapm"] = sum(1 for r in rows if r[ix["RAPM net"]] is not None)
        else:
            negative = sum(1 for r in rows if isinstance(r[ix["Matches"]], (int, float)) and r[ix["Matches"]] < 0)
            if negative:
                errors.append(f"{rel} : {negative} valeur(s) négative(s) dans « Matches »")
            out["teamMatches"] = round(sum(r[ix["Matches"]] or 0 for r in rows))
    return out


def build_manifest(data: Path, build_info: dict | None = None, now: datetime | None = None) -> dict:
    """Manifeste d'un dossier de données : fichiers et empreintes, volumes, dates, erreurs de structure.

    Ne compare à rien : `compare` s'en charge. Les erreurs de structure listées ici bloquent la publication."""
    now = now or datetime.now(timezone.utc)
    errors: list[str] = []
    entries: dict[str, dict] = {}
    parsed: dict[str, object] = {}
    for path in sorted(p for p in data.rglob("*") if p.is_file()):
        rel = path.relative_to(data).as_posix()
        if rel.startswith("."):
            continue                                   # .gitkeep, .release.json : pas des données
        entries[rel] = {"bytes": path.stat().st_size, "sha256": sha256_file(path)}
        if not rel.endswith(".json"):
            errors.append(f"{rel} : fichier inattendu (seuls des JSON sont publiés)")
            continue
        if path.stat().st_size == 0:
            errors.append(f"{rel} : fichier vide")
            continue
        try:
            payload = load_strict(path)
        except (ValueError, UnicodeDecodeError) as error:
            errors.append(f"{rel} : JSON invalide ({str(error)[:120]})")
            payload = None
        # Seuls les fichiers relus par les contrôles restent en mémoire (les tirs pèsent des centaines de Mo)
        if rel == "index.json" or rel.startswith(("players/", "teams/")) or rel == "forecast.json":
            parsed[rel] = payload

    index = parsed.get("index.json")
    seasons: list[dict] = []
    competitions: list[str] = []
    rapm = {"competitionsWithReliability": 0, "competitionsWithoutReliability": []}
    generated_at = None
    if not isinstance(index, dict):
        errors.append("index.json : absent ou illisible")
    else:
        for key, kind in (("generatedAt", str), ("source", str), ("seasons", list), ("competitions", list), ("models", dict)):
            if not isinstance(index.get(key), kind):
                errors.append(f"index.json : champ « {key} » absent ou de mauvais type")
        try:
            generated_at = _parse_time(index.get("generatedAt"))
        except ValueError:
            errors.append("index.json : generatedAt n'est pas une date ISO")
        comps = [c for c in index.get("competitions", []) if isinstance(c, dict)]
        competitions = sorted(str(c.get("key")) for c in comps)
        if len(set(competitions)) != len(competitions):
            errors.append("index.json : compétitions en double")
        for c in comps:
            for key in ("key", "name", "tier", "seasons"):
                if key not in c:
                    errors.append(f"index.json : compétition {c.get('key')} sans « {key} »")
            rel = c.get("rapmReliability")
            if rel is None:
                rapm["competitionsWithoutReliability"].append(str(c.get("key")))
            elif not (isinstance(rel, dict) and all(isinstance(rel.get(k), (int, float)) and not isinstance(rel.get(k), bool) for k in ("off", "def", "net"))):
                errors.append(f"index.json : rapmReliability de {c.get('key')} incomplète (trois nombres attendus)")
            else:
                rapm["competitionsWithReliability"] += 1
        known = set(competitions)
        for season in index.get("seasons", []) if isinstance(index.get("seasons"), list) else []:
            if not isinstance(season, dict) or "id" not in season:
                errors.append("index.json : saison sans identifiant")
                continue
            ghost = set(season.get("competitions", [])) - known
            if ghost:
                errors.append(f"index.json : saison {season['id']} cite des compétitions inconnues ({', '.join(sorted(ghost))})")
            seasons.append(_season_stats(data, season, errors, parsed))
    rapm["competitionsWithoutReliability"].sort()

    forecast = parsed.get("forecast.json")
    forecast_stats = None
    if isinstance(forecast, dict) and isinstance(forecast.get("matches"), list):
        dates = sorted(str(m.get("date")) for m in forecast["matches"] if isinstance(m, dict) and m.get("date"))
        forecast_stats = {"matches": len(forecast["matches"]), "firstDate": dates[0][:10] if dates else None,
                          "lastDate": dates[-1][:10] if dates else None}

    info = build_info or {}
    last_matches = {k: v for k, v in (info.get("lastMatchByCompetition") or {}).items() if v}
    return {
        "manifestVersion": MANIFEST_VERSION,
        "releaseId": f"data-{generated_at.strftime('%Y%m%dT%H%M%SZ')}" if generated_at else None,
        "pipelineSha": info.get("pipelineSha") or os.environ.get("GITHUB_SHA"),
        "pipelineFingerprint": pipeline_fingerprint(),
        "runId": os.environ.get("GITHUB_RUN_ID"),
        "dates": {
            "collectedAt": info.get("collectedAt"),                      # dernière archive publiée par la source
            "dataThrough": max(last_matches.values()) if last_matches else None,   # dernier match joué
            "generatedAt": generated_at.isoformat(timespec="seconds") if generated_at else None,
            "validatedAt": now.isoformat(timespec="seconds"),
            "publishedAt": None,                                          # posée par `publish`
        },
        "sources": info.get("sources") or {},
        "lastMatchByCompetition": last_matches,
        "competitions": competitions,
        "seasons": seasons,
        "rapm": rapm,
        "forecast": forecast_stats,
        "files": {"count": len(entries), "bytes": sum(e["bytes"] for e in entries.values()), "entries": entries},
        "structureErrors": errors,
        "validation": {"status": BLOCKED if errors else READY, "blocking": list(errors), "degraded": [], "notes": []},
        "archive": None,
        "patches": [],
    }


def compare(manifest: dict, previous: dict | None, now: datetime | None = None, fresh_build: bool = True) -> dict:
    """Complétude et fraîcheur d'un manifeste face à l'archive en ligne ; pose `validation` (état et motifs)."""
    now = now or datetime.now(timezone.utc)
    blocking = list(manifest.get("structureErrors", []))
    degraded: list[str] = []
    notes: list[str] = []
    dates = manifest["dates"]
    generated = _parse_time(dates.get("generatedAt"))
    collected = _parse_time(dates.get("collectedAt"))
    through = _parse_time(dates.get("dataThrough"))

    if fresh_build:
        if generated is None:
            blocking.append("date de génération inconnue")
        elif (now - generated).total_seconds() > MAX_GENERATION_AGE_HOURS * 3600:
            blocking.append(f"données générées le {dates['generatedAt']} : plus de {MAX_GENERATION_AGE_HOURS} h, ce n'est pas la génération de ce passage")
        elif generated > now:
            blocking.append("date de génération dans le futur")
        if collected is None or through is None:
            degraded.append("dates de la source inconnues (build-info absent) : fraîcheur non démontrée")
        else:
            reference = generated or now
            if (reference - collected).days > MAX_COLLECTION_AGE_DAYS:
                degraded.append(f"dernière collecte de la source le {dates['collectedAt'][:10]} : plus de {MAX_COLLECTION_AGE_DAYS} jours avant la génération")
            if (reference - through).days > MAX_LAST_MATCH_AGE_DAYS:
                degraded.append(f"dernier match joué le {dates['dataThrough'][:10]} : plus de {MAX_LAST_MATCH_AGE_DAYS} jours avant la génération")
            stale = sorted(k for k, v in manifest.get("lastMatchByCompetition", {}).items()
                           if (reference - _parse_time(v)).days > STALE_COMPETITION_DAYS)
            if stale:
                notes.append(f"{len(stale)} compétition(s) sans match depuis plus de {STALE_COMPETITION_DAYS} jours (trêve ou intersaison) : {', '.join(stale)}")

        first = _parse_time((manifest.get("forecast") or {}).get("firstDate"))
        if generated and first and (generated - first).days > MAX_FORECAST_LAG_DAYS:
            degraded.append(f"pronostics : premier match le {manifest['forecast']['firstDate']}, plus de {MAX_FORECAST_LAG_DAYS} jours avant la génération "
                            "(rapports de la source non recalculés)")

    without = manifest["rapm"]["competitionsWithoutReliability"]
    notes.append(f"RAPM : fiabilité calculée pour {manifest['rapm']['competitionsWithReliability']} compétition(s), absente pour {len(without)}")

    if previous is None:
        notes.append("aucune archive précédente : pas de comparaison")
    else:
        prev_dates = previous.get("dates", {})
        lost = sorted(set(previous.get("competitions", [])) - set(manifest["competitions"]))
        if lost:
            blocking.append(f"compétition(s) disparue(s) : {', '.join(lost)}")
        gained = sorted(set(manifest["competitions"]) - set(previous.get("competitions", [])))
        if gained:
            notes.append(f"compétition(s) nouvelle(s) : {', '.join(gained)}")
        before = {s["id"]: s for s in previous.get("seasons", [])}
        after = {s["id"]: s for s in manifest["seasons"]}
        gone = sorted(set(before) - set(after))
        if gone:
            blocking.append(f"saison(s) disparue(s) : {', '.join(gone)}")
        latest = max(after) if after else None
        for sid in sorted(set(before) & set(after)):
            limit = MAX_DROP_CURRENT_SEASON if sid == latest else MAX_DROP_CLOSED_SEASON
            for kind in ("players", "teams", "competitions"):
                old, new = before[sid].get(kind), after[sid].get(kind)
                if not old or new is None:
                    continue
                if new < old * (1 - limit):
                    blocking.append(f"saison {sid} : {kind} {old} → {new}, baisse de plus de {limit:.0%}")
                elif new < old:
                    notes.append(f"saison {sid} : {kind} {old} → {new} (baisse sous le seuil, à expliquer par une révision de la source)")
            old_rapm, new_rapm = before[sid].get("playersWithRapm"), after[sid].get("playersWithRapm")
            if old_rapm and new_rapm is not None and new_rapm < old_rapm * 0.5:
                degraded.append(f"saison {sid} : joueurs avec RAPM {old_rapm} → {new_rapm}, baisse de plus de la moitié")
            old_cols, new_cols = before[sid].get("playersColumns"), after[sid].get("playersColumns")
            if old_cols and new_cols and new_cols < old_cols:
                blocking.append(f"saison {sid} : colonnes des joueurs {old_cols} → {new_cols} (changement de schéma)")
        if fresh_build:
            prev_generated = _parse_time(prev_dates.get("generatedAt"))
            if generated and prev_generated and generated <= prev_generated:
                blocking.append(f"génération ({dates['generatedAt']}) pas plus récente que l'archive en ligne ({prev_dates['generatedAt']})")
            prev_through = _parse_time(prev_dates.get("dataThrough"))
            if through and prev_through and through < prev_through:
                blocking.append(f"dernier match joué ({dates['dataThrough'][:10]}) plus ancien que dans l'archive en ligne ({prev_dates['dataThrough'][:10]})")
            if latest and latest in before:
                old, new = before[latest].get("teamMatches"), after[latest].get("teamMatches")
                if old and new is not None:
                    if new < old:
                        blocking.append(f"saison {latest} : matchs joués par les équipes {old} → {new}, en baisse")
                    elif new == old:
                        degraded.append(f"saison {latest} : aucun match de plus que dans l'archive en ligne ({old})")
                    else:
                        notes.append(f"saison {latest} : matchs joués par les équipes {old} → {new}")
        lost_files = sorted(set(previous.get("files", {}).get("entries", {})) - set(manifest["files"]["entries"]))
        lost_files = [f for f in lost_files if not f.startswith("forecast/suggestions/")]   # reprises à la publication
        if lost_files:
            share = len(lost_files) / max(1, previous["files"]["count"])
            (blocking if share > 0.02 else notes).append(f"{len(lost_files)} fichier(s) de l'archive en ligne absent(s) : {', '.join(lost_files[:8])}{'…' if len(lost_files) > 8 else ''}")

    status = BLOCKED if blocking else DEGRADED if degraded else READY
    manifest["validation"] = {"status": status, "blocking": blocking, "degraded": degraded, "notes": notes}
    return manifest


def summary_markdown(manifest: dict, previous: dict | None = None) -> str:
    """Résumé pour le journal et GITHUB_STEP_SUMMARY : effectifs et dates, aucune donnée privée."""
    v, d = manifest["validation"], manifest["dates"]
    lines = [f"### Archive de données : {v['status']}", "",
             "| Date | Valeur |", "|---|---|",
             f"| Dernière collecte de la source | {d.get('collectedAt') or 'inconnue'} |",
             f"| Dernier match joué | {d.get('dataThrough') or 'inconnu'} |",
             f"| Génération | {d.get('generatedAt') or 'inconnue'} |",
             f"| Publication | {d.get('publishedAt') or 'pas encore'} |",
             f"| Archive en ligne avant ce passage (génération) | {(previous or {}).get('dates', {}).get('generatedAt') or 'aucune'} |", "",
             f"{len(manifest['competitions'])} compétitions, {len(manifest['seasons'])} saisons, {manifest['files']['count']} fichiers, "
             f"{manifest['files']['bytes'] / 1e6:.0f} Mo. Pipeline {str(manifest.get('pipelineSha') or 'local')[:10]}.", "",
             "| Saison | Joueurs | Équipes | Compétitions | Matchs (équipes) | Joueurs avec RAPM |", "|---|---|---|---|---|---|"]
    for s in manifest["seasons"]:
        lines.append(f"| {s['id']} | {s.get('players', '–')} | {s.get('teams', '–')} | {s.get('competitions', '–')} | {s.get('teamMatches', '–')} | {s.get('playersWithRapm', '–')} |")
    for title, items in (("Bloquant", v["blocking"]), ("Dégradé", v["degraded"]), ("Notes", v["notes"])):
        if items:
            lines += ["", f"**{title}**", ""] + [f"- {item}" for item in items]
    return "\n".join(lines) + "\n"


# ============================================
# RELEASE GITHUB
# ============================================


class Release:
    """Release privée des données, par l'API REST. `run` est remplaçable dans les tests."""

    def __init__(self, repo: str = DATA_REPO, tag: str = DATA_RELEASE, run=None, sleep=time.sleep):
        self.repo, self.tag, self.sleep = repo, tag, sleep
        self.run = run or self._gh

    @staticmethod
    def _gh(args: list[str], stdout=None) -> str:
        done = subprocess.run(["gh", *args], check=False, stdout=stdout or subprocess.PIPE, stderr=subprocess.PIPE, text=stdout is None)
        if done.returncode != 0:
            err = done.stderr if isinstance(done.stderr, str) else done.stderr.decode("utf-8", "replace")
            raise ReleaseError(f"gh {' '.join(args[:3])} : {err.strip()[:300]}")
        return done.stdout if stdout is None else ""

    def info(self) -> dict:
        return json.loads(self.run(["api", f"repos/{self.repo}/releases/tags/{self.tag}"]))

    def assets(self) -> dict[str, dict]:
        return {a["name"]: a for a in self.info().get("assets", [])}

    def all_releases(self) -> list[dict]:
        """Toutes les releases du dépôt de données, dans l'ordre de l'API."""
        out, page = [], 1
        while True:
            batch = json.loads(self.run(["api", f"repos/{self.repo}/releases?per_page=100&page={page}"]))
            out += batch
            if len(batch) < 100:
                return out
            page += 1

    def rename(self, asset_id: int, name: str) -> None:
        self.run(["api", "-X", "PATCH", f"repos/{self.repo}/releases/assets/{asset_id}", "-f", f"name={name}"])

    def delete(self, asset_id: int) -> None:
        self.run(["api", "-X", "DELETE", f"repos/{self.repo}/releases/assets/{asset_id}"])

    def upload(self, path: Path) -> None:
        self.run(["release", "upload", self.tag, str(path), "-R", self.repo, "--clobber"])

    def download(self, asset_id: int, dest: Path) -> None:
        with open(dest, "wb") as fh:
            self.run(["api", "-H", "Accept: application/octet-stream", f"repos/{self.repo}/releases/assets/{asset_id}"], stdout=fh)

    def retry(self, action, what: str, attempts: int = 3):
        """Nouveaux essais bornés (2 s puis 6 s) : une erreur passagère de l'API ne doit pas laisser la bascule à moitié faite."""
        for attempt in range(1, attempts + 1):
            try:
                return action()
            except ReleaseError as error:
                if attempt == attempts:
                    raise ReleaseError(f"{what} : échec après {attempts} essais ({error})") from error
                self.sleep(2 * 3 ** (attempt - 1))


def _stage(release: Release, archive: Path, workdir: Path) -> dict:
    """Envoie l'archive candidate sous son nom d'attente et vérifie sa taille en ligne."""
    staged = workdir / NEXT
    if archive.resolve() != staged.resolve():
        shutil.copyfile(archive, staged)
    release.retry(lambda: release.upload(staged), "envoi de l'archive candidate")
    asset = release.assets().get(NEXT)
    if asset is None or asset.get("state", "uploaded") != "uploaded" or asset["size"] != staged.stat().st_size:
        raise ReleaseError("archive candidate absente ou incomplète après l'envoi : rien n'a été basculé")
    return asset


def _swap(release: Release, candidate: dict, expect_current_id: int | None, keep_as: str | None) -> dict:
    """Bascule par renommage. L'archive en ligne devient `keep_as` (sauvegarde) ou est supprimée après coup (patch).

    Entre les deux renommages, la release n'a pas d'archive courante pendant un instant : le serveur garde alors les
    données installées et réessaie. Si le second renommage échoue, l'archive d'origine est remise en place."""
    assets = release.assets()
    current = assets.get(ARCHIVE)
    if expect_current_id is not None and (current is None or current["id"] != expect_current_id):
        release.retry(lambda: release.delete(candidate["id"]), "retrait de l'archive candidate")
        raise ReleaseError("l'archive en ligne a changé depuis sa lecture (autre publication en cours) : bascule abandonnée, rien n'est modifié")
    parked = None
    if current is not None:
        target = keep_as or REPLACED
        stale = assets.get(target)
        if stale is not None:
            release.retry(lambda: release.delete(stale["id"]), f"suppression de l'ancienne {target}")
        release.retry(lambda: release.rename(current["id"], target), "mise de côté de l'archive en ligne")
        parked = target
    try:
        release.retry(lambda: release.rename(candidate["id"], ARCHIVE), "mise en ligne de la nouvelle archive")
    except ReleaseError as error:
        if current is not None:
            release.retry(lambda: release.rename(current["id"], ARCHIVE), "remise en place de l'archive d'origine")
        raise ReleaseError(f"bascule annulée, l'archive d'origine est de nouveau en ligne ({error})") from error
    if parked == REPLACED:
        release.retry(lambda: release.delete(current["id"]), "suppression de l'archive remplacée")
    online = release.assets().get(ARCHIVE)
    if online is None or online["id"] != candidate["id"]:
        raise ReleaseError("après la bascule, l'archive en ligne n'est pas la candidate")
    return online


def _verify_online(release: Release, asset: dict, sha256: str, workdir: Path) -> None:
    check = workdir / "verify.tar.gz"
    release.retry(lambda: release.download(asset["id"], check), "relecture de l'archive en ligne")
    if sha256_file(check) != sha256:
        raise ReleaseError("l'archive relue en ligne n'a pas l'empreinte de l'archive validée")
    check.unlink()


def _put_manifest(release: Release, manifest: dict, workdir: Path, rotate: bool) -> None:
    assets = release.assets()
    if rotate and MANIFEST in assets:
        if MANIFEST_PREVIOUS in assets:
            release.retry(lambda: release.delete(assets[MANIFEST_PREVIOUS]["id"]), "suppression de l'ancien manifeste précédent")
        release.retry(lambda: release.rename(assets[MANIFEST]["id"], MANIFEST_PREVIOUS), "mise de côté du manifeste")
    path = workdir / MANIFEST
    path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1, allow_nan=False), encoding="utf-8")
    release.retry(lambda: release.upload(path), "envoi du manifeste")


def publish(release: Release, archive: Path, manifest: dict, allow_degraded: bool = False, now: datetime | None = None) -> dict:
    """Publie une archive validée : candidate, vérification, bascule avec sauvegarde, relecture, manifeste."""
    status = manifest.get("validation", {}).get("status")
    if status == BLOCKED or status not in (READY, DEGRADED):
        raise ReleaseError(f"manifeste {status or 'sans état'} : publication refusée")
    if status == DEGRADED and not allow_degraded:
        raise ReleaseError("manifeste DEGRADED : publication refusée sans accord explicite (--allow-degraded)")
    digest = sha256_file(archive)
    with tempfile.TemporaryDirectory() as tmp:
        workdir = Path(tmp)
        candidate = _stage(release, archive, workdir)
        online = _swap(release, candidate, None, PREVIOUS)
        _verify_online(release, online, digest, workdir)
        manifest["archive"] = {"name": ARCHIVE, "assetId": online["id"], "bytes": archive.stat().st_size, "sha256": digest}
        manifest["dates"]["publishedAt"] = (now or datetime.now(timezone.utc)).isoformat(timespec="seconds")
        _put_manifest(release, manifest, workdir, rotate=True)
    return manifest


def patch(release: Release, rel: str, source: Path, now: datetime | None = None) -> dict:
    """Remplace un fichier de l'archive en ligne (suggestions du Labo paris) ; ne change aucune date des données."""
    if rel.startswith(("/", ".")) or ".." in Path(rel).parts or not rel.endswith(".json"):
        raise ReleaseError(f"chemin refusé : {rel}")
    load_strict(source)                                    # JSON strict avant d'entrer dans l'archive
    assets = release.assets()
    current = assets.get(ARCHIVE)
    if current is None:
        raise ReleaseError(f"{ARCHIVE} absent de la release : rien à compléter")
    with tempfile.TemporaryDirectory() as tmp:
        workdir = Path(tmp)
        original, data = workdir / "current.tar.gz", workdir / "data"
        release.retry(lambda: release.download(current["id"], original), "lecture de l'archive en ligne")
        if original.stat().st_size != current["size"]:
            raise ReleaseError("archive en ligne lue incomplète")
        data.mkdir()
        with tarfile.open(original) as tar:
            tar.extractall(data, filter="data")
        if not (data / "index.json").exists():
            raise ReleaseError("archive en ligne sans index.json")
        target = data / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
        staged = workdir / NEXT
        with tarfile.open(staged, "w:gz") as tar:
            tar.add(data, arcname=".")
        digest = sha256_file(staged)
        candidate = _stage(release, staged, workdir)
        online = _swap(release, candidate, current["id"], None)
        _verify_online(release, online, digest, workdir)
        manifest = None
        if MANIFEST in assets:
            saved = workdir / "manifest.online.json"
            release.retry(lambda: release.download(assets[MANIFEST]["id"], saved), "lecture du manifeste")
            manifest = load_strict(saved)
            if (manifest.get("archive") or {}).get("assetId") != current["id"]:
                manifest = None                             # manifeste d'une autre archive : ne pas le prolonger
        if manifest is not None:
            stamp = (now or datetime.now(timezone.utc)).isoformat(timespec="seconds")
            entry = {"bytes": target.stat().st_size, "sha256": sha256_file(target)}
            manifest["files"]["entries"][rel] = entry
            manifest["files"]["count"] = len(manifest["files"]["entries"])
            manifest["files"]["bytes"] = sum(e["bytes"] for e in manifest["files"]["entries"].values())
            manifest["archive"] = {"name": ARCHIVE, "assetId": online["id"], "bytes": staged.stat().st_size, "sha256": digest}
            manifest.setdefault("patches", []).append({"file": rel, "at": stamp, "runId": os.environ.get("GITHUB_RUN_ID")})
            manifest["patches"] = manifest["patches"][-50:]
            _put_manifest(release, manifest, workdir, rotate=False)
    return {"assetId": online["id"], "sha256": digest}


def rollback(release: Release) -> dict:
    """Remet la sauvegarde en ligne. L'archive retirée reste dans la release sous un autre nom."""
    assets = release.assets()
    backup, current = assets.get(PREVIOUS), assets.get(ARCHIVE)
    if backup is None:
        raise ReleaseError(f"{PREVIOUS} absente de la release : aucun retour arrière possible")
    if FAILED in assets:
        release.retry(lambda: release.delete(assets[FAILED]["id"]), "suppression de l'ancienne archive retirée")
    if current is not None:
        release.retry(lambda: release.rename(current["id"], FAILED), "mise de côté de l'archive retirée")
    try:
        release.retry(lambda: release.rename(backup["id"], ARCHIVE), "remise en ligne de la sauvegarde")
    except ReleaseError as error:
        if current is not None:
            release.retry(lambda: release.rename(current["id"], ARCHIVE), "remise en place de l'archive courante")
        raise ReleaseError(f"retour arrière annulé, l'archive courante est de nouveau en ligne ({error})") from error
    after = release.assets()
    if MANIFEST_PREVIOUS in after:
        if MANIFEST in after:
            release.retry(lambda: release.delete(after[MANIFEST]["id"]), "retrait du manifeste de l'archive retirée")
        release.retry(lambda: release.rename(after[MANIFEST_PREVIOUS]["id"], MANIFEST), "remise en ligne du manifeste précédent")
    return {"assetId": backup["id"], "failedAssetId": current["id"] if current else None}


def drill(release: Release, now: datetime | None = None) -> list[str]:
    """Essai réel de publication, de patch et de retour arrière sur une release d'essai, avec des fichiers fictifs.

    Exerce contre GitHub les appels que la publication réelle utilise (envoi, renommage, suppression, relecture) avec
    le jeton du workflow. Refusé sur la release de production."""
    if release.tag == DATA_RELEASE:
        raise ReleaseError("essai refusé sur la release de production : indiquer une release d'essai (--release)")
    steps: list[str] = []
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)

        def dataset(name: str, generated: str) -> tuple[Path, dict]:
            data = root / name
            data.mkdir()
            (data / "index.json").write_text(json.dumps({"generatedAt": generated, "source": "essai", "seasons": [], "competitions": [], "models": {}}), encoding="utf-8")
            archive = root / f"{name}.tar.gz"
            with tarfile.open(archive, "w:gz") as tar:
                tar.add(data, arcname=".")
            manifest = build_manifest(data, now=now)
            manifest["validation"] = {"status": READY, "blocking": [], "degraded": [], "notes": ["essai"]}
            return archive, manifest

        def online_sha() -> str:
            check = root / "online.tar.gz"
            release.download(release.assets()[ARCHIVE]["id"], check)
            return sha256_file(check)

        first, first_manifest = dataset("first", "2026-01-01T00:00:00+00:00")
        second, second_manifest = dataset("second", "2026-01-02T00:00:00+00:00")
        publish(release, first, first_manifest, now=now)
        if online_sha() != sha256_file(first):
            raise ReleaseError("essai : la première archive publiée n'est pas en ligne")
        steps.append("première publication (release sans archive)")
        publish(release, second, second_manifest, now=now)
        assets = release.assets()
        if online_sha() != sha256_file(second) or PREVIOUS not in assets or NEXT in assets:
            raise ReleaseError("essai : après la seconde publication, archive en ligne ou sauvegarde inattendue")
        steps.append("seconde publication : bascule par renommage, sauvegarde de la première")
        note = root / "note.json"
        note.write_text(json.dumps({"essai": True}), encoding="utf-8")
        patched = patch(release, "forecast/suggestions/index.json", note, now=now)
        assets = release.assets()
        if online_sha() != patched["sha256"] or REPLACED in assets or PREVIOUS not in assets:
            raise ReleaseError("essai : après le patch, archive en ligne ou sauvegarde inattendue")
        steps.append("patch d'un fichier : archive remplacée, sauvegarde intacte")
        rollback(release)
        assets = release.assets()
        if online_sha() != sha256_file(first) or FAILED not in assets or PREVIOUS in assets:
            raise ReleaseError("essai : après le retour arrière, la sauvegarde n'est pas en ligne")
        steps.append("retour arrière : première archive de nouveau en ligne, archive retirée gardée")
        healthy, problems, _ = online_status(release, now=now)
        if not healthy:
            raise ReleaseError(f"essai : état en ligne incohérent après le retour arrière ({'; '.join(problems)})")
        steps.append("manifeste conforme à l'archive en ligne après le retour arrière")
    return steps


# ============================================
# LIGNE DE COMMANDE
# ============================================


def _read_json(path: str | None) -> dict | None:
    return load_strict(Path(path)) if path and Path(path).exists() else None


def _emit(text: str) -> None:
    print(text)
    target = os.environ.get("GITHUB_STEP_SUMMARY")
    if target:
        with open(target, "a", encoding="utf-8") as fh:
            fh.write(text + "\n")


def online_status(release: Release, max_age_days: float | None = None, now: datetime | None = None) -> tuple[bool, list[str], dict | None]:
    """État de l'archive en ligne d'après son manifeste : (sain, constats, manifeste). Sert au suivi quotidien."""
    now = now or datetime.now(timezone.utc)
    assets = release.assets()
    problems: list[str] = []
    if ARCHIVE not in assets:
        return False, [f"{ARCHIVE} absente de la release"], None
    if MANIFEST not in assets:
        return False, ["aucun manifeste en ligne : archive publiée sans validation"], None
    with tempfile.TemporaryDirectory() as tmp:
        release.download(assets[MANIFEST]["id"], Path(tmp) / MANIFEST)
        manifest = load_strict(Path(tmp) / MANIFEST)
    if (manifest.get("archive") or {}).get("assetId") != assets[ARCHIVE]["id"]:
        problems.append("le manifeste ne décrit pas l'archive en ligne (archive remplacée hors de scripts/release.py)")
    generated = _parse_time((manifest.get("dates") or {}).get("generatedAt"))
    if generated is None:
        problems.append("date de génération inconnue")
    elif max_age_days is not None and (now - generated).total_seconds() > max_age_days * 86400:
        problems.append(f"données générées le {manifest['dates']['generatedAt']} : plus de {max_age_days:g} jours")
    return not problems, problems, manifest


def source_fingerprint(releases: list[dict]) -> dict[str, dict]:
    """Archives de la source qu'un passage lirait maintenant : release → {assets, updatedAt}.

    Même forme et mêmes règles que le bloc `sources` écrit par prepare_data.py dans le manifeste : une archive par
    compétition × saison (une saison close prime sur data-v2-current), plus les références communes.
    """
    by_tag = {r["tag_name"]: {a["name"]: a for a in r.get("assets", [])} for r in releases
              if str(r.get("tag_name", "")).startswith(SOURCE_PREFIX)}
    tags = sorted(by_tag, key=lambda t: t == SOURCE_CURRENT)      # tri stable : data-v2-current en dernier
    chosen: dict[tuple[str, str], tuple[str, str]] = {}
    for tag in tags:
        for name in by_tag[tag]:
            m = TABLES_ASSET.match(name)
            if m and m.group("comp") != "ALL":
                chosen.setdefault((m.group("comp"), m.group("season")), (tag, name))
    sources: dict[str, dict] = {}
    for tag, name in [*chosen.values(), (SOURCE_CURRENT, SOURCE_GLOBAL)]:
        updated = (by_tag.get(tag, {}).get(name) or {}).get("updated_at")
        entry = sources.setdefault(tag, {"assets": 0, "updatedAt": None})
        entry["assets"] += 1
        if updated and (entry["updatedAt"] is None or updated > entry["updatedAt"]):
            entry["updatedAt"] = updated
    return sources


def preflight(release: Release, fingerprint: str | None) -> tuple[bool, str]:
    """La source a-t-elle changé depuis l'archive en ligne ? (à recalculer, raison).

    Un passage n'est évité que si son résultat est déjà en ligne : archive READY décrite par son manifeste, produite
    par le même code de pipeline (pipeline_fingerprint) à partir des mêmes archives de la source, valeurs de marché
    pas plus récentes qu'elle. Toute autre situation, et toute erreur de lecture, demande le passage complet.
    """
    healthy, problems, manifest = online_status(release)
    if not healthy or manifest is None:
        return True, f"archive en ligne à remplacer ({problems[0] if problems else 'manifeste illisible'})"
    if (manifest.get("validation") or {}).get("status") != READY:
        return True, "l'archive en ligne n'est pas READY"
    if not fingerprint or manifest.get("pipelineFingerprint") != fingerprint:
        return True, "le code du pipeline a changé depuis l'archive en ligne, ou son empreinte n'y figure pas"
    recorded = manifest.get("sources") or {}
    live = source_fingerprint(release.all_releases())
    if not recorded or live != recorded:
        changed = sorted(tag for tag in set(live) | set(recorded) if live.get(tag) != recorded.get(tag))
        return True, f"la source a changé depuis l'archive en ligne ({', '.join(changed) or 'archives inconnues du manifeste'})"
    market = release.assets().get(MARKET_VALUES)
    generated = _parse_time((manifest.get("dates") or {}).get("generatedAt"))
    market_at = _parse_time((market or {}).get("updated_at"))
    if market_at is None or generated is None or market_at > generated:
        return True, "valeurs de marché absentes ou plus récentes que l'archive en ligne"
    return False, (f"source inchangée depuis la collecte du {manifest['dates'].get('collectedAt')} et même code de "
                   f"pipeline ({fingerprint[:10]}) : l'archive en ligne ({manifest['dates']['generatedAt']}) est déjà ce résultat")


def _emit_preflight(release: Release, fingerprint: str | None) -> None:
    try:
        changed, reason = preflight(release, fingerprint)
    except Exception as error:   # jamais un nouveau motif d'échec : dans le doute, le passage complet
        changed, reason = True, f"contrôle impossible ({type(error).__name__} : {str(error)[:200]})"
    output = os.environ.get("GITHUB_OUTPUT")
    if output:
        with open(output, "a", encoding="utf-8") as fh:
            fh.write(f"changed={'true' if changed else 'false'}\n")
    if changed:
        _emit(f"Mise à jour à faire : {reason}.")
    else:
        _emit(f"Aucun calcul à refaire : {reason}.")
        print(f"::notice::Passage sans calcul ni publication : {reason}.")


def _emit_status(release: Release, max_age_days: float | None) -> bool:
    healthy, problems, manifest = online_status(release, max_age_days)
    if manifest:
        _emit(summary_markdown(manifest))
        _emit(f"{len(manifest.get('patches', []))} patch(s) depuis la publication.")
    for problem in problems:
        print(f"::error::{problem}")
    return healthy


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    v = sub.add_parser("validate")
    v.add_argument("--data", type=Path, required=True)
    v.add_argument("--previous", type=Path, help="dossier extrait de l'archive en ligne")
    v.add_argument("--build-info", help="dates de la source écrites par prepare_data.py")
    v.add_argument("--previous-manifest", help="manifeste en ligne de l'archive précédente, s'il existe")
    v.add_argument("--manifest", type=Path, required=True)
    v.add_argument("--allow-degraded", action="store_true")
    p = sub.add_parser("publish")
    p.add_argument("--archive", type=Path, required=True)
    p.add_argument("--manifest", type=Path, required=True)
    p.add_argument("--allow-degraded", action="store_true")
    q = sub.add_parser("patch")
    q.add_argument("--file", required=True)
    q.add_argument("--source", type=Path, required=True)
    sub.add_parser("rollback")
    sub.add_parser("drill")
    st = sub.add_parser("status")
    st.add_argument("--max-age-days", type=float, help="code de sortie 3 si la génération en ligne est plus ancienne")
    sub.add_parser("preflight")
    for s in sub.choices.values():
        s.add_argument("--repo", default=os.environ.get("DATA_REPO", DATA_REPO))
        s.add_argument("--release", default=os.environ.get("DATA_RELEASE", DATA_RELEASE))
    args = parser.parse_args(argv)

    try:
        if args.command == "validate":
            manifest = build_manifest(args.data, _read_json(args.build_info))
            previous = build_manifest(args.previous) if args.previous and (args.previous / "index.json").exists() else None
            online = _read_json(args.previous_manifest)
            if previous and online and (online.get("dates") or {}).get("generatedAt") == previous["dates"]["generatedAt"]:
                # Dates de la source de l'archive en ligne : connues de son manifeste seulement
                for key in ("collectedAt", "dataThrough"):
                    previous["dates"][key] = online["dates"].get(key)
            compare(manifest, previous)
            args.manifest.parent.mkdir(parents=True, exist_ok=True)
            args.manifest.write_text(json.dumps(manifest, ensure_ascii=False, indent=1, allow_nan=False), encoding="utf-8")
            _emit(summary_markdown(manifest, previous))
            status = manifest["validation"]["status"]
            if status == BLOCKED:
                print("::error::Archive BLOCKED : rien n'est publié, l'archive en ligne reste servie.")
                return 1
            if status == DEGRADED and not args.allow_degraded:
                print("::error::Archive DEGRADED : non publiée sans accord explicite (relancer le workflow avec allow_degraded).")
                return 2
            return 0
        release = Release(args.repo, args.release)
        if args.command == "publish":
            manifest = publish(release, args.archive, load_strict(args.manifest), args.allow_degraded)
            _emit(f"Archive publiée : {manifest['releaseId']} (asset {manifest['archive']['assetId']}, sha256 {manifest['archive']['sha256'][:16]}…), "
                  f"sauvegarde de l'archive précédente : {PREVIOUS}.")
        elif args.command == "patch":
            done = patch(release, args.file, args.source)
            _emit(f"Fichier {args.file} remplacé dans l'archive en ligne (asset {done['assetId']}).")
        elif args.command == "rollback":
            done = rollback(release)
            _emit(f"Retour arrière : sauvegarde remise en ligne (asset {done['assetId']}) ; archive retirée gardée sous {FAILED}.")
        elif args.command == "drill":
            for step in drill(release):
                _emit(f"- essai réussi : {step}")
        elif args.command == "status":
            return 0 if _emit_status(release, args.max_age_days) else 3
        elif args.command == "preflight":
            _emit_preflight(release, pipeline_fingerprint())
        return 0
    except ReleaseError as error:
        print(f"::error::{error}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
