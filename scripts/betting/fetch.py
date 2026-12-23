"""
Ligne de commande du Labo paris, phase 1 (tout sous .research/betting/, ignoré par Git) :

  cd scripts
  python3 -m betting.fetch status [--account]              compteur local du quota (et compteur serveur, 1 requête)
  python3 -m betting.fetch fixtures --from 2026-07-01 --to 2026-11-10
                                                           rencontres Big 5 (1 requête par fenêtre de 10 jours)
  python3 -m betting.fetch upcoming --days 7 --refresh-stale 2 --max-requests 60   # + match par match pour les rencontres non rafraîchies
  python3 -m betting.fetch history --max-requests 20 [--since 2026-10-01] [--competitions ENG,ESP] [--refresh-players | --refresh-sharp]
                                                           historique Winamax complet des matchs terminés dont l'archive
                                                           ne va pas jusqu'au coup d'envoi (un relevé « à venir » ne suffit
                                                           pas), du plus récent au plus ancien (1 requête par match) ;
                                                           --refresh-players redemande les matchs archivés sans marché joueur
                                                           --refresh-sharp redemande ceux archivés sans Pinnacle ni Betfair (référence, CLV)
  python3 -m betting.fetch snapshot                        relevé courant des rencontres à venir (1 requête par lot de 5 tournois)
  python3 -m betting.fetch upcoming [--days 7] [--per-fixture]  cotes courantes des rencontres à venir (1 requête par lot de 5 tournois)
  python3 -m betting.fetch views                           vues dérivées premier / H−24 / H−1 / dernier avant coup d'envoi
  python3 -m betting.fetch match                           appariement avec les matchs PitchAPI (alias appris)

La clé est lue dans ODDSPAPI_API_KEY ou .env.local ; elle n'est jamais affichée.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
from contextlib import contextmanager
from pathlib import Path

import pandas as pd

from . import BOOKMAKER, BOOKMAKERS, COMPETITIONS, RESEARCH, ROOT, SHARP_BOOKMAKERS, TOURNAMENTS
from . import archive, matching
from .client import FixtureNotFinished, OddsPapiClient, QuotaExceeded

FIXTURES = RESEARCH / "fixtures.parquet"
ODDS = RESEARCH / "odds"
VIEWS = RESEARCH / "views"
MATCHES = RESEARCH / "matches.parquet"
HISTORY_FETCHED = RESEARCH / "history_fetched.json"     # {fixture_id: date de la demande} : historique demandé après le coup d'envoi
STATUS_FINISHED = 2


@contextmanager
def archive_lock(path: Path = RESEARCH / ".lock"):
    """Un seul processus écrit l'archive à la fois : une commande concurrente s'arrête avec un message clair."""
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
    except FileExistsError:
        raise SystemExit(f"Archive verrouillée par une autre commande ({path}). Attendre sa fin, ou supprimer le verrou si elle a été interrompue.")
    try:
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
        yield
    finally:
        path.unlink(missing_ok=True)


def _odds_path(competition: str, season: str) -> Path:
    return ODDS / competition / f"{season}.parquet"


def load_fixtures() -> pd.DataFrame:
    return pd.read_parquet(FIXTURES) if FIXTURES.exists() else pd.DataFrame(columns=archive.FIXTURE_COLUMNS)


def load_snapshots(competitions=COMPETITIONS) -> pd.DataFrame:
    frames = [pd.read_parquet(p) for c in competitions for p in sorted((ODDS / c).glob("*.parquet"))] if ODDS.exists() else []
    return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame(columns=archive.SNAPSHOT_COLUMNS)


def cmd_status(args) -> int:
    client = OddsPapiClient()
    q = client.quota
    print(f"Quota local {q.month} : {q.used} utilisées / {q.budget} (reste {q.remaining})")
    if args.account:
        acc = client.account()
        sub = next((s for s in acc.get("subscriptions", []) if s.get("is_active")), {})
        print(f"Serveur : plan {sub.get('plan')} · {sub.get('request_count')} / {sub.get('request_limit')}")
        if args.sync and sub.get("request_count") is not None:
            q.used, q.budget = int(sub["request_count"]), int(sub.get("request_limit") or q.budget)
            q.save()
            print(f"Compteur local aligné sur le serveur : {q.used}/{q.budget}")
    return 0


def read_fixtures(client: OddsPapiClient, start: dt.datetime, end: dt.datetime) -> pd.DataFrame:
    """Lit les rencontres des compétitions du Labo entre `start` et `end` (une requête par fenêtre de 10 jours), les fusionne à
    l'archive et renvoie toutes les rencontres connues. Le catalogue des marchés est constitué au premier passage."""
    from .catalogue import load as load_catalogue
    load_catalogue(client=client)  # catalogue des marchés conservé dans l'archive (les suggestions n'ont alors plus besoin de la clé)
    raw = client.fixtures(start, end)
    comp_of = {tid: c for c, tid in TOURNAMENTS.items()}
    rows = archive.fixture_rows([f for f in raw if int(f["tournamentId"]) in comp_of], comp_of, season="")
    if not rows.empty:
        rows["season"] = rows["start_time"].map(archive.season_of)
    merged = archive.write_fixtures(rows, FIXTURES)
    print(f"{len(rows)} rencontres du Labo du {start:%Y-%m-%d} au {end:%Y-%m-%d}, {len(merged)} au total", flush=True)
    return merged


