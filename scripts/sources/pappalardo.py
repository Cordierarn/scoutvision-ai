"""
Import historique du « Soccer match event dataset » (Pappalardo, Massucco ; événements Wyscout), figshare
DOI 10.6084/m9.figshare.c.4415000.v5.

Historique seulement (saison 2017/18, Euro 2016, Coupe du monde 2018) : tests de modèles et régression. Les fichiers
sont importés une fois dans une zone séparée et versionnée, contrôlés par l'empreinte MD5 publiée par figshare :

  .cache/sources/historical/pappalardo/v5/<fichier>          tel que publié
  .cache/sources/historical/pappalardo/v5/manifest.json      fichiers, MD5, taille, date d'import, attribution

Jamais présenté comme une donnée actuelle : chaque enregistrement porte `dataset` et `historical: True`, et
`assert_not_current` refuse tout mélange avec des enregistrements actuels. Attribution et DOI : NOTICE.
Licence CC BY 4.0 annoncée par le mandat, non lue sur la page d'accueil (voir le registre des sources) : rien
n'est distribué.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import io
import json
import zipfile
from pathlib import Path

from . import registry
from .http import Fetcher
from .registry import ROOT

VERSION = "v5"
DATASET = "pappalardo-2019-v5"
DOI = "10.6084/m9.figshare.c.4415000.v5"
ATTRIBUTION = ("Pappalardo, L., Cintia, P., Rossi, A. et al. A public data set of spatio-temporal match events in soccer "
               "competitions. Scientific Data 6, 236 (2019). Data: Pappalardo, L.; Massucco, E. Soccer match event dataset, "
               "figshare, https://doi.org/" + DOI)
API = "https://api.figshare.com/v2"
# Articles de la collection importés (les événements, ~ 1,7 Go décompressés, restent à la demande)
ARTICLES = {"matches": 7770422, "teams": 7765310, "competitions": 7765316, "players": 7765196}
DEFAULT_ROOT = ROOT / ".cache" / "sources" / "historical" / "pappalardo" / VERSION


class MixedDatasetError(ValueError):
    pass


class PappalardoImporter:
    source = "pappalardo"

    def __init__(self, fetcher: Fetcher | None = None, download=None, root: Path = DEFAULT_ROOT,
                 now=lambda: dt.datetime.now(dt.timezone.utc), **fetch_kw):
        src = registry.require(self.source, "historical")
        self.http = fetcher or Fetcher(self.source, API, terms_version=src.terms_version, now=now, **fetch_kw)
        self.download = download or _download
        self.root, self.now = Path(root), now

    def import_files(self, articles: dict[str, int] = ARTICLES) -> dict:
        self.root.mkdir(parents=True, exist_ok=True)
        files = []
        for name, art in articles.items():
            meta = self.http.get_json(f"articles/{art}")
            for f in meta.get("files") or []:
                target = self.root / f["name"]
                if not target.exists() or _md5(target.read_bytes()) != f.get("computed_md5"):
                    body = self.download(f["download_url"])
                    if f.get("computed_md5") and _md5(body) != f["computed_md5"]:
                        raise ValueError(f"MD5 différent pour {f['name']}")
                    target.write_bytes(body)
                files.append({"article": art, "part": name, "name": f["name"], "bytes": f["size"], "md5": f.get("computed_md5"),
                              "article_doi": meta.get("doi"), "licence_in_metadata": (meta.get("license") or {}).get("name")})
        manifest = {"dataset": DATASET, "doi": DOI, "version": VERSION, "historical": True, "imported_at": self.now().isoformat(),
                    "attribution": ATTRIBUTION, "files": files}
        (self.root / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False), encoding="utf-8")
        return manifest


def _download(url: str) -> bytes:
    import requests

    r = requests.get(url, timeout=300)
    r.raise_for_status()
    return r.content


def _md5(data: bytes) -> str:
    return hashlib.md5(data, usedforsecurity=False).hexdigest()


def load_matches(root: Path = DEFAULT_ROOT) -> list[dict]:
    """Matchs historiques au modèle canonique, marqués `historical`."""
    out = []
    with zipfile.ZipFile(io.BytesIO((root / "matches.zip").read_bytes())) as z:
        for name in sorted(z.namelist()):
            if not name.endswith(".json"):
                continue
            for m in json.loads(z.read(name)):
                out.append(map_match(m, name.removesuffix(".json").removeprefix("matches_")))
    return out


def map_match(m: dict, competition: str) -> dict:
    teams = m.get("teamsData") or {}
    side = {t.get("side"): (tid, t) for tid, t in teams.items()}
    home, away = side.get("home", (None, {})), side.get("away", (None, {}))
    finished = m.get("status") == "Played"
    return {"dataset": DATASET, "historical": True, "match_id": f"wy:{m.get('wyId')}", "competition": competition,
            "season_id": m.get("seasonId"), "date": (m.get("dateutc") or "")[:10] or None,
            "home_team_id": f"wy:{home[0]}" if home[0] else None, "away_team_id": f"wy:{away[0]}" if away[0] else None,
            "home_goals": home[1].get("score") if finished else None, "away_goals": away[1].get("score") if finished else None,
            "external_ids": {"wyscout": m.get("wyId")}}


def assert_not_current(records: list[dict]) -> None:
    """Refuse un lot qui mêle des enregistrements historiques et actuels."""
    flags = {bool(r.get("historical")) for r in records}
    if len(flags) > 1:
        raise MixedDatasetError("lot mêlant données historiques (Pappalardo) et données actuelles : refusé")
