"""
Commandes du paquet sources (phase 5G). Toutes, sauf `registry` et `baseline`, exigent TESSERA_SOURCES=shadow.

  cd scripts && python3 -m sources registry                                  # validation du registre (aucun réseau)
  cd scripts && python3 -m sources baseline                                  # base de référence de public/data
  TESSERA_SOURCES=shadow python3 -m sources shadow --competition ENG --league l_… --season 2026-27 --api-season 2026/2027
  TESSERA_SOURCES=shadow python3 -m sources reconcile --competition ENG --league l_… --season 2025-26 --api-season 2025/2026
  TESSERA_SOURCES=shadow python3 -m sources wikidata --competition ENG --season 2026-27 [--limit 300]
  TESSERA_SOURCES=shadow python3 -m sources pappalardo
  TESSERA_SOURCES=shadow python3 -m sources biography [--origins player_birth.parquet]   # phase 5H, toute la base
  TESSERA_SOURCES=shadow TESSERA_BIOGRAPHY=candidate python3 -m sources biography        # … et copie candidate
  cd scripts && python3 -m sources biography-rollback                        # contrôle du retour arrière (aucun réseau)

Rapports (agrégats seulement, aucun nom) : .research/sources/ (ignoré par Git).
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

from . import flags, registry
from .registry import ROOT

DATA = ROOT / "public" / "data"
OUT = ROOT / ".research" / "sources"


def _write(name: str, payload: dict) -> Path:
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / name
    path.write_text(json.dumps(payload, indent=1, ensure_ascii=False, default=str), encoding="utf-8")
    print(f"→ {path.relative_to(ROOT)}")
    return path


def cmd_registry(_args) -> int:
    errors = registry.validate(registry.load())
    for e in errors:
        print(f"✗ {e}")
    print("registre cohérent" if not errors else f"{len(errors)} erreur(s)")
    return 1 if errors else 0


def baseline(data: Path = DATA) -> dict:
    """Volumes et champs non nuls par saison, sans nom ni valeur individuelle."""
    from .shadow import load_columnar

    index = json.loads((data / "index.json").read_text(encoding="utf-8"))
    seasons = {}
    for f in sorted((data / "players").glob("*.json")):
        rows = load_columnar(f)
        cols = list(rows[0].keys()) if rows else []
        seasons[f.stem] = {"rows": len(rows), "players": len({r["Player ID"] for r in rows}),
                           "teams": len({r["Team ID"] for r in rows}), "competitions": len({r["Competition"] for r in rows}),
                           "columns": len(cols), "non_null": {c: sum(r[c] is not None for r in rows) for c in cols}}
    files = Counter()
    size = Counter()
    for p in data.rglob("*.json"):
        top = p.relative_to(data).parts[0]
        files[top] += 1
        size[top] += p.stat().st_size
    return {"generated_at": index.get("generatedAt"), "source": index.get("source"), "has_market_values": index.get("hasMarketValues"),
            "seasons": seasons, "files": dict(files), "bytes": dict(size)}


def cmd_baseline(_args) -> int:
    _write("baseline.json", baseline())
    return 0


def cmd_shadow(args) -> int:
    flags.require_shadow()
    from .pitchapi import PitchApiAdapter
    from .raw import RawZone
    from .shadow import adapter_side, compare, release_side

    a = release_side(DATA, args.competition, args.season)
    api = PitchApiAdapter(raw=RawZone(), cache_ttl=args.cache_ttl)
    b = adapter_side(api, args.league, args.api_season, set(a["match_ids"]))
    report = compare(a, b)
    report.update({"competition": args.competition, "season": args.season, "http": api.http.stats, "quota_alerts": api.http.quota.alerts})
    _write(f"shadow-{args.competition}-{args.season}.json", report)
    print(json.dumps({"critical": report["critical"], "http": api.http.stats}, ensure_ascii=False))
    return 0


def cmd_reconcile(args) -> int:
    flags.require_shadow()
    from .openfootball import OpenFootballAdapter, reconcile
    from .pitchapi import PitchApiAdapter
    from .raw import RawZone

    primary = PitchApiAdapter(raw=RawZone(), cache_ttl=args.cache_ttl).matches(args.league, args.api_season)
    external = OpenFootballAdapter(raw=RawZone(), cache_ttl=args.cache_ttl).matches(args.competition, args.season)
    report = reconcile(primary, external)
    report["issues"] = {k: v[:20] for k, v in report["issues"].items()}  # échantillon ; les comptes sont complets
    report.update({"competition": args.competition, "season": args.season})
    _write(f"reconcile-{args.competition}-{args.season}.json", report)
    print(json.dumps({"state": report["state"], "counts": report["issue_counts"]}, ensure_ascii=False))
    return 0


def cmd_wikidata(args) -> int:
    flags.require_shadow()
    from .raw import RawZone
    from .shadow import load_columnar
    from .wikidata import WikidataAdapter, link_players, merge

    rows = [r for r in load_columnar(DATA / "players" / f"{args.season}.json") if r["Competition"] == args.competition]
    rows = sorted(rows, key=lambda r: r["Player ID"])[: args.limit or None]
    players = [{"player_id": r["Player ID"], "name": r["Player"], "teams": [r["Team"]], "country": r.get("Passport country")} for r in rows]
    cands = WikidataAdapter(raw=RawZone(), cache_ttl=args.cache_ttl).candidates([p["name"] for p in players])
    imap = link_players(players, cands)
    accepted = imap.accepted("player", "wikidata")
    by_qid = {c["qid"]: c for c in cands}
    stats = Counter()
    for r in rows:
        qid = accepted.get(r["Player ID"])
        stats["players"] += 1
        if not qid:
            continue
        c = by_qid[qid]
        stats["linked"] += 1
        for field, cur, cand in (("dob", r.get("Birth date"), c["dob"]), ("height", r.get("Height"), c["height_cm"]),
                                 ("foot", r.get("Foot"), c["foot"])):
            cur = round(cur) if isinstance(cur, float) else cur
            if cand is not None:
                stats[f"{field}_available"] += 1
            if cur is None and cand is not None:
                stats[f"{field}_fills_missing"] += 1
            if cur is not None and cand is not None:
                stats[f"{field}_compared"] += 1
                stats[f"{field}_equal"] += int(cur == cand)
            _, conflict = merge(cur, "legacy", cand, c.get("dob_refs", 0) > 0 or field != "dob")
            if conflict:
                stats[f"{field}_conflicts"] += 1
        stats["dob_referenced"] += int(c["dob"] is not None and c["dob_refs"] > 0)
    report = {"competition": args.competition, "season": args.season, "candidates": len(cands), "identity": imap.summary(), "coverage": dict(stats)}
    _write(f"wikidata-{args.competition}-{args.season}.json", report)
    print(json.dumps(report["coverage"], ensure_ascii=False))
    return 0


def cmd_pappalardo(_args) -> int:
    flags.require_shadow()
    from .pappalardo import PappalardoImporter, assert_not_current, load_matches

    manifest = PappalardoImporter().import_files()
    matches = load_matches()
    assert_not_current(matches)
    by_comp = Counter(m["competition"] for m in matches)
    report = {"manifest": manifest, "matches": len(matches), "by_competition": dict(by_comp),
              "with_score": sum(m["home_goals"] is not None for m in matches), "dates": [min(m["date"] for m in matches), max(m["date"] for m in matches)]}
    _write("pappalardo-import.json", report)
    print(json.dumps({k: report[k] for k in ("matches", "by_competition", "dates")}, ensure_ascii=False))
    return 0


def cmd_biography(args) -> int:
    flags.require_shadow()
    candidate = flags.biography_mode() == "candidate"
    from . import biography as bio, biography_store as store
    from .raw import RawZone
    from .wikidata import WikidataAdapter
    from .wikidata_facts import FactsReader

    adapter = WikidataAdapter(raw=RawZone(), cache_ttl=args.cache_ttl, timeout=65.0)
    started = adapter.now()
    players, teams = bio.load_players(DATA)
    items, _, club_map = bio.collect(FactsReader(adapter), players, teams)
    by_name = bio.candidates_by_name(items)
    decisions = {pid: bio.decide_identity(p, bio.candidates_of(p, items, by_name), club_map) for pid, p in players.items()}
    bio.resolve_collisions(decisions)
    records = bio.migrate(players, decisions, items, read_origins(args.origins) if args.origins else None)
    store.write_jsonl(store.OUT / "records.jsonl", records)
    base = store.baseline(DATA)
    report = {"release_generated_at": json.loads((DATA / "index.json").read_text(encoding="utf-8")).get("generatedAt"),
              "started_at": started.isoformat(), "seconds": round((adapter.now() - started).total_seconds()), "http": adapter.http.stats,
              "candidate_items": len(items), "clubs": {"tessera": len(teams), "mapped": len(club_map)},
              "baseline": base, "total": store.summarize(records), "agreement": bio.agreement(players, decisions, items),
              **store.by_group(records, players, base["latest_season"])}
    if candidate:
        report["candidate"] = store.build_candidate(DATA, records, store.OUT / "candidate", started.isoformat())["changes"]
    store.write_json(store.OUT / "report.json", report)
    print(json.dumps({k: report[k] for k in ("seconds", "http", "clubs", "total", "agreement") if k in report}, ensure_ascii=False, indent=1))
    return 0


def read_origins(path: str) -> dict[tuple[str, str], str]:
    """Origine d'une date actuelle, par (joueur, date) : colonne `match` de player_birth (archive du pipeline privé, lecture seule)."""
    import pandas as pd

    df = pd.read_parquet(path, columns=["player_id", "birth_date", "match"]).dropna(subset=["birth_date"])
    return {(pid, d): "transfermarkt" if m.startswith("transfermarkt") else "wikidata"
            for pid, d, m in zip(df["player_id"], df["birth_date"], df["match"])}