def cmd_fixtures(args) -> int:
    client = OddsPapiClient()
    start = dt.datetime.fromisoformat(args.start).replace(tzinfo=dt.timezone.utc)
    end = dt.datetime.fromisoformat(args.end).replace(tzinfo=dt.timezone.utc)
    read_fixtures(client, start, end)
    print(f"{client.calls} appels, {client.cache_hits} relus du cache ; quota {client.quota.used}/{client.quota.budget}")
    return 0


def player_props_enabled(client: OddsPapiClient) -> bool | None:
    """Lit l'option « player props » de Winamax FR dans le compte (appel non décompté) et l'affiche."""
    try:
        acc = client.account()
        sub = next((s for s in acc.get("subscriptions", []) if s.get("is_active")), {})
        flag = sub.get("bookmakers", {}).get(BOOKMAKER, {}).get("has_player_props")
    except Exception as exc:  # le compte n'est pas indispensable à l'archivage
        print(f"Compte OddsPapi illisible ({client.redact(str(exc))[:80]}) : option marchés joueurs inconnue")
        return None
    print(f"Marchés joueurs Winamax FR ({BOOKMAKER}) dans le plan : {'oui' if flag else 'non'}")
    return bool(flag)


class SnapshotBuffer:
    """Regroupe les relevés par fichier de saison : chaque `write_snapshots` relit et réécrit tout le fichier,
    une écriture par match coûte donc plusieurs secondes une fois l'archive volumineuse."""

    def __init__(self, every: int = 50) -> None:
        self.every, self.pending, self.count, self.added = every, {}, 0, 0

    def add(self, snaps: pd.DataFrame, path: Path) -> None:
        if snaps.empty:
            return
        self.pending.setdefault(path, []).append(snaps)
        self.count += 1
        if self.count >= self.every:
            self.flush()

    def flush(self) -> int:
        for path, frames in self.pending.items():
            self.added += archive.write_snapshots(pd.concat(frames, ignore_index=True), path)
        self.pending, self.count = {}, 0
        return self.added


def team_markets(snaps: pd.DataFrame) -> pd.DataFrame:
    """Relevés utiles au Labo : les marchés joueurs (hors périmètre, jamais lus par le moteur) ne sont pas archivés. Le plan
    gratuit d'OddsPapi les sert, le plan payant ne les servait pas : l'archive reste homogène."""
    return snaps[snaps["player_id"].isna()] if not snaps.empty else snaps


def load_history_fetched(path: Path = HISTORY_FETCHED) -> dict[str, str]:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def save_history_fetched(fetched: dict[str, str], path: Path = HISTORY_FETCHED) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(fetched, ensure_ascii=False, indent=0, sort_keys=True), encoding="utf-8")


