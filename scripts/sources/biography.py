"""
Migration biographique vers Wikidata, en mode fantôme (phase 5H) : identité, faits, comparaison avec la release.

  1. `load_players`        joueurs de la release (toutes saisons et petits temps de jeu), clubs par saison
  2. `map_clubs`           clubs Tessera ↔ QID, par vote des joueurs au nom identique, puis par nom de club
  3. `decide_identity`     une décision par joueur : HIGH_CONFIDENCE, AMBIGUOUS, NO_MATCH, CONFLICT
  4. `migrate`             un dossier par joueur : ancienne valeur, nouvelle valeur, provenance, statut, date

Règles :
  - un nom seul ne rattache jamais personne : il faut un club commun à la même époque ; un club sans date ne suffit qu'avec
    la nationalité et si personne d'autre ne porte ce nom ;
  - l'ancienne date de naissance n'est pas une preuve d'identité. Elle ne sert qu'à signaler un désaccord : elle peut
    retirer une confiance, jamais en donner ;
  - une date n'est retenue que connue au jour près, unique au meilleur rang, et référencée par une source que le
    registre ne refuse pas ; sinon elle attend une revue ;
  - une valeur existante n'est jamais remplacée par une valeur différente ;
  - une valeur absente reste None.
Rien n'est écrit ici : voir biography_store.py pour les fichiers (hors Git) et le retour arrière.
"""

from __future__ import annotations

import datetime as dt
import json
import re
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field
from pathlib import Path

from .identity import country_codes, name_score, normalize
from .shadow import load_columnar
from .wikidata_facts import DAY, best_rank

HIGH, AMBIGUOUS, NO_MATCH, CONFLICT = "HIGH_CONFIDENCE", "AMBIGUOUS", "NO_MATCH", "CONFLICT"
IDENTITY_STATUSES = (HIGH, AMBIGUOUS, NO_MATCH, CONFLICT)
# Statut d'un champ, du plus au moins exploitable
READY = "ready"                              # fait unique, précis, référencé par une source indépendante
REVIEW_REFERENCE = "review_reference"        # sans référence, ou importé d'une base contributive
RESTRICTED_REFERENCE = "restricted_reference"  # seulement une base que le registre refuse
FACT_AMBIGUOUS = "fact_ambiguous"            # plusieurs valeurs, précision insuffisante ou valeur invraisemblable
FIELD_CONFLICT = "conflict"                  # désaccord avec la valeur existante : rien n'est remplacé
ABSENT = "absent"                            # Wikidata n'a pas le fait
PENDING = "identity_pending"                 # identité non établie : aucun fait n'est lu
FIELD_STATUSES = (READY, REVIEW_REFERENCE, RESTRICTED_REFERENCE, FACT_AMBIGUOUS, FIELD_CONFLICT, ABSENT, PENDING)

GOALKEEPER = "Q201330"
AGE_RANGE = (14, 46)
HEIGHT_RANGE = (150, 215)
HEIGHT_TOLERANCE = 3   # cm : au-delà, les deux mesures ne décrivent pas la même chose
CLUB_VOTES, CLUB_SHARE = 3, 0.5
STALE_YEARS = 5        # contrat jamais refermé et commencé plus tôt que cela : son époque est inconnue
NOT_A_CLUB = re.compile(r"\bnational\b|\bwomen'?s?\b|\bunder-\d+", re.I)


# Joueurs de la release ------------------------------------------------------------------------------------------
@dataclass
class Player:
    player_id: str
    names: set[str] = field(default_factory=set)
    countries: set[str] = field(default_factory=set)
    spells: set[tuple[str, str]] = field(default_factory=set)          # (club, saison)
    competitions: set[tuple[str, str]] = field(default_factory=set)    # (compétition, saison)
    keeper: bool | None = None
    birth_date: str | None = None
    height: int | None = None
    foot: str | None = None


