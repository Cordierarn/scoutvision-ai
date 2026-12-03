"""
ScoutVision AI - Étude du TPVI hybride (indice v1.0 et note de match du fournisseur)

Relit les archives PitchAPI en cache, recalcule l'indice v1.0 tel quel (scripts/tpvi.py), puis compare les
candidats hybrides (scripts/tpvi_hybrid.py) et écrit un seul fichier de recherche :

  public/data/lab/tpvi-hybrid/research.json    audit de la note, comparaison des candidats, gardiens, décision

Aucun indice par joueur n'est écrit et les fichiers de public/data/lab/tpvi ne sont pas touchés. Le fichier est
sous /data/lab : le serveur ne le remet qu'au propriétaire. Étude à la demande, hors des workflows planifiés.

Usage : python scripts/prepare_tpvi_hybrid.py        (après scripts/prepare_data.py ; environ quatre minutes)
"""

from __future__ import annotations

import io
import sys
import tarfile
import time
from pathlib import Path

import pandas as pd
import pyarrow.parquet as pq

import plus_minus
import tpvi
import tpvi_hybrid
from prepare_data import OUT_DIR, app_season, download, list_table_assets, write_json
from prepare_tpvi import cached_assets

HYBRID_DIR = OUT_DIR / "lab" / "tpvi-hybrid"


def read_tables(path: Path) -> tuple[dict[str, pd.DataFrame], pd.DataFrame]:
    """Tables de la lignée de l'indice v1.0, et player_match réduit aux colonnes de l'étude."""
    base: dict[str, pd.DataFrame] = {}
    study = pd.DataFrame()
    with tarfile.open(path) as tar:
        for member in tar.getmembers():
            table = member.name.split("/", 1)[0]
            if table not in tpvi.TABLE_COLUMNS or not member.name.endswith(".parquet"):
                continue
            pf = pq.ParquetFile(io.BytesIO(tar.extractfile(member).read()))
            names = pf.schema_arrow.names
            base[table] = pf.read(columns=[c for c in names if c in tpvi.TABLE_COLUMNS[table]]).to_pandas()
            if table == "player_match":
                study = pf.read(columns=[c for c in names if c in tpvi_hybrid.TABLE_COLUMNS[table]]).to_pandas()
    return base, study


def load():
    """Lignes de l'indice, plus-minus, note par joueur, lignes de gardien et sommes d'audit des matchs."""
    try:
        assets = list_table_assets()
    except Exception as error:   # noqa: BLE001 - gh absent, hors ligne ou jeton invalide
        assets = cached_assets()
        print(f"  GitHub inaccessible ({type(error).__name__}) : {len(assets)} archives lues depuis le cache", flush=True)
    rows, pm_ratings, ratings, keepers, audits = [], [], [], [], []
    for (comp, raw_season), (tag, name, size) in sorted(assets.items()):
        tables, study = read_tables(download(tag, name, size))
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
            pm_ratings.append(fitted.assign(comp=comp, season=season))
        extra = tpvi_hybrid.match_rows(study, comp, season)
        eligible = ps[["team_id", "player_id"]].drop_duplicates()
        if not extra["rating"].empty:
            ratings.append(extra["rating"])
        if not extra["goalkeepers"].empty:
            keepers.append(extra["goalkeepers"].merge(eligible, on=["team_id", "player_id"]))
        audits.append(extra["audit"])
    if not rows:
        raise SystemExit("aucune archive exploitable : lancer scripts/prepare_data.py d'abord")
    concat = lambda parts: pd.concat(parts, ignore_index=True) if parts else pd.DataFrame()      # noqa: E731
    return concat(rows), concat(pm_ratings), concat(ratings), concat(keepers), tpvi_hybrid.merge_audits(audits)


def main() -> int:
    start = time.time()
    rows, pm_ratings, ratings, keepers, audit = load()
    print(f"  données chargées en {time.time() - start:.0f} s : {len(rows)} lignes de joueurs", flush=True)
    result = tpvi_hybrid.report(rows, pm_ratings, ratings, keepers, audit)
    write_json(HYBRID_DIR / "research.json", result)
    sel = result["selection"]
    print(f"  hybride {sel['challenger']} contre {sel['baseline']} : gain {sel['gain']['all']} (tous), {sel['gain']['changed_club']} (changement de club)", flush=True)
    print(f"  critères : {sel['criteria']}", flush=True)
    print(f"Étude {tpvi_hybrid.MODEL_VERSION} : décision {sel['decision']}, écrite dans {HYBRID_DIR} en {time.time() - start:.0f} s", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