def history_todo(fixtures: pd.DataFrame, snaps: pd.DataFrame, fetched: dict[str, str], competitions) -> pd.DataFrame:
    """Matchs terminés dont l'historique Winamax complet (jusqu'au coup d'envoi) n'est pas archivé. Un relevé pris avant le
    match (`upcoming`, `--refresh-stale`) ne suffit pas : l'historique est complet quand l'archive contient un relevé
    Winamax postérieur au coup d'envoi (`/historical-odds` les inclut), ou quand il a été demandé après le coup d'envoi
    (`fetched`, pour ne pas redemander sans fin un match dont l'historique s'arrête avant)."""
    finished = fixtures[(fixtures["status_id"] == STATUS_FINISHED) & fixtures["competition"].isin(list(competitions))]
    if finished.empty:
        return finished
    start = finished.set_index("fixture_id")["start_time"]
    w = snaps[(snaps["bookmaker"] == BOOKMAKER) & snaps["fixture_id"].isin(start.index)]
    after = w[pd.to_datetime(w["created_at"], utc=True) >= w["fixture_id"].map(start)]
    complete = set(after["fixture_id"].unique())
    complete |= {f for f, at in fetched.items() if f in start.index and pd.Timestamp(at) >= start[f]}
    return finished[~finished["fixture_id"].isin(complete)]


PRESUMED_FINISHED = pd.Timedelta(hours=3)       # coup d'envoi passé de 3 h : la rencontre est presque toujours terminée
PRESUMED_WINDOW = pd.Timedelta(days=10)         # au-delà, une rencontre sans statut final a été reportée ou annulée


def presume_finished(fixtures: pd.DataFrame, now: pd.Timestamp) -> pd.DataFrame:
    """Rencontres dont le statut final n'a pas été relu mais dont le coup d'envoi date de 3 h à 10 jours : traitées comme
    terminées pour demander leur historique (non décompté), sans dépenser une requête pour relire leur statut. C'est le serveur
    qui tranche : il refuse l'historique d'une rencontre non terminée (`FixtureNotFinished`)."""
    start = pd.to_datetime(fixtures["start_time"], utc=True)
    due = fixtures["status_id"].isin([0, 1]) & (start < now - PRESUMED_FINISHED) & (start >= now - PRESUMED_WINDOW)
    return fixtures.assign(status_id=fixtures["status_id"].where(~due, STATUS_FINISHED))


def fetch_histories(client: OddsPapiClient, todo: pd.DataFrame, limit: int, fetched: dict[str, str], players: bool = False) -> dict:
    """Historiques complets des rencontres de `todo` (du plus récent au plus ancien), écrits par lots ; `fetched` est enrichi
    après l'écriture. Une rencontre que le serveur ne tient pas pour terminée est sautée et sera redemandée. Un échec est rendu
    dans `error`, après écriture de ce qui a été reçu. `players` : garder aussi les marchés joueurs (`--refresh-players`)."""
    count, missing, pending, error, seen = 0, 0, 0, None, {}
    buffer = SnapshotBuffer()
    for f in todo.sort_values("start_time", ascending=False).head(limit).itertuples(index=False):
        try:
            payload = client.historical_odds(f.fixture_id, list(BOOKMAKERS))
        except FixtureNotFinished:
            pending += 1
            continue
        except Exception as exc:  # quota, réseau, clé : ce qui est déjà reçu est écrit, l'erreur remonte à l'appelant
            error = exc
            break
        count += 1
        if count % 25 == 0:
            print(f"  {count} matchs archivés…", flush=True)
        if payload is not None:
            snaps = archive.flatten_historical(payload)
            buffer.add(snaps if players else team_markets(snaps), _odds_path(f.competition, f.season))
        else:
            missing += 1
        seen[str(f.fixture_id)] = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
    added = buffer.flush()
    fetched.update(seen)                   # après l'écriture des relevés : un passage interrompu redemande ses matchs
    save_history_fetched(fetched)
    return {"asked": count, "missing": missing, "pending": pending, "added": added, "error": error}


def store_current_odds(client: OddsPapiClient, competitions, now: dt.datetime, days: float) -> dict:
    """Cotes courantes d'un lot de compétitions, écrites aussitôt : {rencontres sous `days` jours avec cotes, par compétition}
    et relevés ajoutés. Datées de l'heure de l'appel."""
    comp_of = {TOURNAMENTS[c]: c for c in competitions}
    horizon = pd.Timestamp(now) + pd.Timedelta(days=days)
    kept, buffer = {c: 0 for c in competitions}, SnapshotBuffer(every=10_000)
    for f in client.odds_by_tournaments(list(comp_of), list(BOOKMAKERS)):
        start, comp = pd.Timestamp(f["startTime"]), comp_of.get(int(f["tournamentId"]))
        if comp is None or not (pd.Timestamp(now) <= start <= horizon):
            continue
        snaps = team_markets(archive.flatten_live(f, now, stamp="observed"))
        if snaps.empty:
            continue
        kept[comp] += 1
        buffer.add(snaps, _odds_path(comp, archive.season_of(start)))
    return {"fixtures": kept, "added": buffer.flush()}