def load_players(data: Path) -> tuple[dict[str, Player], dict[str, set[str]]]:
    """(joueurs par identifiant Tessera, noms par club)."""
    players: dict[str, Player] = {}
    teams: dict[str, set[str]] = defaultdict(set)
    roles: dict[str, Counter] = defaultdict(Counter)
    sources = [(f, load_columnar(f)) for f in sorted((data / "players").glob("*.json"))]
    sources += [(f, json.loads(f.read_text(encoding="utf-8"))["players"]) for f in sorted((data / "small_samples").glob("*.json"))]
    for file, rows in sources:
        for r in rows:
            p = players.setdefault(r["Player ID"], Player(r["Player ID"]))
            if r.get("Player"):
                p.names.add(r["Player"])
            if r.get("Passport country"):
                p.countries.add(r["Passport country"])
            if r.get("Team ID"):
                p.spells.add((r["Team ID"], file.stem))
                if r.get("Team"):
                    teams[r["Team ID"]].add(r["Team"])
            p.competitions.add((r["Competition"], file.stem))
            if r.get("Position"):
                roles[p.player_id][r["Position"] == "GK"] += r.get("Minutes played") or 0
            # Dernière saison connue : les fichiers sont lus de la plus ancienne à la plus récente
            p.birth_date = r["Birth date"][:10] if r.get("Birth date") else p.birth_date
            p.height = round(r["Height"]) if r.get("Height") is not None else p.height
            p.foot = r.get("Foot") or p.foot
    for pid, c in roles.items():
        players[pid].keeper = c.most_common(1)[0][0]
    return players, dict(teams)


# Temps ----------------------------------------------------------------------------------------------------------
def season_window(season: str) -> tuple[str, str]:
    """Saison de la release, élargie à l'année civile : « 2026-27 » range aussi le championnat 2026."""
    y = int(season[:4])
    return f"{y}-01-01", f"{y + 1}-07-31"


def spell_period(club: dict, seasons: set[str]) -> str:
    """same : le contrat Wikidata couvre une saison jouée ; undated : époque inconnue ; other : une autre époque."""
    if not club["start"] and not club["end"]:
        return "undated"
    if not club["end"] and int(club["start"][:4]) + STALE_YEARS < min(int(s[:4]) for s in seasons):
        return "undated"
    end = club["end"] or "9999-12-31"
    if end.endswith("-01-01"):  # fin connue à l'année près
        end = f"{end[:4]}-12-31"
    start = club["start"] or "0000-01-01"
    return "same" if any(start <= hi and end >= lo for lo, hi in map(season_window, seasons)) else "other"


def age_on(birth: str, reference: str) -> int:
    """Années révolues à la date de référence (AAAA-MM-JJ des deux côtés : ni heure, ni fuseau)."""
    b, r = dt.date.fromisoformat(birth), dt.date.fromisoformat(reference)
    return r.year - b.year - ((b.month, b.day) > (r.month, r.day))


def season_reference(league_label: str) -> str | None:
    """Date de référence de l'âge, règle du pipeline : 1er juillet d'une saison « 2026-27 », 1er janvier d'une saison « 2026 »."""
    m = re.search(r"(\d{4})(-\d{2})?$", league_label or "")
    return f"{m[1]}-07-01" if m and m[2] else f"{m[1]}-01-01" if m else None


# Clubs ----------------------------------------------------------------------------------------------------------
def candidates_by_name(items: dict[str, dict]) -> dict[str, set[str]]:
    out: dict[str, set[str]] = defaultdict(set)
    for q, it in items.items():
        for n in it["matched"]:
            out[normalize(n)].add(q)
    return out


