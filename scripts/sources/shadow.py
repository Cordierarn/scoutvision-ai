"""
Mode fantôme : la release actuelle (A, lue dans public/data) comparée à l'adaptateur (B), champ par champ.

Seuls les matchs connus de la release sont relus dans B (mêmes matchs des deux côtés) ; les matchs joués depuis
sont comptés à part (fraîcheur). Le rapport ne contient que des agrégats et des identifiants opaques, aucun nom.

Divergence critique (bloque toute bascule) : minutes, buts, passes décisives ou titularisations égaux pour moins
de 99 % des joueurs communs ; un joueur présent d'un seul côté au-delà de 1 % ; xG d'un tir écarté de plus de 0,01
ou coordonnées de plus de 0,005 pour plus de 1 % des tirs ; doublon dans B.
"""

from __future__ import annotations

import json
import math
from collections import defaultdict
from pathlib import Path

from .pitchapi import PitchApiAdapter, with_minutes_fallback

THRESHOLD_SHARE = 0.99
MIN_MINUTES_RANK = 450


def load_columnar(path: Path) -> list[dict]:
    d = json.loads(path.read_text(encoding="utf-8"))
    cols = d["columns"]
    return [dict(zip(cols, r)) for r in d["rows"]]


def release_side(data: Path, competition: str, season: str) -> dict:
    players = [r for r in load_columnar(data / "players" / f"{season}.json") if r.get("Competition") == competition]
    shots_file = data / "shots" / season / f"{competition}.json"
    shots = load_columnar(shots_file) if shots_file.exists() else []
    index = json.loads((data / "index.json").read_text(encoding="utf-8"))
    return {"players": players, "shots": shots, "generated_at": index.get("generatedAt"),
            "match_ids": sorted({s["match_id"] for s in shots})}


def adapter_side(api: PitchApiAdapter, league_id: str, api_season: str, match_ids: set[str]) -> dict:
    matches = api.matches(league_id, api_season)
    finished = [m for m in matches if m["status"] == "finished"]
    known = [m for m in finished if m["match_id"] in match_ids]
    stats, shots, lineups = [], [], []
    for m in known:
        rows = api.player_stats(m["match_id"])
        # Repli sur l'analytique seulement quand /players ne donne pas de minutes (même règle que le pipeline)
        stats += with_minutes_fallback(rows, api.advanced_minutes(m["match_id"]) if any(r["minutes"] is None for r in rows) else {})
        shots += api.shots(m["match_id"])
        lineups += api.lineups(m["match_id"])
    return {"matches": matches, "finished": finished, "known": known, "stats": stats, "shots": shots, "lineups": lineups,
            "latest_finished": max((m["date"] for m in finished), default=None)}


MIN_SHARE = 0.4  # règle d'éligibilité du pipeline (PitchApi-big-5 aggregate.py) : 40 % des minutes possibles du club


def aggregate_b(b: dict, min_share: float = MIN_SHARE) -> dict[tuple[str, str], dict]:
    """Totaux de l'adaptateur par couple (joueur, club), comme les lignes de la release, avec l'éligibilité du pipeline."""
    started = {(ln["match_id"], ln["player_id"]) for ln in b["lineups"] if ln["started"]}
    team_matches: dict[str, set] = defaultdict(set)
    agg: dict[tuple, dict] = defaultdict(lambda: {"matches": 0, "starts": 0, "minutes": 0, "goals": 0, "assists": 0, "xg": 0.0,
                                                  "xg_shots": 0.0, "shots": 0, "minutes_null": 0})
    for r in b["stats"]:
        team_matches[r["team_id"]].add(r["match_id"])
        a = agg[(r["player_id"], r["team_id"])]
        a["starts"] += (r["match_id"], r["player_id"]) in started
        if r["minutes"] is None:
            a["minutes_null"] += 1
            continue
        if r["minutes"] > 0:
            a["matches"] += 1
        a["minutes"] += r["minutes"]
        a["goals"] += r.get("goals") or 0
        a["assists"] += r.get("assists") or 0
        # xG du joueur : statistique du fournisseur (non arrondie), comme la release ; la somme des tirs est gardée à part
        a["xg"] += r.get("expected_goals") or 0.0
    for sh in b["shots"]:
        a = agg[(sh["player_id"], sh["team_id"])]
        a["shots"] += 1
        a["xg_shots"] += sh["xg"] or 0.0
    for (pid, tid), a in agg.items():
        a["eligible"] = a["minutes"] >= min_share * 90 * len(team_matches.get(tid, ()))
    return dict(agg)