def cmd_biography_rollback(_args) -> int:
    from . import biography_store as store

    if not (store.OUT / "candidate" / "manifest.json").exists():
        print("aucune copie candidate : rien à annuler", file=sys.stderr)
        return 1
    result = store.check_rollback(DATA, store.OUT / "candidate")
    print(json.dumps(result, indent=1))
    return 0 if result and all(all(v.values()) for v in result.values()) else 1


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="sources", description="Sources de données football (phase 5G)")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("registry").set_defaults(fn=cmd_registry)
    sub.add_parser("baseline").set_defaults(fn=cmd_baseline)
    for name, fn in (("shadow", cmd_shadow), ("reconcile", cmd_reconcile)):
        p = sub.add_parser(name)
        p.add_argument("--competition", required=True)
        p.add_argument("--league", required=True, help="identifiant PitchAPI de la compétition")
        p.add_argument("--season", required=True, help="saison de la release (2026-27, 2026)")
        p.add_argument("--api-season", required=True, help="saison de l'API (2026/2027, 2026)")
        p.add_argument("--cache-ttl", type=float, default=86400.0)
        p.set_defaults(fn=fn)
    p = sub.add_parser("wikidata")
    p.add_argument("--competition", required=True)
    p.add_argument("--season", required=True)
    p.add_argument("--limit", type=int, default=0)
    p.add_argument("--cache-ttl", type=float, default=86400.0)
    p.set_defaults(fn=cmd_wikidata)
    sub.add_parser("pappalardo").set_defaults(fn=cmd_pappalardo)
    p = sub.add_parser("biography")
    p.add_argument("--origins", help="player_birth.parquet du pipeline privé : origine de chaque date actuelle")
    p.add_argument("--cache-ttl", type=float, default=30 * 86400.0)
    p.set_defaults(fn=cmd_biography)
    sub.add_parser("biography-rollback").set_defaults(fn=cmd_biography_rollback)
    args = ap.parse_args(argv)
    try:
        return args.fn(args)
    except flags.SourcesDisabled as exc:
        print(exc, file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