def map_clubs(players: dict[str, Player], teams: dict[str, set[str]], items: dict[str, dict], clubs: dict[str, dict]) -> dict[str, set[str]]:
    """Club Tessera → QID. Un joueur dont le nom n'a qu'un candidat donne une voix à chaque club que ce candidat
    déclare à la même époque ; un club retenu réunit au moins CLUB_VOTES voix et la moitié des votants."""
    by_name = candidates_by_name(items)
    votes: dict[str, Counter] = defaultdict(Counter)
    voters: Counter = Counter()
    for p in players.values():
        cands = set().union(*(by_name.get(normalize(n), set()) for n in p.names)) if p.names else set()
        if len(cands) != 1:
            continue
        it = items[next(iter(cands))]
        for team in {t for t, _ in p.spells}:
            seasons = {s for t, s in p.spells if t == team}
            here = {c["club"] for c in it["clubs"] if spell_period(c, seasons) == "same" and is_club(clubs.get(c["club"]))}
            if here:
                voters[team] += 1
                votes[team].update(here)
    by_label: dict[str, set[str]] = defaultdict(set)
    for q, c in clubs.items():
        if is_club(c):
            for label in c["labels"]:
                by_label[normalize(label, club=True)].add(q)
    out: dict[str, set[str]] = {}
    for team, names in teams.items():
        chosen = {q for q, n in votes[team].items() if n >= CLUB_VOTES and n / voters[team] >= CLUB_SHARE}
        for n in names:
            same = by_label.get(normalize(n, club=True), set())
            # Un nom porté par plusieurs clubs ne désigne personne, sauf si un vote le confirme
            chosen |= same if len(same) == 1 else {q for q in same if votes[team][q]}
        if not chosen:
            # Nom court, plus bref que le nom officiel : le seul club voté dont un libellé contient tous les mots
            words = [set(normalize(n, club=True).split()) for n in names]
            near = {q for q in votes[team] if any(w and w <= set(normalize(x, club=True).split()) for w in words for x in clubs[q]["labels"])}
            chosen = near if len(near) == 1 else chosen
        if chosen:
            out[team] = chosen
    return out


def candidates_of(p: Player, items: dict[str, dict], by_name: dict[str, set[str]]) -> list[dict]:
    qids = set().union(*(by_name.get(normalize(n), set()) for n in p.names)) if p.names else set()
    return [items[q] for q in sorted(qids)]


def is_club(club: dict | None) -> bool:
    return bool(club) and not any(NOT_A_CLUB.search(x) for x in (*club["kinds"], *club["labels"]))


# Identité -------------------------------------------------------------------------------------------------------
@dataclass
class Decision:
    player_id: str
    status: str
    qid: str | None = None
    reason: str = ""
    evidence: list[str] = field(default_factory=list)
    candidates: int = 0


def contradictions(p: Player, it: dict) -> list[str]:
    out = []
    if it["female"]:
        out.append("women's football")
    if it["positions"] and p.keeper is not None and (GOALKEEPER in it["positions"]) != p.keeper:
        out.append("goalkeeper / outfield")
    born = {s["value"] for s in best_rank(it["dob"]) if s["precision"] >= 9}
    seasons = {s for _, s in p.competitions}
    if born and all(any(not AGE_RANGE[0] <= int(s[:4]) - int(b[:4]) <= AGE_RANGE[1] for s in seasons) for b in born):
        out.append("age")
    return out