def _rank(values: list[float]) -> list[float]:
    order = sorted(range(len(values)), key=lambda i: values[i])
    ranks = [0.0] * len(values)
    i = 0
    while i < len(order):
        j = i
        while j + 1 < len(order) and values[order[j + 1]] == values[order[i]]:
            j += 1
        for k in range(i, j + 1):
            ranks[order[k]] = (i + j) / 2
        i = j + 1
    return ranks


def spearman(a: list[float], b: list[float]) -> float | None:
    if len(a) < 3:
        return None
    ra, rb = _rank(a), _rank(b)
    ma, mb = sum(ra) / len(ra), sum(rb) / len(rb)
    cov = sum((x - ma) * (y - mb) for x, y in zip(ra, rb))
    va, vb = math.sqrt(sum((x - ma) ** 2 for x in ra)), math.sqrt(sum((y - mb) ** 2 for y in rb))
    return round(cov / (va * vb), 4) if va and vb else None


def compare(a: dict, b: dict) -> dict:
    pa = {(p["Player ID"], p["Team ID"]): p for p in a["players"]}
    allb = aggregate_b(b)
    pb = {k: v for k, v in allb.items() if v["eligible"]}
    common = sorted(set(pa) & set(pb))
    report: dict = {"rows_release": len(pa), "rows_adapter_eligible": len(pb), "rows_common": len(common),
                    "only_release": len(set(pa) - set(pb)), "only_adapter": len(set(pb) - set(pa)),
                    "adapter_ineligible": len(allb) - len(pb), "fields": {}}
    fields = {"minutes": "Minutes played", "goals": "Goals", "assists": "Assists", "starts": "Starts", "matches": "Matches played"}
    for kb, ka in fields.items():
        nulls = sum(1 for pid in common if pa[pid].get(ka) is None)
        pairs = [(pa[pid].get(ka), pb[pid][kb]) for pid in common if pa[pid].get(ka) is not None]
        equal = sum(1 for x, y in pairs if abs(float(x) - float(y)) < 0.5)
        report["fields"][kb] = {"release_nulls": nulls, "compared": len(pairs), "equal_share": round(equal / len(pairs), 4) if pairs else None,
                                "mae": round(sum(abs(float(x) - float(y)) for x, y in pairs) / len(pairs), 3) if pairs else None}
    xg_pairs = [(pa[pid].get("xG"), pb[pid]["xg"]) for pid in common if pa[pid].get("xG") is not None]
    report["fields"]["xg"] = {"compared": len(xg_pairs),
                              "within_0_005": round(sum(1 for x, y in xg_pairs if abs(x - y) <= 0.005) / len(xg_pairs), 4) if xg_pairs else None,
                              "mae": round(sum(abs(x - y) for x, y in xg_pairs) / len(xg_pairs), 4) if xg_pairs else None}
    # Rangs des métriques par 90 (même population : minutes ≥ 450 des deux côtés)
    ranked = [pid for pid in common if (pa[pid].get("Minutes played") or 0) >= MIN_MINUTES_RANK and pb[pid]["minutes"] >= MIN_MINUTES_RANK]
    ranks = {}
    for total, kb in (("Goals", "goals"), ("xG", "xg")):
        # Par 90 brut des deux côtés (totaux de la release / minutes) : ne dépend que de la donnée
        pairs = [(90 * pa[pid][total] / pa[pid]["Minutes played"], 90 * pb[pid][kb] / pb[pid]["minutes"])
                 for pid in ranked if pa[pid].get(total) is not None]
        ranks[f"{total} per 90 (raw)"] = {"players": len(pairs), "spearman": spearman([x for x, _ in pairs], [y for _, y in pairs])}
    for col, kb in (("Goals per 90", "goals"), ("xG per 90", "xg"), ("Shots per 90", "shots")):
        # Valeur livrée (lissée par le pipeline) contre le par 90 brut de l'adaptateur : l'écart mesure le lissage
        pairs = [(pa[pid][col], 90 * pb[pid][kb] / pb[pid]["minutes"]) for pid in ranked if pa[pid].get(col) is not None]
        ranks[f"{col} (delivered, smoothed)"] = {"players": len(pairs), "spearman": spearman([x for x, _ in pairs], [y for _, y in pairs])}
        # Percentile livré (rôle × niveau × saison) contre la valeur livrée, dans chaque groupe de poste
        groups = defaultdict(list)
        for pid in ranked:
            if pa[pid].get(f"{col} pct") is not None and pa[pid].get(col) is not None:
                groups[(pa[pid].get("Position"), pa[pid].get("League tier"))].append((pa[pid][f"{col} pct"], pa[pid][col]))
        rho = [spearman([x for x, _ in g], [y for _, y in g]) for g in groups.values() if len(g) >= 10]
        rho = [r for r in rho if r is not None]
        ranks[f"{col} pct vs delivered, within position and level"] = {"groups": len(rho), "min_spearman": min(rho) if rho else None}
    report["ranks"] = ranks
    # Tirs : appariés par identifiant (release : <match>_<tir>)
    sa = {s["id"]: s for s in a["shots"]}
    sb = {f"{s['match_id']}_{s['shot_id']}": s for s in b["shots"]}
    both = sorted(set(sa) & set(sb))
    xg_off = sum(1 for k in both if sa[k]["xG"] is not None and sb[k]["xg"] is not None and abs(sa[k]["xG"] - sb[k]["xg"]) > 0.01)
    xy_off = sum(1 for k in both if None not in (sa[k]["X"], sa[k]["Y"], sb[k]["x_norm"], sb[k]["y_norm"])
                 and max(abs(sa[k]["X"] - sb[k]["x_norm"]), abs(sa[k]["Y"] - sb[k]["y_norm"])) > 0.005)
    xgot_null_a = sum(1 for k in both if sa[k].get("xGOT") is None)
    xgot_null_b = sum(1 for k in both if sb[k].get("xgot") is None)
    report["shots"] = {"release": len(sa), "adapter": len(sb), "common": len(both), "only_release": len(set(sa) - set(sb)),
                       "only_adapter": len(set(sb) - set(sa)), "xg_off_0_01": xg_off, "xy_off_0_005": xy_off,
                       "xgot_null_release": xgot_null_a, "xgot_null_adapter": xgot_null_b}
    dup = len(b["stats"]) - len({(r["match_id"], r["player_id"]) for r in b["stats"]})
    report["adapter_quality"] = {"duplicate_player_match": dup,
                                 "player_match_minutes_null": sum(1 for r in b["stats"] if r["minutes"] is None),
                                 "player_match_minutes_from_advanced": sum(1 for r in b["stats"] if r.get("minutes_source") == "advanced"),
                                 "starters_without_slot": sum(1 for ln in b["lineups"] if ln["started"] and ln["pitch_x"] is None),
                                 "lineup_rows": len(b["lineups"])}
    report["freshness"] = {"release_generated_at": a["generated_at"], "release_matches": len(a["match_ids"]),
                           "adapter_finished": len(b["finished"]), "adapter_scheduled": len(b["matches"]) - len(b["finished"]),
                           "adapter_known_matches": len(b["known"]), "adapter_latest_finished": b["latest_finished"]}
    report["critical"] = critical(report)
    return report


def critical(r: dict) -> list[str]:
    out = []
    for k in ("minutes", "goals", "assists", "starts"):
        share = r["fields"][k]["equal_share"]
        if share is not None and share < THRESHOLD_SHARE:
            out.append(f"{k}: {share:.2%} equal")
    if r["rows_common"] and max(r["only_release"], r["only_adapter"]) / r["rows_common"] > 0.01:
        out.append(f"rows on one side only: release {r['only_release']}, adapter {r['only_adapter']}")
    s = r["shots"]
    if s["common"] and (s["xg_off_0_01"] / s["common"] > 0.01 or s["xy_off_0_005"] / s["common"] > 0.01):
        out.append(f"shots: xG off {s['xg_off_0_01']}, xy off {s['xy_off_0_005']} of {s['common']}")
    if r["adapter_quality"]["duplicate_player_match"]:
        out.append("duplicates in adapter")
    return out
