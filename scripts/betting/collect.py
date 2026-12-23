"""
Collecte des cotes d'un passage du cycle, tenue par le quota réel d'OddsPapi.

  cd scripts
  python3 -m betting.collect run [--max-requests N] [--no-history]   un passage : compte, rencontres, cotes, historiques
  python3 -m betting.collect annotate                                état de la collecte ajouté à l'artefact exporté
  python3 -m betting.collect status                                  dernier état connu, sans appel

Pourquoi : le 3 décembre 2026 l'abonnement OddsPapi est passé de « normal » (5 000 requêtes par mois) à « free » (250). Le
cycle dépensait 12 requêtes par passage, 48 par jour : le quota a été épuisé en cinq jours et demi, puis chaque passage
s'arrêtait avant le règlement et l'export. Ici, c'est le serveur (`/account`, jamais décompté) qui dit ce qui reste, et le
passage ne dépense que sa part du jour :

- lots de cinq compétitions par requête (`client.MAX_TOURNAMENTS_PER_CALL`) : onze compétitions = trois requêtes ;
- budget du jour = (reste − réserve) / jours avant la remise à zéro, recalculé à chaque passage ;
- plan large : toutes les compétitions à chaque passage, comme avant ; plan serré : le passage de référence (le premier à partir
  de 09 h UTC, celui du relevé sharp) d'abord, puis les compétitions jouées dans les 24 h ; rien avant 09 h, où aucune
  référence sharp ne validerait un pari ;
- une compétition relevée il y a moins d'une heure n'est pas redemandée (reprise après interruption) ;
- historiques des matchs terminés : non décomptés, dès que le quota n'est pas épuisé.

Code de sortie 1 si un appel a échoué (clé refusée, panne, réponse illisible) : ce qui a été reçu est écrit et l'état le dit.
Un quota épuisé ou serré n'est pas un échec : il est signalé en avertissement et affiché (`status` de l'état).
État : `.research/betting/collect_state.json`, publié avec l'archive ; aucune cote ni aucun nom de club.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import sys
from dataclasses import dataclass, field
from pathlib import Path

import pandas as pd

from . import COMPETITIONS, RESEARCH, ROOT
from .client import FIXTURE_WINDOW_DAYS, MAX_TOURNAMENTS_PER_CALL, OddsPapiClient, OddsPapiError, QuotaExceeded
from .cycle import SLOTS

STATE = RESEARCH / "collect_state.json"
EXPORT = ROOT / "public" / "data" / "forecast" / "suggestions" / "index.json"
DAYS = 7                                    # horizon des cotes (product.UPCOMING_DAYS)
SOON = dt.timedelta(hours=24)               # fenêtre du relevé sharp (sharpfeed.DAILY_HOURS) : seule à pouvoir valider un pari
MAIN_FROM = dt.time(9, 0)                   # passage de référence du jour (sharpfeed.DAILY_NOT_BEFORE)
REUSE = dt.timedelta(hours=1)               # une compétition relevée il y a moins d'une heure n'est pas redemandée
RESERVE = 3                                 # gardées : un quota épuisé ferme aussi les historiques, pourtant non décomptés
FIXTURES_EVERY = dt.timedelta(hours=20)     # relecture des rencontres (reports, horaires) quand le budget est serré
FIXTURES_MIN_AHEAD = dt.timedelta(days=2)   # rencontres connues trop proches : relecture prioritaire
HISTORY_MAX = 200                           # historiques par passage (environ 6,5 s chacun)
ALERT = 0.8                                 # part du quota à partir de laquelle un avertissement est écrit
UTC = dt.timezone.utc


# ----- quota -----

def next_month(now: dt.datetime) -> dt.datetime:
    return (now.replace(day=1, hour=0, minute=0, second=0, microsecond=0) + dt.timedelta(days=32)).replace(day=1)


def subscription(account: dict, now: dt.datetime) -> dict:
    """Plan actif lu dans `/account` : nom, limite, consommation, remise à zéro (le 1er du mois à 00 h UTC pour le plan gratuit,
    le renouvellement pour un plan payant)."""
    sub = next((s for s in account.get("subscriptions") or [] if s.get("is_active")), None)
    if not sub or sub.get("request_limit") is None or sub.get("request_count") is None:
        raise OddsPapiError("Compte OddsPapi sans abonnement actif lisible : quota inconnu, aucune requête décomptée.")
    until = pd.Timestamp(sub["valid_until"]) if sub.get("valid_until") else None
    if until is not None and until.tzinfo is None:
        until = until.tz_localize("UTC")
    monthly = next_month(now)
    paid = sub.get("plan") != "free" and until is not None and until.to_pydatetime() > now
    resets = until.to_pydatetime() if paid else monthly
    return {"plan": sub.get("plan"), "limit": int(sub["request_limit"]), "used": int(sub["request_count"]), "resetsAt": resets.astimezone(UTC)}


# ----- décision d'un passage (pure, testée sans réseau) -----

def requests_for(n: int) -> int:
    return math.ceil(n / MAX_TOURNAMENTS_PER_CALL)


def day_budget(remaining: int, spent_today: int, now: dt.datetime, resets_at: dt.datetime) -> int:
    """Requêtes encore permises aujourd'hui : part égale du reste (hors réserve) sur les jours avant la remise à zéro."""
    days = max(1, (resets_at.date() - now.date()).days + (1 if resets_at.time() > dt.time(0, 0) else 0))
    return max(0, remaining - RESERVE + spent_today) // days - spent_today


