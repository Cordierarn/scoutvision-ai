"""
ScoutVision AI - Préparation de l'indice de valeur sportive (TPVI)

Lit les tables match par match de toutes les compétitions (archives PitchAPI déjà en cache après
prepare_data.py), calcule le plus-minus de chaque saison (scripts/plus_minus.py) puis l'indice
(scripts/tpvi.py), et écrit :

  public/data/lab/tpvi/index.json         version du modèle, saisons, sources utilisées et exclues
  public/data/lab/tpvi/<saison>.json      un enregistrement par joueur, et les paramètres de la saison
  public/data/lab/tpvi/validation.json    validation chronologique et références simples

Ces fichiers sont sous /data/lab : le serveur ne les remet qu'au propriétaire. Aucune offre ne les contient.
Seules les colonnes de tpvi.TABLE_COLUMNS sont chargées : aucune donnée Transfermarkt ni WhoScored n'est lue.

Usage : python scripts/prepare_tpvi.py        (après scripts/prepare_data.py)
"""

from __future__ import annotations

import io
import json
import sys
import tarfile
import time
from pathlib import Path

import pandas as pd
import pyarrow.parquet as pq

import plus_minus
import tpvi
from prepare_data import CACHE_DIR, OUT_DIR, TABLES_ASSET, app_season, download, list_table_assets, write_json

TPVI_DIR = OUT_DIR / "lab" / "tpvi"


def cached_assets() -> dict[tuple[str, str], tuple[str, str, int | None]]:
    """Archives déjà présentes dans le cache (sans GitHub) : une saison close prime sur data-v2-current."""
    assets: dict[tuple[str, str], tuple[str, str, int | None]] = {}
    tags = sorted((d.name for d in CACHE_DIR.iterdir() if d.is_dir() and d.name.startswith("data-v2-")), key=lambda t: t == "data-v2-current")
    for tag in tags:
        for path in sorted((CACHE_DIR / tag).glob("tables-*.tar")):
            m = TABLES_ASSET.match(path.name)
            if m and m.group("comp") != "ALL":
                assets.setdefault((m.group("comp"), m.group("season")), (tag, path.name, None))
    return assets


def read_allowed(path: Path) -> dict[str, pd.DataFrame]:
    """Tables d'une archive, réduites aux colonnes de la lignée de l'indice."""
    out: dict[str, pd.DataFrame] = {}
    with tarfile.open(path) as tar:
        for member in tar.getmembers():
            table = member.name.split("/", 1)[0]
            if table not in tpvi.TABLE_COLUMNS or not member.name.endswith(".parquet"):
                continue
            pf = pq.ParquetFile(io.BytesIO(tar.extractfile(member).read()))
            cols = [c for c in pf.schema_arrow.names if c in tpvi.TABLE_COLUMNS[table]]
            out[table] = pf.read(columns=cols).to_pandas()
    return out


def load() -> tuple[pd.DataFrame, pd.DataFrame]:
    """Lignes de joueurs et plus-minus de toutes les compétitions et saisons."""
    try:
        assets = list_table_assets()
    except Exception as error:   # noqa: BLE001 - gh absent, hors ligne ou jeton invalide
        assets = cached_assets()
        print(f"  GitHub inaccessible ({type(error).__name__}) : {len(assets)} archives lues depuis le cache", flush=True)
    rows, ratings = [], []
    for (comp, raw_season), (tag, name, size) in sorted(assets.items()):
        tables = read_allowed(download(tag, name, size))
        ps, pm = tables.get("player_season"), tables.get("player_match")
        if ps is None or ps.empty or pm is None or pm.empty:
            continue
        season = app_season(raw_season)
        tier = pd.to_numeric(ps["league_tier"], errors="coerce").dropna() if "league_tier" in ps else pd.Series(dtype=float)
        frame = tpvi.player_rows(pm, comp, season, tier.iloc[0] if len(tier) else None, ps[["team_id", "player_id"]])
        if frame.empty:
            continue
        rows.append(frame)
        fitted = plus_minus.season_ratings(tables)
        if not fitted.empty:
            ratings.append(fitted.assign(comp=comp, season=season))
    if not rows:
        raise SystemExit("aucune archive exploitable : lancer scripts/prepare_data.py d'abord")
    return pd.concat(rows, ignore_index=True), pd.concat(ratings, ignore_index=True)


def current_season(seasons: list[str]) -> str:
    """Saison en cours : celle de l'index de l'app, sinon la plus récente des archives."""
    index = OUT_DIR / "index.json"
    if index.exists():
        ids = [s["id"] for s in json.loads(index.read_text(encoding="utf-8")).get("seasons", [])]
        if ids:
            return max(ids)
    return max(seasons)


def main() -> int:
    start = time.time()
    rows, ratings = load()
    current = current_season(sorted(rows["season"].unique()))
    files = tpvi.artifacts(rows, ratings, current)
    for name, payload in files.items():
        write_json(TPVI_DIR / name, payload)
    for season in files["index.json"]["seasons"]:
        print(f"  {season['id']} : {season['scored']} joueurs notés sur {season['players']}"
              f"{' (provisoire)' if season['provisional'] else ''}", flush=True)
    print(f"TPVI {tpvi.MODEL_VERSION} : {len(files)} fichiers dans {TPVI_DIR} en {time.time() - start:.0f} s", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