def decide_identity(p: Player, cands: list[dict], club_map: dict[str, set[str]]) -> Decision:
    """Décision pour un joueur, sans regarder ses valeurs biographiques actuelles."""
    if not cands:
        return Decision(p.player_id, NO_MATCH, reason="no candidate with this name")
    kept, refused = [], Counter()
    for it in cands:
        bad = contradictions(p, it)
        refused.update(bad)
        if not bad:
            kept.append(it)
    if not kept:
        return Decision(p.player_id, NO_MATCH, reason="every candidate contradicts: " + ", ".join(sorted(refused)), candidates=len(cands))
    wanted = set().union(*(country_codes(c) for c in p.countries)) if p.countries else set()
    strong = []
    for it in kept:
        periods = Counter()
        for team in {t for t, _ in p.spells}:
            seasons = {s for t, s in p.spells if t == team}
            found = {spell_period(c, seasons) for c in it["clubs"] if c["club"] in club_map.get(team, ())}
            if found:
                periods["same" if "same" in found else "undated" if "undated" in found else "other"] += 1
        nation = None if not wanted or not it["countries"] else bool(wanted & set(it["countries"]))
        if periods["same"] or (periods["undated"] and nation and len(kept) == 1):
            evidence = ["name", f"clubs at the same period {periods['same']}", f"undated clubs {periods['undated']}",
                        f"nationality {'unknown' if nation is None else 'same' if nation else 'different'}"]
            strong.append((it, evidence, periods["same"], nation))
    if len(strong) > 1:
        return Decision(p.player_id, AMBIGUOUS, reason="several candidates share a club", candidates=len(cands))
    if not strong:
        # File de revue : le cas le plus probable d'abord ; probable n'est pas établi
        alone = len(kept) == 1 and wanted & set(kept[0]["countries"])
        return Decision(p.player_id, AMBIGUOUS, kept[0]["qid"] if alone else None,
                        "only candidate, same nationality, no common club" if alone else
                        "only candidate, no common club nor nationality" if len(kept) == 1 else "homonyms without a decisive club", candidates=len(cands))
    it, evidence, same, nation = strong[0]
    if nation is False and same < 2:
        return Decision(p.player_id, AMBIGUOUS, it["qid"], "one common club but another nationality", evidence, len(cands))
    return Decision(p.player_id, HIGH, it["qid"], "name and club", evidence, len(cands))


def resolve_collisions(decisions: dict[str, Decision]) -> None:
    """Une fiche Wikidata pour deux joueurs Tessera : aucun des deux n'est rattaché."""
    owners: dict[str, list[Decision]] = defaultdict(list)
    for d in decisions.values():
        if d.status == HIGH:
            owners[d.qid].append(d)
    for group in owners.values():
        if len(group) > 1:
            for d in group:
                d.status, d.reason = CONFLICT, "same Wikidata item for several Tessera players"


# Faits ----------------------------------------------------------------------------------------------------------
def _references(statements: list[dict]) -> str:
    classes = {c for s in statements for c in s["references"]}
    if "independent" in classes:
        return READY
    return RESTRICTED_REFERENCE if "restricted" in classes else REVIEW_REFERENCE


def choose_birth_date(it: dict) -> dict:
    """{value, status, statement, references, retrieved_at} ; la valeur est None dès que le fait est incertain."""
    best = best_rank(it["dob"])
    if not best:
        return _fact(None, ABSENT)
    # Une date à l'année près compatible avec la date complète ne la contredit pas
    full = [s for s in best if s["precision"] == DAY]
    values = {s["value"] for s in full}
    vague = {s["value"][:4] for s in best if s["precision"] < DAY}
    if len(values) != 1 or vague - {v[:4] for v in values}:
        return _fact(None, FACT_AMBIGUOUS)
    return _fact(values.pop(), _references(full), full)


def _may_be(birth: str, it: dict) -> bool:
    """Une des dates de la fiche, à sa précision (jour, mois, année), peut être celle-ci."""
    length = {DAY: 10, DAY - 1: 7}
    return any(s["value"][:length.get(s["precision"], 4)] == birth[:length.get(s["precision"], 4)] for s in best_rank(it["dob"]) if s["precision"] >= 9)


def choose_height(it: dict) -> dict:
    best = best_rank(it["height"])
    if not best:
        return _fact(None, ABSENT)
    values = {round(s["value"]) for s in best}
    if len(values) != 1 or not HEIGHT_RANGE[0] <= min(values) <= HEIGHT_RANGE[1]:
        return _fact(None, FACT_AMBIGUOUS)
    return _fact(values.pop(), _references(best), best)


def _fact(value, status: str, statements: list[dict] = ()) -> dict:
    return {"value": value, "status": status, "statements": [s["statement"] for s in statements],
            "references": sorted({c for s in statements for c in s["references"]}),
            "retrieved_at": statements[0]["retrieved_at"] if statements else None}