def slots_left(now: dt.datetime) -> int:
    """Passages planifiés restants aujourd'hui, celui-ci compris."""
    return 1 + sum(1 for h, m in SLOTS if dt.time(h, m) > now.time())


def by_kickoff(fixtures: pd.DataFrame, now: dt.datetime, horizon: dt.timedelta) -> list[str]:
    """Compétitions ayant une rencontre à venir dans la fenêtre, dans l'ordre du prochain coup d'envoi."""
    if fixtures.empty:
        return []
    start = pd.to_datetime(fixtures["start_time"], utc=True)
    f = fixtures[(fixtures["status_id"] == 0) & (start >= pd.Timestamp(now)) & (start <= pd.Timestamp(now + horizon)) & fixtures["competition"].isin(COMPETITIONS)]
    return list(f.sort_values("start_time")["competition"].drop_duplicates())


@dataclass
class Plan:
    competitions: list[str] = field(default_factory=list)     # à relever maintenant, dans l'ordre
    level: str = "none"                                       # full | partial | none
    reason: str = ""


def generous(budget: int, now: dt.datetime, full: int) -> bool:
    """Plan large : toutes les compétitions et les rencontres à chaque passage restant du jour."""
    return budget >= slots_left(now) * (requests_for(full) + 1)


def fixtures_due(fixtures: pd.DataFrame, last_call: dt.datetime | None, budget: int, usable: int, now: dt.datetime, main_done: bool) -> bool:
    """Faut-il relire les rencontres (une requête) ? Toujours sur un plan large ; sinon une fois par jour au passage de référence, et
    dès que l'archive ne connaît plus les rencontres des deux jours à venir."""
    if usable < 1:
        return False
    if generous(budget, now, len(COMPETITIONS)):
        return True
    ahead = None if fixtures.empty else pd.to_datetime(fixtures["start_time"], utc=True).max().to_pydatetime() - now
    if ahead is None or ahead < FIXTURES_MIN_AHEAD:
        return last_call is None or now - last_call >= FIXTURES_EVERY
    main = now.time() >= MAIN_FROM and not main_done
    return main and budget >= 2 and (last_call is None or now - last_call >= FIXTURES_EVERY)


