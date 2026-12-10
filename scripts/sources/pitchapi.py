"""
Adaptateur PitchAPI (https://api.pitchapi.dev/v1), côté serveur seulement.

Clé : variable d'environnement PITCHAPI_KEY du pipeline (jamais VITE_, jamais dans un journal, jamais dans la zone
brute). En-tête X-API-KEY. Offre gratuite : 15 000 requêtes par jour, saison en cours et précédente.

Les identifiants Tessera SONT les identifiants PitchAPI (`p_…`, `t_…`, `m_…`, `l_…`) : ils sont conservés et repris
dans `external_ids["pitchapi"]` pour que la table d'identités reste uniforme entre sources.

Modèle canonique (dictionnaires ; une valeur absente vaut None, jamais 0) :
  competition  {competition_id, name, country, seasons, external_ids}
  match        {match_id, competition_id, season, date, kickoff_utc, status, home_team_id, away_team_id,
                home_goals, away_goals, round, external_ids}
  appearance   {match_id, team_id, player_id, started, position_id, pitch_x, pitch_y, shirt}
  player_match {match_id, team_id, player_id, minutes, <statistiques>}
  shot         {shot_id, match_id, team_id, player_id, minute, x, y, x_norm, y_norm, xg, xgot, on_target, outcome,
                situation, body_part, blocked}
Unités : tirs en mètres sur un terrain de 105 × 68 (x_norm, y_norm : même échelle 0-1 que la release) ;
compositions en fraction du terrain (0-1).
"""

from __future__ import annotations

import os

from . import registry
from .http import DailyQuota, Fetcher, SourceError

BASE_URL = "https://api.pitchapi.dev/v1"
KEY_ENV = "PITCHAPI_KEY"
FREE_DAILY_LIMIT = 15_000
PITCH_LENGTH, PITCH_WIDTH = 105.0, 68.0
# Erreurs « normales » : la ressource existe sans la donnée (documentées par l'API)
TERMINAL_CODES = {"ANALYTICS_UNAVAILABLE", "HALVES_UNAVAILABLE", "RESOURCE_NOT_FOUND", "PLAN_UPGRADE_REQUIRED"}


class MissingKey(RuntimeError):
    pass


def api_key(env: dict | None = None) -> str:
    key = (env if env is not None else os.environ).get(KEY_ENV, "").strip()
    if not key:
        raise MissingKey(f"Variable d'environnement {KEY_ENV} absente (clé du serveur, jamais côté navigateur).")
    return key


class PitchApiAdapter:
    source = "pitchapi"

    def __init__(self, fetcher: Fetcher | None = None, *, use: str = "current", key: str | None = None, **fetch_kw):
        src = registry.require(self.source, use)
        if fetcher is None:
            fetcher = Fetcher(self.source, BASE_URL, headers={"X-API-KEY": key or api_key(), "Accept": "application/json"},
                              quota=DailyQuota(FREE_DAILY_LIMIT), terms_version=src.terms_version, api_version="v1", **fetch_kw)
        self.http = fetcher

    # Transport -------------------------------------------------------------------------------------------------
    def _data(self, endpoint: str, params: dict | None = None):
        """`data` de l'enveloppe ; None pour une erreur terminale documentée ; SourceError sinon."""
        try:
            body = self.http.get_json(endpoint, params)
        except SourceError as err:
            if err.code in TERMINAL_CODES:
                return None
            raise
        if isinstance(body, dict) and "error" in body:
            code = (body["error"] or {}).get("code")
            if code in TERMINAL_CODES:
                return None
            raise SourceError(f"pitchapi {endpoint} : {code}", None, code)
        return body.get("data") if isinstance(body, dict) else body

    def _paged(self, endpoint: str, params: dict | None, key: str) -> list:
        """Liste complète : suit `next_cursor` (ou `next`) quand l'API pagine, s'arrête sinon."""
        params, out, seen = dict(params or {}), [], set()
        while True:
            data = self._data(endpoint, params) or {}
            out.extend(data.get(key) or [])
            cursor = data.get("next_cursor") or data.get("next")
            if not cursor or cursor in seen:
                return out
            seen.add(cursor)
            params["cursor"] = cursor

    # Points d'accès --------------------------------------------------------------------------------------------
    def competitions(self) -> list[dict]:
        return [map_competition(c) for c in self._paged("leagues", None, "leagues")]

    def matches(self, league_id: str, season: str) -> list[dict]:
        raw = self._paged(f"leagues/{league_id}/matches", {"season": season}, "matches")
        return [map_match(m, league_id, season) for m in raw]

    def lineups(self, match_id: str) -> list[dict]:
        return map_lineups(match_id, self._data(f"matches/{match_id}/lineups"))

    def player_stats(self, match_id: str) -> list[dict]:
        return map_player_stats(match_id, self._data(f"matches/{match_id}/players"))

    def shots(self, match_id: str) -> list[dict]:
        return map_shots(match_id, self._data(f"matches/{match_id}/shots"))

    def advanced_minutes(self, match_id: str) -> dict[str, int]:
        """Minutes de l'analytique (temps additionnel compris) ; {} si le match n'est pas noté."""
        data = self._data(f"matches/{match_id}/advanced/players") or {}
        return {(r.get("player") or {}).get("id"): r.get("minutes_played") for r in data.get("players") or []
                if r.get("minutes_played") is not None}