def compare_fact(old, fact: dict, tolerance: float = 0) -> dict:
    """Ajoute l'ancienne valeur et l'effet ; un écart au-delà de la tolérance devient un conflit, dans les deux sens."""
    new, status, effect = fact["value"], fact["status"], None
    if new is not None:
        effect = "fills" if old is None else "equal" if old == new else "differs"
        if effect == "differs" and (isinstance(new, str) or abs(old - new) > tolerance):
            status = FIELD_CONFLICT
    return {"old": old, "new": new, "effect": effect, **{k: v for k, v in fact.items() if k != "value"}, "status": status}


def migrate(players: dict[str, Player], decisions: dict[str, Decision], items: dict[str, dict], origins: dict[tuple[str, str], str] | None = None) -> list[dict]:
    """Un dossier par joueur Tessera, trié par identifiant."""
    out = []
    for pid in sorted(players):
        p, d = players[pid], decisions[pid]
        it = items.get(d.qid) if d.status == HIGH else None
        birth = compare_fact(p.birth_date, choose_birth_date(it) if it else _fact(None, PENDING))
        height = compare_fact(p.height, choose_height(it) if it else _fact(None, PENDING), HEIGHT_TOLERANCE)
        if it and p.birth_date and birth["status"] == FACT_AMBIGUOUS and not _may_be(p.birth_date, it):
            birth["status"] = FIELD_CONFLICT
        identity = asdict(d)
        del identity["player_id"]
        if birth["status"] == FIELD_CONFLICT:
            # La fiche ou la date est fausse : on ne sait pas laquelle, donc plus rien n'est retenu de cette fiche
            identity.update(status=CONFLICT, reason="date of birth differs from the current value")
            height["status"] = PENDING if height["status"] != ABSENT else ABSENT
        birth["old_origin"] = (origins or {}).get((pid, p.birth_date), "unknown") if p.birth_date else None
        out.append({"tessera_id": pid, "pitchapi_id": pid, "qid": d.qid, "identity": identity, "birth_date": birth, "height": height})
    return out


def usable(fact: dict) -> bool:
    """Valeur qui peut servir : prête, et égale à l'existante ou en l'absence d'existante."""
    return fact["status"] == READY and fact["effect"] in ("equal", "fills")


def agreement(players: dict[str, Player], decisions: dict[str, Decision], items: dict[str, dict]) -> dict:
    """Contrôle à l'aveugle : dates Wikidata des identités retenues, comparées après coup aux dates actuelles.

    La décision d'identité ne lit pas la date actuelle ; ce taux mesure donc les faux rapprochements et les dates
    fausses, d'un côté ou de l'autre. Il est calculé avant que les désaccords ne passent en conflit."""
    out: dict[str, Counter] = defaultdict(Counter)
    for pid, d in decisions.items():
        old = players[pid].birth_date
        if d.status != HIGH or not old:
            continue
        fact = choose_birth_date(items[d.qid])
        if fact["value"] is None:
            continue
        new = fact["value"]
        years = abs(int(new[:4]) - int(old[:4]))
        kind = "equal" if new == old else "same_day_other_year" if new[5:] == old[5:] else "within_a_year" if years <= 1 else "far"
        for group in ("all", f"reference {fact['status']}", *(e for e in d.evidence if e.startswith("nationality"))):
            out[group].update(["compared", kind])
    return {k: dict(v) for k, v in sorted(out.items())}


def collect(reader, players: dict[str, Player], teams: dict[str, set[str]]) -> tuple[dict, dict, dict[str, set[str]]]:
    """(fiches candidates, clubs déclarés, clubs Tessera rattachés) lus chez Wikidata par `FactsReader`."""
    items = reader.items(reader.find([n for p in players.values() for n in p.names]))
    clubs = reader.clubs(sorted({c["club"] for it in items.values() for c in it["clubs"]}))
    return items, clubs, map_clubs(players, teams, items, clubs)