def plan_odds(fixtures: pd.DataFrame, pulls: dict[str, str], budget: int, usable: int, now: dt.datetime, main_done: bool, soon_window: dt.timedelta = SOON) -> Plan:
    """Compétitions à relever à ce passage. `budget` : requêtes permises aujourd'hui ; `usable` : reste hors réserve."""
    fresh = {c for c, at in pulls.items() if dt.timedelta(0) <= now - dt.datetime.fromisoformat(at) < REUSE}
    full = [c for c in by_kickoff(fixtures, now, dt.timedelta(days=DAYS)) if c not in fresh]
    soon = [c for c in by_kickoff(fixtures, now, soon_window) if c not in fresh]
    if not full:
        return Plan(reason="cotes relevées il y a moins d'une heure" if fresh else f"aucune rencontre connue sous {DAYS} jours")
    need = requests_for(len(full))
    if usable < 1:
        return Plan(reason="quota épuisé jusqu'à la remise à zéro")
    if budget >= slots_left(now) * need:
        return Plan(full, "full", "budget suffisant pour tous les passages du jour")
    if now.time() < MAIN_FROM:
        return Plan(reason="budget gardé pour le passage de référence, à partir de 09 h UTC")
    if not main_done and min(budget, usable) >= need:
        return Plan(full, "full", "passage de référence du jour")
    # passage de référence au moins une requête si un match est proche ; ensuite, part égale du budget entre les passages restants
    allowed = max(1, budget) if not main_done else (max(1, budget // slots_left(now)) if budget >= 1 else 0)
    allowed = min(allowed, usable)
    if not soon:
        return Plan(reason=f"aucune rencontre dans les {soon_window.total_seconds() / 3600:g} h")
    if allowed < 1:
        return Plan(reason="budget du jour dépensé")
    room = allowed * MAX_TOURNAMENTS_PER_CALL if allowed < requests_for(len(soon)) else requests_for(len(soon)) * MAX_TOURNAMENTS_PER_CALL
    chosen = (soon + [c for c in full if c not in soon])[:room]        # une requête incomplète est remplie : même coût
    return Plan(chosen, "full" if len(chosen) == len(full) else "partial", "budget serré : compétitions aux coups d'envoi les plus proches")


def fixtures_window(fixtures: pd.DataFrame, now: dt.datetime) -> tuple[dt.datetime, dt.datetime]:
    """Fenêtre d'une requête (10 jours) : depuis la veille, pour relire les statuts et les reports."""
    start = dt.datetime.combine(now.date() - dt.timedelta(days=1), dt.time(0), tzinfo=UTC)
    return start, start + dt.timedelta(days=FIXTURE_WINDOW_DAYS)


def missing_window(gap: list[str] | None, fixtures: pd.DataFrame, now: dt.datetime) -> list[str] | None:
    """Jours passés dont les rencontres n'ont jamais été lues (panne de plus d'une semaine) : [début, fin[, dates ISO. Relus
    plus tard, une requête à la fois, sur un budget large ; les historiques de ces matchs restent alors récupérables."""
    today = now.date() - dt.timedelta(days=1)
    known = None if fixtures.empty else pd.to_datetime(fixtures["start_time"], utc=True).max().date() + dt.timedelta(days=1)
    if gap is None and known is not None and known < today:
        return [known.isoformat(), today.isoformat()]
    return gap


# ----- état -----

def load_state(path: Path = STATE) -> dict:
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}


def save_state(state: dict, path: Path = STATE) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1), encoding="utf-8")
    os.replace(tmp, path)


def warn(message: str) -> None:
    print(f"::warning::{message}", flush=True)


# ----- un passage -----

