"""
ScoutVision AI - Plus-minus régularisé en xG, par compétition et par saison (numpy seul)

Sert de cible à l'indice de valeur sportive (scripts/tpvi.py) : l'impact d'un joueur sur le xG produit et
concédé par son équipe quand il est sur le terrain, à coéquipiers et adversaires égaux. Même méthode que
le RAPM du pipeline de données (périodes à composition constante, régression ridge), recalculée ici saison
par saison pour rester « point-in-time » : la note d'une saison ne lit que les matchs de cette saison.

Sources : tables PitchAPI `match`, `lineup`, `event` (remplacements, cartons rouges) et `shot` (xG).
Aucune donnée d'une autre origine.

1. Chaque match est découpé en périodes à composition constante : un remplacement ou un carton rouge
   ouvre une nouvelle période. Horloge continue, temps additionnel compris ; prolongations exclues.
2. Deux observations par période : le xG hors penalty de chaque équipe, rapporté à 90 minutes, pondéré
   par la durée.
3. Ridge : y = constante + avantage du terrain + effets offensifs des joueurs qui attaquent
   + effets défensifs des joueurs qui défendent. net = offensif + défensif (xG / 90).
"""

from __future__ import annotations

import numpy as np
import pandas as pd

REGULAR = ("FirstHalf", "SecondHalf")
ALPHA = 3000.0          # régularisation : valeur retenue par validation croisée dans la plupart des championnats du pipeline
MIN_STARTERS = 9        # composition de départ incomplète : match ignoré
MAX_ON_PITCH = 11


def _clock(period: pd.Series, minute: pd.Series, added: pd.Series, fh_added: pd.Series) -> np.ndarray:
    """Minute continue : la seconde période commence après le temps additionnel de la première."""
    minute, added = minute.fillna(0).astype(float), added.fillna(0).astype(float)
    second = period.eq("SecondHalf")
    return np.where(second, 45 + fh_added + (minute.clip(lower=45) - 45) + added, minute.clip(upper=45) + added)


def stints(match: pd.DataFrame, lineup: pd.DataFrame, event: pd.DataFrame, shot: pd.DataFrame) -> pd.DataFrame:
    """Une ligne par période à composition constante : joueurs de chaque côté, durée, xG hors penalty de chaque côté."""
    cols = ["match_id", "duration", "home", "away", "xg_home", "xg_away"]
    if match is None or lineup is None or event is None or shot is None or match.empty or lineup.empty:
        return pd.DataFrame(columns=cols)
    shot = shot[shot["period"].isin(REGULAR) & ~shot["is_own_goal"].fillna(False).astype(bool) & shot["situation"].ne("Penalty")]
    event = event[event["period"].isin(REGULAR)]
    added = pd.concat([shot[["match_id", "period", "minute_added"]], event[["match_id", "period", "minute_added"]]])
    added = added.assign(minute_added=added["minute_added"].fillna(0))
    mx = added.groupby(["match_id", "period"])["minute_added"].max()
    periods = mx.index.get_level_values(1)
    fh_of = mx.xs("FirstHalf", level="period").replace(0, np.nan).to_dict() if "FirstHalf" in periods else {}
    sh_of = mx.xs("SecondHalf", level="period").replace(0, np.nan).to_dict() if "SecondHalf" in periods else {}

    def first_half_added(df: pd.DataFrame) -> pd.Series:
        return df["match_id"].map(fh_of).fillna(2.0)

    ch = event[event["event_type"].isin(["substitution", "redcard"])]
    ch = ch.assign(t=_clock(ch["period"], ch["minute"], ch["minute_added"], first_half_added(ch))).sort_values(["match_id", "t", "seq"])
    changes: dict = {}
    for r in zip(ch["match_id"], ch["t"], ch["team_id"], ch["event_type"], ch["player_id"], ch["sub_in_player_id"]):
        changes.setdefault(r[0], []).append(r[1:])
    sh = shot.assign(t=_clock(shot["period"], shot["minute"], shot["minute_added"], first_half_added(shot)))
    shots: dict = {}
    for mid, t, team, xg in zip(sh["match_id"], sh["t"], sh["team_id"], sh["expected_goals"]):
        shots.setdefault(mid, []).append((t, team, 0.0 if pd.isna(xg) else float(xg)))
    st = lineup[(lineup["role"] == "starter") & lineup["player_id"].notna()]
    starters: dict = {}
    for mid, side, pid in zip(st["match_id"], st["side"], st["player_id"]):
        starters.setdefault((mid, side), set()).add(pid)

    rows = []
    for mid, home_id, away_id in zip(match["match_id"], match["home_team_id"], match["away_team_id"]):
        on = {s: set(starters.get((mid, s), ())) for s in ("home", "away")}
        if min(len(on["home"]), len(on["away"])) < MIN_STARTERS or max(len(on["home"]), len(on["away"])) > MAX_ON_PITCH:
            continue
        fh, sh2 = fh_of.get(mid), sh_of.get(mid)
        fh = 2.0 if fh is None or pd.isna(fh) else float(fh)
        sh2 = 4.0 if sh2 is None or pd.isna(sh2) else float(sh2)
        end = 45 + fh + 45 + sh2
        side_of = {home_id: "home", away_id: "away"}
        match_shots, events = shots.get(mid, []), changes.get(mid, [])
        start, k, match_rows, coherent = 0.0, 0, [], True
        for t in sorted({e[0] for e in events}) + [None]:
            stop = end if t is None else min(float(t), end)
            if stop > start + 0.5:
                xh = sum(x for ts, team, x in match_shots if start <= ts < stop and side_of.get(team) == "home")
                xa = sum(x for ts, team, x in match_shots if start <= ts < stop and side_of.get(team) == "away")
                match_rows.append((mid, stop - start, tuple(sorted(on["home"])), tuple(sorted(on["away"])), float(xh), float(xa)))
                start = stop
            if t is None:
                break
            while k < len(events) and events[k][0] == t:
                _, team, etype, pid, sub_in = events[k]
                k += 1
                side = side_of.get(team)
                if side is None:
                    continue
                on[side].discard(pid)
                if etype == "substitution" and isinstance(sub_in, str):
                    on[side].add(sub_in)
            if max(len(on["home"]), len(on["away"])) > MAX_ON_PITCH:      # remplacements incohérents : match écarté
                coherent = False
                break
        if coherent:
            rows.extend(match_rows)
    return pd.DataFrame(rows, columns=cols)


