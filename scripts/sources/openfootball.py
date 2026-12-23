"""
Rapprochement des calendriers et résultats avec openfootball/football.json (CC0).

Jamais de repli silencieux : ce module ne remplace aucune valeur. Il compare les matchs de la source primaire
(PitchAPI) à ceux d'openfootball et rend un état par saison :
  ok        aucun écart
  degraded  au moins un match absent d'un côté, ou un score différent ; la liste des écarts est jointe
Le rapport ne sert qu'à signaler : la source primaire reste la seule valeur affichée.
"""

from __future__ import annotations

from collections import defaultdict

from . import registry
from .http import Fetcher
from .identity import map_teams_by_fixtures

BASE_URL = "https://raw.githubusercontent.com/openfootball/football.json/master"
# Compétition Tessera → fichier openfootball (même saison)
FILES = {"ENG": "en.1", "ENG2": "en.2", "ESP": "es.1", "GER": "de.1", "ITA": "it.1", "FRA": "fr.1"}


def season_dir(season: str) -> str:
    """« 2025-26 » → « 2025-26 » ; une saison civile n'a pas de fichier européen."""
    return season


class OpenFootballAdapter:
    source = "openfootball"

    def __init__(self, fetcher: Fetcher | None = None, **fetch_kw):
        src = registry.require(self.source, "reconciliation")
        self.http = fetcher or Fetcher(self.source, BASE_URL, terms_version=src.terms_version, **fetch_kw)

    def matches(self, competition: str, season: str) -> list[dict]:
        data = self.http.get_json(f"{season_dir(season)}/{FILES[competition]}.json")
        return [map_match(m) for m in data.get("matches") or []]


def map_match(m: dict) -> dict:
    score = m.get("score")
    # Deux formes publiées : {"ft": [h, a], "ht": […]} ou directement [h, a] (score final)
    ft = (score.get("ft") if isinstance(score, dict) else score) or [None, None]
    return {"date": m.get("date"), "home": m.get("team1"), "away": m.get("team2"),
            "home_goals": ft[0] if len(ft) > 0 else None, "away_goals": ft[1] if len(ft) > 1 else None,
            "round": m.get("round")}


def reconcile(primary: list[dict], external: list[dict], *, source: str = "openfootball") -> dict:
    """Écarts entre les matchs primaires (modèle canonique) et ceux de la source de contrôle.

    Ne compare que les matchs terminés des deux côtés pour les scores ; un match prévu d'un côté et absent de
    l'autre est un écart de calendrier.
    """
    imap = map_teams_by_fixtures(primary, external, source)
    team_of = {ext: tid for tid, ext in imap.accepted("team", source).items()}
    unresolved = sorted({n for e in external for n in (e["home"], e["away"]) if n not in team_of})
    key_p = {(m["home_team_id"], m["away_team_id"]): m for m in primary}
    issues = defaultdict(list)
    seen = set()
    for e in external:
        h, a = team_of.get(e["home"]), team_of.get(e["away"])
        if h is None or a is None:
            issues["unmapped_external"].append({"date": e["date"]})
            continue
        p = key_p.get((h, a))
        seen.add((h, a))
        if p is None:
            issues["missing_in_primary"].append({"date": e["date"], "home_team_id": h, "away_team_id": a})
            continue
        if p["date"] != e["date"]:
            issues["date_mismatch"].append({"match_id": p["match_id"], "primary": p["date"], "external": e["date"]})
        both = p["home_goals"] is not None and e["home_goals"] is not None
        if both and (p["home_goals"], p["away_goals"]) != (e["home_goals"], e["away_goals"]):
            issues["score_mismatch"].append({"match_id": p["match_id"], "primary": [p["home_goals"], p["away_goals"]],
                                             "external": [e["home_goals"], e["away_goals"]]})
        if p["home_goals"] is not None and e["home_goals"] is None:
            issues["result_missing_external"].append({"match_id": p["match_id"]})
        if p["home_goals"] is None and e["home_goals"] is not None:
            issues["result_missing_primary"].append({"match_id": p["match_id"]})
    for k, p in key_p.items():
        if k not in seen and team_of and all(t in team_of.values() for t in k):
            issues["missing_in_external"].append({"match_id": p["match_id"], "date": p["date"]})
    compared = sum(1 for e in external if team_of.get(e["home"]) and team_of.get(e["away"]))
    finished_both = sum(1 for e in external
                        if (p := key_p.get((team_of.get(e["home"]), team_of.get(e["away"])))) and p["home_goals"] is not None
                        and e["home_goals"] is not None)
    state = "ok" if not any(issues.values()) and not unresolved else "degraded"
    return {"state": state, "primary_matches": len(primary), "external_matches": len(external), "compared": compared,
            "finished_compared": finished_both, "teams_mapped": len(team_of), "teams_unresolved": len(unresolved),
            "identity": imap.summary(), "issues": {k: v for k, v in issues.items()},
            "issue_counts": {k: len(v) for k, v in issues.items()}}