def run(client: OddsPapiClient, now: dt.datetime, *, max_requests: int | None = None, history: bool = True, soon: dt.timedelta = SOON, state_path: Path = STATE) -> int:
    """Un passage ; renvoie le code de sortie. L'état est écrit après chaque étape : un passage interrompu reprend où il était."""
    from . import cycle, fetch
    state = load_state(state_path)
    last = {"at": now.isoformat(timespec="seconds"), "level": "none", "reason": "", "competitions": [], "withoutOdds": [], "requests": 0, "errors": []}
    state["last"] = last
    errors: list[str] = last["errors"]

    def fail(step: str, exc: Exception) -> None:
        errors.append(f"{step} : {client.redact(str(exc))[:200]}")
        print(f"::error::{errors[-1]}", flush=True)

    # 1. le serveur dit ce qui reste ; sans lui, aucune requête décomptée
    try:
        sub = subscription(client.account(), now)
    except Exception as exc:
        fail("compte OddsPapi", exc)
        last["reason"] = "quota inconnu : compte OddsPapi illisible"
        save_state(state, state_path)
        return 1
    previous = state.get("quota") or {}
    if previous.get("plan") and previous["plan"] != sub["plan"]:
        warn(f"Le plan OddsPapi est passé de « {previous['plan']} » ({previous.get('limit')} requêtes) à « {sub['plan']} » ({sub['limit']} requêtes).")
    q = client.quota
    q.used, q.budget = sub["used"], sub["limit"]
    q.save()
    today = now.date().isoformat()
    day = state.get("day") or {}
    if day.get("date") != today or q.used < day.get("usedAtStart", 0):
        day = {"date": today, "usedAtStart": q.used, "mainDone": day.get("mainDone", False) if day.get("date") == today else False}
    state["day"] = day
    start_used = q.used
    cap = q.remaining if max_requests is None else max_requests

    def usable() -> int:
        return min(q.remaining - RESERVE, cap - (q.used - start_used))

    def budget() -> int:
        return min(day_budget(q.remaining, q.used - day["usedAtStart"], now, sub["resetsAt"]), max(0, usable()))

    def checkpoint() -> None:
        last["requests"] = q.used - start_used
        state["quota"] = {"plan": sub["plan"], "limit": q.budget, "used": q.used, "resetsAt": sub["resetsAt"].isoformat(timespec="seconds"), "checkedAt": last["at"]}
        save_state(state, state_path)

    print(f"OddsPapi : plan {sub['plan']}, {q.used}/{q.budget} requêtes, remise à zéro le {sub['resetsAt']:%Y-%m-%d %H:%M} UTC ; {budget()} permises aujourd'hui", flush=True)
    checkpoint()

    # 2. rencontres
    fx = fetch.load_fixtures()
    gap = missing_window(state.get("fixturesGap"), fx, now)
    state["fixturesGap"] = gap
    asked = dt.datetime.fromisoformat(state["fixturesAt"]) if state.get("fixturesAt") else None
    try:
        if fixtures_due(fx, asked, budget(), usable(), now, day["mainDone"]):
            start, end = fixtures_window(fx, now)
            fx = fetch.read_fixtures(client, start, end)
            state["fixturesAt"] = now.isoformat(timespec="seconds")
        if gap and budget() >= requests_for(len(COMPETITIONS)) + 2:      # rattrapage : jamais au détriment des cotes du jour
            a = dt.datetime.fromisoformat(gap[0]).replace(tzinfo=UTC)
            b = min(a + dt.timedelta(days=FIXTURE_WINDOW_DAYS), dt.datetime.fromisoformat(gap[1]).replace(tzinfo=UTC))
            fx = fetch.read_fixtures(client, a, b)
            state["fixturesGap"] = None if b.date().isoformat() >= gap[1] else [b.date().isoformat(), gap[1]]
    except QuotaExceeded as exc:
        warn(str(exc))
    except Exception as exc:
        fail("rencontres", exc)
    checkpoint()

    # 3. cotes courantes, un lot (une requête) à la fois, écrit et noté aussitôt
    pulls = state.setdefault("pulls", {})
    plan = plan_odds(fx, pulls, budget(), usable(), now, day["mainDone"], soon)
    last.update(level=plan.level, reason=plan.reason)
    wanted = by_kickoff(fx, now, dt.timedelta(days=DAYS))
    found = 0
    for i in range(0, len(plan.competitions), MAX_TOURNAMENTS_PER_CALL):
        batch = plan.competitions[i:i + MAX_TOURNAMENTS_PER_CALL]
        try:
            out = fetch.store_current_odds(client, batch, now, DAYS)
        except QuotaExceeded as exc:
            warn(str(exc))
            last.update(level="partial" if last["competitions"] else "none", reason="quota épuisé pendant le passage")
            break
        except Exception as exc:
            fail("cotes", exc)
            last.update(level="partial" if last["competitions"] else "none", reason="cotes interrompues par une erreur")
            break
        found += sum(out["fixtures"].values())
        for comp in batch:
            pulls[comp] = now.isoformat(timespec="seconds")
        last["competitions"] += batch
        last["withoutOdds"] += [c for c in batch if not out["fixtures"][c]]
        checkpoint()
    if now.time() >= MAIN_FROM and not errors and (last["competitions"] or not wanted):
        day["mainDone"] = True
    print(f"Cotes : {len(last['competitions'])}/{len(wanted)} compétition(s) relevée(s) ({last['reason']}), {found} rencontres sous {DAYS} jours avec cotes", flush=True)
    if last["withoutOdds"]:
        warn(f"Aucune cote Winamax reçue pour : {', '.join(last['withoutOdds'])}")

    # 4. historiques des matchs terminés (non décomptés)
    if history and q.remaining > 0 and not any(e.startswith("cotes") for e in errors):
        todo = fetch.history_todo(fetch.presume_finished(fx, pd.Timestamp(now)), cycle._snapshot_index(), fetch.load_history_fetched(), COMPETITIONS)
        if len(todo):
            print(f"{len(todo)} matchs terminés sans historique complet, {min(len(todo), HISTORY_MAX)} demandés (environ 6,5 s chacun)", flush=True)
            out = fetch.fetch_histories(client, todo, HISTORY_MAX, fetch.load_history_fetched())
            print(f"Historiques : {out['asked']} reçus, {out['missing']} sans cote Winamax, {out['pending']} non terminés d'après OddsPapi, {out['added']} relevés ajoutés", flush=True)
            if isinstance(out["error"], QuotaExceeded):
                warn(str(out["error"]))
            elif out["error"] is not None:
                fail("historiques", out["error"])
    checkpoint()
    if q.budget and q.used / q.budget >= ALERT:
        warn(f"OddsPapi : {q.used}/{q.budget} requêtes consommées, remise à zéro le {sub['resetsAt']:%Y-%m-%d}.")
    summary(state)
    return 1 if errors else 0