def fit(st: pd.DataFrame, alpha: float = ALPHA) -> pd.DataFrame:
    """Effets offensif, défensif et net de chaque joueur (xG / 90) et minutes sur le terrain.

    Constante et avantage du terrain non pénalisés ; un joueur qui joue peu est tiré vers 0.
    """
    out_cols = ["player_id", "pm_off", "pm_def", "pm_net", "pm_minutes"]
    if st.empty:
        return pd.DataFrame(columns=out_cols)
    players = sorted({p for col in ("home", "away") for group in st[col] for p in group})
    idx = {p: i for i, p in enumerate(players)}
    n = len(players)
    x = np.zeros((2 * len(st), 2 * n + 2), dtype=np.float32)
    y = np.empty(2 * len(st))
    w = np.empty(2 * len(st))
    minutes = np.zeros(n)
    r = 0
    for duration, home, away, xg_home, xg_away in zip(st["duration"], st["home"], st["away"], st["xg_home"], st["xg_away"]):
        hi, ai = [idx[p] for p in home], [idx[p] for p in away]
        minutes[hi] += duration
        minutes[ai] += duration
        for att, dfn, xg, is_home in ((hi, ai, xg_home, 1.0), (ai, hi, xg_away, 0.0)):
            x[r, att] = 1.0
            x[r, [n + j for j in dfn]] = 1.0
            x[r, 2 * n] = is_home
            x[r, 2 * n + 1] = 1.0
            y[r], w[r] = 90 * xg / duration, duration
            r += 1
    xw = x * w[:, None].astype(np.float32)
    gram = (x.T @ xw).astype(float)
    penalty = alpha * np.eye(2 * n + 2)
    penalty[2 * n, 2 * n] = penalty[2 * n + 1, 2 * n + 1] = 0.0
    coef = np.linalg.solve(gram + penalty, xw.T.astype(float) @ y)
    out = pd.DataFrame({"player_id": players, "pm_off": coef[:n], "pm_def": -coef[n:2 * n], "pm_minutes": minutes})
    out["pm_net"] = out["pm_off"] + out["pm_def"]
    return out[out_cols]


def season_ratings(tables: dict[str, pd.DataFrame], alpha: float = ALPHA) -> pd.DataFrame:
    """Plus-minus d'une compétition-saison depuis ses tables (match, lineup, event, shot) ; vide si une table manque."""
    return fit(stints(tables.get("match"), tables.get("lineup"), tables.get("event"), tables.get("shot")), alpha)