def with_minutes_fallback(stats: list[dict], advanced: dict[str, int]) -> list[dict]:
    """Règle du pipeline (PitchApi-big-5 normalize.py) : minutes de /players (plafonnées à 90), à défaut celles de
    l'analytique. `minutes_source` garde l'origine ; sans l'une ni l'autre, la valeur reste None."""
    out = []
    for r in stats:
        r = dict(r)
        if r["minutes"] is not None:
            r["minutes_source"] = "players"
        elif advanced.get(r["player_id"]) is not None:
            r["minutes"], r["minutes_source"] = advanced[r["player_id"]], "advanced"
        else:
            r["minutes_source"] = None
        out.append(r)
    return out


# Correspondances -----------------------------------------------------------------------------------------------
def _ext(pid: str | None) -> dict:
    return {"pitchapi": pid} if pid else {}


def map_competition(c: dict) -> dict:
    return {"competition_id": c.get("id"), "name": c.get("name"), "country": c.get("country_code"),
            "seasons": list(c.get("seasons") or []), "external_ids": _ext(c.get("id"))}


def season_slug(season: str) -> str:
    """« 2026/2027 » → « 2026-27 » (format de la release) ; « 2026 » inchangé."""
    if "/" in season:
        a, b = season.split("/")
        return f"{a}-{b[-2:]}"
    return season


def map_match(m: dict, league_id: str | None = None, season: str | None = None) -> dict:
    home, away = m.get("home_team") or {}, m.get("away_team") or {}
    finished = m.get("status") == "finished"
    return {
        "match_id": m.get("id"),
        "competition_id": (m.get("league") or {}).get("id") or league_id,
        "season": season_slug(m.get("season") or season or ""),
        "date": m.get("date"),
        "kickoff_utc": m.get("time_utc"),
        "status": m.get("status"),
        "home_team_id": home.get("id"), "home_team": home.get("name"),
        "away_team_id": away.get("id"), "away_team": away.get("name"),
        # Un score n'existe que pour un match terminé : sinon None, jamais 0
        "home_goals": m.get("score_home") if finished else None,
        "away_goals": m.get("score_away") if finished else None,
        "round": m.get("round_name"),
        "external_ids": _ext(m.get("id")),
    }


def map_lineups(match_id: str, data: dict | None) -> list[dict]:
    if not data:
        return []
    out = []
    for side in ("home", "away"):
        block = data.get(side) or {}
        team_id = (data.get(f"{side}_team") or {}).get("id") if isinstance(data.get(f"{side}_team"), dict) else data.get(f"{side}_team")
        for started, key in ((True, "starters"), (False, "subs")):
            for p in block.get(key) or []:
                bench = not started
                out.append({
                    "match_id": match_id, "team_id": team_id, "side": side, "player_id": p.get("player_id"),
                    "started": started, "position_id": p.get("position_id"),
                    # Un remplaçant n'a pas de case : (0, 0) n'est pas une position
                    "pitch_x": None if bench else p.get("pitch_x"), "pitch_y": None if bench else p.get("pitch_y"),
                    "shirt": p.get("shirt_number"),
                })
    return out


def _stat_value(stat: dict):
    s = stat.get("stat") or {}
    if s.get("type") == "fractionWithPercentage":
        return {"value": s.get("value"), "total": s.get("total")}
    return s.get("value")


def map_player_stats(match_id: str, data: list | None) -> list[dict]:
    out = []
    for row in data or []:
        player = row.get("player") or {}
        rec = {"match_id": match_id, "team_id": row.get("team_id"), "player_id": player.get("id"), "minutes": None}
        for group in row.get("stats") or []:
            for label, stat in (group.get("stats") or {}).items():
                key = stat.get("key") or label
                if not key:
                    continue
                val = _stat_value(stat)
                if isinstance(val, dict):
                    rec[f"{key}"], rec[f"{key}_total"] = val["value"], val["total"]
                else:
                    rec[key] = val
        rec["minutes"] = rec.pop("minutes_played", None)
        out.append(rec)
    return out


def map_shots(match_id: str, data: dict | None) -> list[dict]:
    out = []
    for period in (data or {}).get("periods") or []:
        for s in period.get("shots") or []:
            x, y = s.get("x"), s.get("y")
            out.append({
                "shot_id": s.get("id"), "match_id": match_id, "team_id": s.get("team_id"),
                "player_id": (s.get("player") or {}).get("id"), "minute": s.get("minute"), "period": period.get("period"),
                "x": x, "y": y,
                "x_norm": round(x / PITCH_LENGTH, 3) if x is not None else None,
                "y_norm": round(y / PITCH_WIDTH, 3) if y is not None else None,
                "xg": s.get("expected_goals"), "xgot": s.get("expected_goals_on_target"),
                "on_target": s.get("is_on_target"), "outcome": s.get("event_type"), "situation": s.get("situation"),
                "body_part": s.get("shot_type"), "blocked": bool(s.get("is_blocked")),
            })
    return out