def cmd_history(args) -> int:
    client = OddsPapiClient()
    props = player_props_enabled(client)
    if args.refresh_players and not props:
        print("--refresh-players refusé : l'option marchés joueurs n'est pas active sur Winamax FR, la passe serait inutile.")
        return 2
    fx = load_fixtures()
    comps = args.competitions.split(",") if args.competitions else list(COMPETITIONS)
    snaps = load_snapshots(comps)
    if args.refresh_players:
        # matchs archivés sans aucun marché joueur (plan sans « player props » au moment de l'appel) : à redemander
        done = set(snaps.loc[snaps["player_id"].notna(), "fixture_id"].unique())
    elif getattr(args, "refresh_sharp", False):
        # matchs archivés avant la collecte des bookmakers de référence (Pinnacle, Betfair) : à redemander, la
        # même requête rapporte les trois bookmakers (le CLV et le rejeu en ont besoin)
        done = set(snaps.loc[snaps["bookmaker"].isin(SHARP_BOOKMAKERS), "fixture_id"].unique())
    else:
        done = None
    fetched = load_history_fetched()
    if done is None:
        todo = history_todo(fx, snaps, fetched, comps)
    else:
        todo = fx[(fx["status_id"] == STATUS_FINISHED) & fx["competition"].isin(comps) & ~fx["fixture_id"].isin(done)]
    if args.since:
        todo = todo[todo["start_time"] >= pd.Timestamp(args.since, tz="UTC")]
    print(f"{len(todo)} matchs terminés sans historique complet jusqu'au coup d'envoi, {args.max_requests} au plus pour cette exécution "
          f"(environ 6,5 s par match, non décomptés)", flush=True)
    out = fetch_histories(client, todo, args.max_requests, fetched, players=args.refresh_players)
    print(f"{out['asked']} matchs demandés, {out['missing']} sans historique Winamax, {out['added']} relevés ajoutés ; quota {client.quota.used}/{client.quota.budget}")
    if out["error"] is not None:
        print(str(out["error"]))
    return 0 if out["error"] is None or isinstance(out["error"], QuotaExceeded) else 1


def cmd_upcoming(args) -> int:
    """Cotes courantes des rencontres à venir : une requête /odds-by-tournaments par lot de cinq tournois (décomptée), datées
    de l'heure du relevé. `--per-fixture` : ancien mode, /historical-odds match par match (non décompté, environ 6,5 s par
    rencontre ; refusé par le plan gratuit avant la fin du match). Le cycle passe par `betting.collect`, qui tient le quota."""
    client = OddsPapiClient()
    player_props_enabled(client)
    if args.per_fixture:
        return _upcoming_per_fixture(client, args)
    try:
        out = store_current_odds(client, COMPETITIONS, dt.datetime.now(dt.timezone.utc), args.days)
    except QuotaExceeded as exc:
        print(str(exc))
        return 1
    print(f"{sum(out['fixtures'].values())} rencontres à venir sous {args.days} jours avec cotes ({len(COMPETITIONS)} tournois), "
          f"{out['added']} relevés ajoutés ; quota {client.quota.used}/{client.quota.budget}")
    if args.refresh_stale is not None:
        _refresh_stale(client, args)
    return 0


def stale_fixtures(fixtures: pd.DataFrame, last_seen: pd.Series, now: pd.Timestamp, days: int, hours: float) -> pd.DataFrame:
    """Rencontres à venir sous `days` jours dont le dernier relevé Winamax (`last_seen`, indexée par fixture_id) date de
    plus de `hours` heures, ou qui n'ont jamais été relevées. `/odds-by-tournaments` ne renvoie pas toute la fenêtre
    (constaté : 56 rencontres sous 72 h le 5 novembre 2026, 90 sous 127 h le 3) : les autres resteraient périmées."""
    todo = fixtures[(fixtures["status_id"] == 0) & (fixtures["start_time"] >= now) & (fixtures["start_time"] <= now + pd.Timedelta(days=days))]
    if last_seen.empty:
        return todo.sort_values("start_time")
    fresh = todo["fixture_id"].map(last_seen).ge(now - pd.Timedelta(hours=hours)).fillna(False)
    return todo[~fresh].sort_values("start_time")