def summary(state: dict) -> None:
    """Résumé du passage dans l'onglet Actions (quotas et effectifs seulement)."""
    path = os.environ.get("GITHUB_STEP_SUMMARY")
    if not path:
        return
    c = public_state(state)
    q = c["quota"] or {}
    lines = [f"### Collecte des cotes : {STATUS_LABELS[c['status']]}", "", c["reason"] or "", "",
             f"- OddsPapi : {q.get('used')}/{q.get('limit')} requêtes (plan {q.get('plan')}), {state['last']['requests']} à ce passage, remise à zéro le {str(q.get('resetsAt'))[:10]}",
             f"- Compétitions relevées : {', '.join(c['refreshed']) or 'aucune'}", ""]
    with open(path, "a", encoding="utf-8") as f:
        f.write("\n".join(lines) + "\n")


# ----- état remis à l'interface -----

STATUS_LABELS = {"complete": "complète", "limited": "limitée par le quota", "exhausted": "quota épuisé", "error": "en erreur", "unknown": "état inconnu"}


def public_state(state: dict) -> dict:
    """État de la collecte publié avec les suggestions : jamais une cote, un nom de club ni un détail d'erreur."""
    last, q = state.get("last"), state.get("quota")
    if not last:
        return {"status": "unknown", "at": None, "refreshed": [], "reason": None, "lastPullAt": None, "quota": None}
    if last["errors"]:
        status = "error"
    elif q and q["limit"] - q["used"] <= RESERVE and last["level"] != "full":
        status = "exhausted"
    else:
        status = "complete" if last["level"] == "full" else "limited"
    pulls = state.get("pulls") or {}
    return {"status": status, "at": last["at"], "refreshed": last["competitions"], "reason": None if status == "error" else last["reason"],
            "lastPullAt": max(pulls.values()) if pulls else None,
            "quota": None if not q else {k: q[k] for k in ("plan", "limit", "used", "resetsAt")}}


def annotate(state: dict, path: Path = EXPORT) -> dict:
    """Ajoute `collection` à l'artefact des suggestions déjà exporté ; le moteur et son export ne changent pas."""
    payload = json.loads(path.read_text(encoding="utf-8"))
    payload["collection"] = public_state(state)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, path)
    return payload["collection"]


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run")
    r.add_argument("--max-requests", type=int, help="plafond de requêtes décomptées pour ce passage (essai)")
    r.add_argument("--soon-hours", type=float, default=SOON.total_seconds() / 3600, help="fenêtre des compétitions prioritaires (essai)")
    r.add_argument("--no-history", action="store_true", help="ne pas demander les historiques")
    sub.add_parser("annotate")
    sub.add_parser("status")
    args = parser.parse_args(argv)
    if args.cmd == "run":
        from .catalogue import CATALOGUE
        from .fetch import archive_lock
        RESEARCH.mkdir(parents=True, exist_ok=True)
        if not CATALOGUE.exists():
            print("Catalogue des marchés absent de l'archive : il sera demandé une fois (une requête).")
        with archive_lock():
            return run(OddsPapiClient(max_attempts=2), dt.datetime.now(UTC), max_requests=args.max_requests, history=not args.no_history, soon=dt.timedelta(hours=args.soon_hours))
    state = load_state()
    print(json.dumps(annotate(state) if args.cmd == "annotate" else public_state(state), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