def last_winamax_snapshot(competitions=COMPETITIONS) -> pd.Series:
    """Date du dernier relevé Winamax par rencontre (colonnes minimales : l'archive est volumineuse)."""
    frames = [pd.read_parquet(p, columns=["fixture_id", "bookmaker", "created_at"]) for c in competitions for p in sorted((ODDS / c).glob("*.parquet"))] if ODDS.exists() else []
    if not frames:
        return pd.Series(dtype="datetime64[ns, UTC]")
    df = pd.concat(frames, ignore_index=True)
    return df[df["bookmaker"] == BOOKMAKER].groupby("fixture_id")["created_at"].max()


def _refresh_stale(client: OddsPapiClient, args) -> None:
    now = pd.Timestamp.now(tz="UTC")
    todo = stale_fixtures(load_fixtures(), last_winamax_snapshot(), now, args.days, args.refresh_stale)
    if todo.empty:
        print(f"Toutes les rencontres sous {args.days} jours ont un relevé Winamax de moins de {args.refresh_stale:g} h")
        return
    fetched, buffer = 0, SnapshotBuffer()
    print(f"{len(todo)} rencontres sous {args.days} jours sans relevé Winamax depuis {args.refresh_stale:g} h : relevé match par match (environ 6,5 s chacune)", flush=True)
    for f in todo.head(args.max_requests).itertuples(index=False):
        try:
            payload = client.historical_odds(f.fixture_id, list(BOOKMAKERS))
        except (QuotaExceeded, FixtureNotFinished) as exc:      # plan gratuit : pas d'historique avant la fin du match
            print(str(exc)); break
        fetched += 1
        if payload is None:
            continue
        buffer.add(team_markets(archive.flatten_historical(payload)), _odds_path(f.competition, f.season))
    added = buffer.flush()
    print(f"{fetched} rencontres périmées relevées, {added} relevés ajoutés ; quota {client.quota.used}/{client.quota.budget}")


def _upcoming_per_fixture(client: OddsPapiClient, args) -> int:
    fx = load_fixtures()
    now = pd.Timestamp.now(tz="UTC")
    todo = fx[(fx["status_id"] == 0) & (fx["start_time"] >= now) & (fx["start_time"] <= now + pd.Timedelta(days=args.days))].sort_values("start_time")
    fetched, buffer = 0, SnapshotBuffer()
    print(f"{len(todo)} rencontres à venir sous {args.days} jours (environ 6,5 s par rencontre)", flush=True)
    for f in todo.head(args.max_requests).itertuples(index=False):
        try:
            payload = client.historical_odds(f.fixture_id, list(BOOKMAKERS))
        except (QuotaExceeded, FixtureNotFinished) as exc:      # plan gratuit : pas d'historique avant la fin du match
            print(str(exc)); break
        fetched += 1
        if fetched % 25 == 0:
            print(f"  {fetched} rencontres relevées…", flush=True)
        if payload is None:
            continue
        buffer.add(team_markets(archive.flatten_historical(payload)), _odds_path(f.competition, f.season))
    added = buffer.flush()
    print(f"{len(todo)} rencontres à venir sous {args.days} jours, {fetched} demandées, {added} relevés ajoutés ; quota {client.quota.used}/{client.quota.budget}")
    return 0


def cmd_snapshot(args) -> int:
    client = OddsPapiClient()
    player_props_enabled(client)
    comp_of = {tid: c for c, tid in TOURNAMENTS.items()}
    now = dt.datetime.now(dt.timezone.utc)
    fixtures = client.odds_by_tournaments([TOURNAMENTS[c] for c in COMPETITIONS], list(BOOKMAKERS))
    rows = archive.fixture_rows(fixtures, comp_of, season="")
    if not rows.empty:
        rows["season"] = rows["start_time"].map(archive.season_of)
        archive.write_fixtures(rows, FIXTURES)
    buffer = SnapshotBuffer(every=10_000)
    for f in fixtures:
        start = pd.Timestamp(f["startTime"])
        buffer.add(archive.flatten_live(f, now), _odds_path(comp_of[int(f["tournamentId"])], archive.season_of(start)))
    added = buffer.flush()
    print(f"{len(fixtures)} rencontres à venir, {added} relevés ajoutés ; quota {client.quota.used}/{client.quota.budget}")
    return 0


def cmd_views(args) -> int:
    fx = load_fixtures()
    total = 0
    for comp in COMPETITIONS:
        for p in sorted((ODDS / comp).glob("*.parquet")) if (ODDS / comp).exists() else []:
            views = archive.derived_views(pd.read_parquet(p), fx)
            out = VIEWS / comp / p.name
            out.parent.mkdir(parents=True, exist_ok=True)
            views.to_parquet(out, index=False)
            total += len(views)
    print(f"{total} lignes de vues dérivées dans {VIEWS}")
    return 0


def pitchapi_matches() -> pd.DataFrame:
    """Matchs PitchAPI Big 5 : joués (dataset point-in-time) et à venir (forecast.json)."""
    frames = []
    replay = ROOT / ".research" / "forecast" / "replay_pitchapi.parquet"
    if replay.exists():
        d = pd.read_parquet(replay, columns=["match_id", "competition", "kickoff_utc", "home_team_name", "away_team_name"])
        frames.append(d[d["competition"].isin(COMPETITIONS)])
    forecast = ROOT / "public" / "data" / "forecast.json"
    if forecast.exists():
        ms = json.loads(forecast.read_text(encoding="utf-8")).get("matches", [])
        frames.append(pd.DataFrame([{"match_id": m["match_id"], "competition": m["competition"], "kickoff_utc": pd.Timestamp(m["date"]),
                                     "home_team_name": m["home"], "away_team_name": m["away"]} for m in ms if m["competition"] in COMPETITIONS]))
    if not frames:
        return pd.DataFrame(columns=["match_id", "competition", "kickoff_utc", "home_team_name", "away_team_name"])
    df = pd.concat(frames, ignore_index=True).drop_duplicates("match_id")
    df["kickoff_utc"] = pd.to_datetime(df["kickoff_utc"], utc=True)
    return df


def cmd_match(args) -> int:
    fx = load_fixtures()
    matches = pitchapi_matches()
    aliases = matching.load_aliases()
    matched, failures = matching.match_fixtures(fx, matches, aliases)
    aliases = matching.learn_aliases(matched, fx, matches, aliases)
    matching.save_aliases(aliases)
    matched.to_parquet(MATCHES, index=False)
    failures.to_parquet(RESEARCH / "match_failures.parquet", index=False)
    n = len(matches)
    print(f"{len(matched)} appariés sur {n} ({len(matched) / max(n, 1) * 100:.1f} %), {len(failures)} échecs : {failures['reason'].value_counts().to_dict()} ; {len(aliases)} alias")
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("status"); p.add_argument("--account", action="store_true"); p.add_argument("--sync", action="store_true"); p.set_defaults(fn=cmd_status)
    p = sub.add_parser("fixtures"); p.add_argument("--from", dest="start", required=True); p.add_argument("--to", dest="end", required=True); p.set_defaults(fn=cmd_fixtures)
    p = sub.add_parser("history"); p.add_argument("--max-requests", type=int, default=10); p.add_argument("--since"); p.add_argument("--competitions"); p.add_argument("--refresh-players", action="store_true"); p.add_argument("--refresh-sharp", action="store_true"); p.set_defaults(fn=cmd_history)
    p = sub.add_parser("snapshot"); p.set_defaults(fn=cmd_snapshot)
    p = sub.add_parser("upcoming"); p.add_argument("--days", type=int, default=7); p.add_argument("--max-requests", type=int, default=200); p.add_argument("--per-fixture", action="store_true")
    p.add_argument("--refresh-stale", type=float, metavar="HEURES", help="après le passage par tournoi, relève match par match les rencontres de la fenêtre sans relevé Winamax depuis HEURES heures (non décompté)")
    p.set_defaults(fn=cmd_upcoming)
    p = sub.add_parser("views"); p.set_defaults(fn=cmd_views)
    p = sub.add_parser("match"); p.set_defaults(fn=cmd_match)
    args = parser.parse_args(argv)
    RESEARCH.mkdir(parents=True, exist_ok=True)
    if args.cmd in ("fixtures", "history", "snapshot", "upcoming", "views", "match"):
        with archive_lock():
            return args.fn(args)
    return args.fn(args)


if __name__ == "__main__":
    sys.exit(main())
