"""
ScoutVision AI - TPVI hybride (recherche) : l'indice de valeur sportive v1.0 et la note de match du fournisseur

Question : ajouter la note de match de PitchAPI à l'indice (scripts/tpvi.py) améliore-t-il la prévision de
l'impact de la saison suivante, surtout pour les joueurs qui changent de club ? Ce module compare, sans rien
changer à l'indice v1.0 :

  A  l'indice v1.0 (référence) ;
  B  la note seule, réduite par compétition, saison et groupe de poste, rétrécie selon sa fiabilité ;
  C  l'hybride simple : moyenne à parts égales des deux signaux réduits ;
  D  l'hybride appris : ridge des deux signaux sur l'impact de la saison suivante, paires passées seulement
     (Dc : variante ajustée sur le plus-minus de la même saison, écarts entre coéquipiers) ;
  E  les hybrides contextuels : poids par groupe de poste (E1), par niveau de compétition (E2), signaux déjà
     rétrécis chacun selon son temps de jeu (E3), poids appris sur les seuls changements de club (E4).

Règles : chaque paramètre d'une saison S (bruit, niveaux, poids appris) n'utilise que des saisons ≤ S et des
issues connues à la fin de S ; les comparaisons sont appariées (mêmes lignes) avec un bootstrap par joueur ;
un résultat négatif est un résultat. Le module ne produit aucun indice par joueur : seul un rapport de
recherche est écrit (scripts/prepare_tpvi_hybrid.py), réservé au propriétaire.

Lignée : mêmes entrées que l'indice v1.0, plus la colonne `bs_rating_title` de player_match (note du
fournisseur, formule non publiée et non maîtrisée) et, pour l'étude des gardiens, leurs statistiques de match.
Rien de Transfermarkt ni de WhoScored. Méthode et résultats : docs/player-value-index.md.
"""

from __future__ import annotations

import functools
import warnings
import zlib

import numpy as np
import pandas as pd

import tpvi

MODEL_VERSION = "tpvi-hybrid-0.1.0"          # recherche : aucun indice publié sous cette version

RATING_COLUMN = "bs_rating_title"
MATCH_KEYS = ("match_id", "date", "team_id", "player_id", "minutes", "position_slot", "goals_for", "goals_against")
GK_STATS = ("bs_saves", "bs_goals_prevented", "bs_saves_inside_box", "bs_keeper_high_claim", "bs_keeper_sweeper",
            "bs_punches", "bs_accurate_passes", "bs_accurate_passes_total", "bs_long_balls_accurate",
            "bs_long_balls_accurate_total")
# Colonnes lues en plus de celles de l'indice v1.0 : rien d'autre n'est chargé
TABLE_COLUMNS = {"player_match": MATCH_KEYS + (RATING_COLUMN,) + GK_STATS}
FORBIDDEN_FRAGMENTS = tuple(f for f in tpvi.FORBIDDEN_FRAGMENTS if f != "rating")

KEYS = ["comp", "season", "team_id", "player_id"]
MIN_RATED_SHARE = tpvi.MIN_SET_SHARE     # part des minutes notées pour utiliser la note d'un joueur
MIN_PAIRS = 300                          # paires passées pour apprendre des poids
BLEND_ALPHAS = (0.0, 30.0, 100.0, 300.0, 1000.0, 3000.0)
PROXY_ALPHA = 100.0                      # ridge de la note sur les statistiques de l'indice
BOOTSTRAP = 2000
SEED = 20261203
STRONGER = 0.25                          # écart de niveau (écarts-types) pour « compétition plus forte »
LIMITED_MINUTES, SUBSTANTIAL_MINUTES = 900, 1800
GK_MIN_MINUTES, GK_MIN_HALF = 900, 450
FULL_MATCH = 85                          # minutes d'un match entier (buts encaissés imputés au gardien)

# Règle de décision, fixée avant de lire les résultats (docs/player-value-index.md)
MIN_GAIN = 0.02                # gain de corrélation exigé, intervalle à 95 % hors de zéro
MAX_LOSS = 0.02                # perte tolérée sur un segment de recrutement
MIN_COVERAGE = 0.95            # part des lignes notées par l'indice qui doivent porter la note, à chaque niveau
RIGHTS_CONFIRMED = False       # droit de diffuser un indice dérivé de la note du fournisseur : non établi

SEGMENTS = {
    "all": lambda d: np.ones(len(d), bool),
    "same_club": lambda d: ~d["changer"],
    "changed_club": lambda d: d["changer"],
    "changed_club_same_competition": lambda d: d["changer"] & ~d["move"],
    "changed_competition": lambda d: d["move"],
    "changed_club_and_competition": lambda d: d["move"] & d["changer"],
    "stronger_competition": lambda d: d["move"] & (d["lv_d"] - d["lv_o"] > STRONGER),
    "stronger_competition_changed_club": lambda d: d["move"] & d["changer"] & (d["lv_d"] - d["lv_o"] > STRONGER),
    "limited_minutes": lambda d: d["minutes"] < LIMITED_MINUTES,
    "substantial_minutes": lambda d: d["minutes"] >= SUBSTANTIAL_MINUTES,
}
RECRUITMENT_SEGMENTS = ("changed_club", "changed_club_same_competition", "changed_club_and_competition",
                        "stronger_competition", "stronger_competition_changed_club")
MATCH_MINUTE_BINS = (0, 15, 30, 45, 60, 75, 89, 1000)


def _quiet(fn):
    """Les cadres de l'étude reçoivent beaucoup de colonnes une à une : l'avertissement de fragmentation de pandas est sans objet ici."""
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", pd.errors.PerformanceWarning)
            return fn(*args, **kwargs)
    return wrapper


def assert_lineage(columns) -> None:
    """Refuse toute colonne hors de la liste blanche de l'étude ou dont le nom porte un fragment interdit."""
    allowed = set(TABLE_COLUMNS["player_match"])
    for col in columns:
        if col not in allowed:
            raise ValueError(f"colonne hors lignée de l'étude hybride : {col}")
        if any(frag in str(col).lower() for frag in FORBIDDEN_FRAGMENTS):
            raise ValueError(f"colonne interdite dans l'étude hybride : {col}")


# ============================================
# 1. NOTE ET STATISTIQUES DE GARDIEN DEPUIS LES MATCHS
# ============================================

@_quiet
def match_rows(pm: pd.DataFrame, comp: str, season: str) -> dict:
    """player_match d'une compétition et d'une saison → note par joueur, lignes de gardien et sommes d'audit.

    `rating` : par (team_id, player_id), minutes notées et somme note × minutes, pour la saison et pour chaque
    moitié (matchs pairs `a`, impairs `b`, même ordre que tpvi.player_rows). `goalkeepers` : mêmes clés, sommes
    des statistiques de gardien. `audit` : sommes par match (note selon les minutes et le résultat).
    """
    empty = {"rating": pd.DataFrame(), "goalkeepers": pd.DataFrame(), "audit": {}}
    if pm is None or pm.empty:
        return empty
    cols = [c for c in TABLE_COLUMNS["player_match"] if c in pm.columns]
    assert_lineage(cols)
    pm = pm.loc[pd.to_numeric(pm["minutes"], errors="coerce").fillna(0) > 0, cols]
    if pm.empty:
        return empty
    pm = pm.sort_values(["team_id", "player_id", "date", "match_id"], kind="mergesort").reset_index(drop=True)
    minutes = pd.to_numeric(pm["minutes"], errors="coerce").to_numpy(float)
    rating = pd.to_numeric(pm[RATING_COLUMN], errors="coerce").to_numpy(float) if RATING_COLUMN in pm else np.full(len(pm), np.nan)
    has = np.isfinite(rating)
    half = pm.groupby(["team_id", "player_id"]).cumcount().to_numpy() % 2
    ids = pm[["team_id", "player_id"]]

    def grouped(values: dict) -> pd.DataFrame:
        g = pd.concat([ids, pd.DataFrame(values)], axis=1).groupby(["team_id", "player_id"], sort=True).sum().reset_index()
        g.insert(0, "season", season)
        g.insert(0, "comp", comp)
        return g

    weighted = np.where(has, rating * minutes, 0.0)
    out = {"rating": grouped({
        "rt_min": minutes * has, "rt_sum": weighted,
        "rt_min_a": minutes * has * (half == 0), "rt_sum_a": weighted * (half == 0),
        "rt_min_b": minutes * has * (half == 1), "rt_sum_b": weighted * (half == 1)})}

    # gardiens : sommes et minutes couvertes par statistique, par saison et par moitié
    slot = pm["position_slot"].to_numpy() if "position_slot" in pm else np.full(len(pm), None)
    gk = slot == "GK"
    against = pd.to_numeric(pm["goals_against"], errors="coerce").to_numpy(float) if "goals_against" in pm else np.full(len(pm), np.nan)
    whole = gk & (minutes >= FULL_MATCH) & np.isfinite(against)
    values = {}
    series = {"rating": rating, "conceded": np.where(whole, against, np.nan)}
    for stat in GK_STATS:
        series[stat[3:]] = pd.to_numeric(pm[stat], errors="coerce").to_numpy(float) if stat in pm else np.full(len(pm), np.nan)
    prevented = series["goals_prevented"]
    series["shots_on_target_value"] = np.where(whole & np.isfinite(prevented), against + prevented, np.nan)     # xG cadré subi
    series["prevented_full"] = np.where(whole, prevented, np.nan)
    for name, v in series.items():
        ok = gk & np.isfinite(v)
        scale = minutes if name == "rating" else 1.0
        for tag, sel in (("", ok), ("_a", ok & (half == 0)), ("_b", ok & (half == 1))):
            values[f"g_{name}{tag}"] = np.where(sel, v * scale, 0.0)
            values[f"m_{name}{tag}"] = minutes * sel
    for tag, sel in (("", gk), ("_a", gk & (half == 0)), ("_b", gk & (half == 1))):
        values[f"minutes{tag}"] = minutes * sel
    g = grouped(values)
    out["goalkeepers"] = g[g["minutes"] > 0].reset_index(drop=True)

    # audit par match : note selon les minutes jouées et le résultat de l'équipe
    audit = {"rows": int(len(pm)), "rated": int(has.sum())}
    bins = np.digitize(minutes, MATCH_MINUTE_BINS[1:-1], right=True)
    for b in range(len(MATCH_MINUTE_BINS) - 1):
        m = bins == b
        audit[f"bin{b}"] = [int(m.sum()), int((m & has).sum()), float(rating[m & has].sum()), float((rating[m & has] ** 2).sum())]
    if "goals_for" in pm:
        diff = pd.to_numeric(pm["goals_for"], errors="coerce").to_numpy(float) - against
        m = has & (minutes >= 60) & np.isfinite(diff)
        r, d = rating[m], diff[m]
        audit["result"] = [int(m.sum()), float(r.sum()), float(d.sum()), float((r * r).sum()), float((d * d).sum()), float((r * d).sum())]
        for name, sel in (("loss", d < 0), ("draw", d == 0), ("win", d > 0)):
            audit[name] = [int(sel.sum()), float(r[sel].sum())]
    out["audit"] = audit
    return out


def merge_audits(audits: list[dict]) -> dict:
    """Additionne les sommes d'audit de plusieurs archives."""
    total: dict = {}
    for a in audits:
        for k, v in a.items():
            if isinstance(v, list):
                total[k] = [x + y for x, y in zip(total.get(k, [0] * len(v)), v)]
            else:
                total[k] = total.get(k, 0) + v
    return total


# ============================================
# 2. SIGNAUX RÉDUITS ET CANDIDATS
# ============================================

def _reduce(values: np.ndarray, codes: np.ndarray, mask: np.ndarray):
    """Centre-réduit `values` dans chaque groupe `codes`, sur les lignes `mask` ; renvoie z, moyenne, écart-type, effectif."""
    s = pd.Series(np.where(mask, values, np.nan))
    g = s.groupby(codes)
    mean, sd = g.transform("mean").to_numpy(), g.transform("std").replace(0, np.nan).to_numpy()
    with np.errstate(divide="ignore", invalid="ignore"):
        return (s.to_numpy() - mean) / sd, mean, sd, g.transform("count").to_numpy()


def _ratio(num, den) -> np.ndarray:
    num, den = np.asarray(num, float), np.asarray(den, float)
    with np.errstate(divide="ignore", invalid="ignore"):
        return np.where(den > 0, num / den, np.nan)


def signals(scored: pd.DataFrame, ratings: pd.DataFrame) -> pd.DataFrame:
    """Lignes de champ de l'indice v1.0 (compute()['rows']) et note du fournisseur, sur une population commune.

    Ajoute `rated`, `rating` (moyenne pondérée par les minutes), `ok` (ligne notée par les deux signaux, groupe
    d'au moins tpvi.MIN_GROUP joueurs), et les deux signaux réduits sur cette population : `zt` (indice v1.0)
    et `zr` (note), avec leurs moitiés `zta`, `ztb`, `zra`, `zrb`.
    """
    f = scored[scored["group"].isin(tpvi.OUTFIELD_GROUPS)].merge(ratings, on=KEYS, how="left").reset_index(drop=True)
    for c in ("rt_min", "rt_sum", "rt_min_a", "rt_sum_a", "rt_min_b", "rt_sum_b"):
        f[c] = pd.to_numeric(f[c], errors="coerce").fillna(0.0) if c in f else 0.0
    f["rated"] = (f["rt_min"] >= MIN_RATED_SHARE * f["minutes"]) & (f["rt_min"] > 0)
    f["rating"] = np.where(f["rated"], _ratio(f["rt_sum"], f["rt_min"]), np.nan)
    codes = f.groupby(["comp", "season", "group"], sort=True).ngroup().to_numpy()
    both = (f["rated"] & np.isfinite(f["z"])).to_numpy()
    zr, mean, sd, n = _reduce(f["rating"].to_numpy(float), codes, both)
    ok = both & (n >= tpvi.MIN_GROUP) & np.isfinite(zr)
    zt, mt, st, _ = _reduce(f["z"].to_numpy(float), codes, ok)
    f["ok"] = ok
    f["zt"], f["zr"] = np.where(ok, zt, np.nan), np.where(ok, zr, np.nan)
    with np.errstate(divide="ignore", invalid="ignore"):
        f["zta"], f["ztb"] = (f["za"].to_numpy(float) - mt) / st, (f["zb"].to_numpy(float) - mt) / st
        f["zra"] = (_ratio(f["rt_sum_a"], f["rt_min_a"]) - mean) / sd
        f["zrb"] = (_ratio(f["rt_sum_b"], f["rt_min_b"]) - mean) / sd
    f["tier3"] = f["tier"].clip(upper=3)
    return f


def _context(f: pd.DataFrame) -> dict:
    order = sorted(f["season"].unique())
    rank = f["season"].map({s: i for i, s in enumerate(order)}).to_numpy()
    codes = f.groupby(["comp", "season", "group"], sort=True).ngroup().to_numpy()
    minutes = f["minutes"].to_numpy(float)
    with np.errstate(divide="ignore", invalid="ignore"):
        inv = np.where(f["ok"].to_numpy() & (minutes > 0), 1.0 / minutes, np.nan)
    return {"order": order, "rank": rank, "codes": codes, "group": f["group"].to_numpy(), "set": f["set"].to_numpy(), "inv": inv,
            "mean_inv": pd.Series(inv).groupby(codes).transform("mean").to_numpy()}


def combine(f: pd.DataFrame, name: str, weights_of, category: str | None = None, halves=("ma", "mb")) -> dict:
    """Score `name` = w_t × zt + w_r × zr, puis fiabilité comme tpvi.score_set (ν par jeu de statistiques et groupe de
    poste, estimé sur les saisons ≤ S).

    `weights_of(k)` : poids de la saison de rang k, {catégorie ou None: (w_t, w_r, ...)} ; vide = saison non
    notée. Ajoute les colonnes `<name>_z`, `_za`, `_zb`, `_nu`, `_tau2`, `_r`, `_u`, `_var_u`, `_xhat`.
    """
    ctx = _context(f)
    n = len(f)
    ok = f["ok"].to_numpy()
    zt, zr = f["zt"].to_numpy(float), f["zr"].to_numpy(float)
    ha, hb = f[halves[0]].to_numpy(float), f[halves[1]].to_numpy(float)
    cat = f[category].to_numpy() if category else None
    cols = {c: np.full(n, np.nan) for c in ("z", "za", "zb", "nu", "tau2", "r", "u", "var_u")}
    log = {}
    for k, season in enumerate(ctx["order"]):
        weights = weights_of(k)
        if not weights:
            continue
        log[season] = {str(c): [round(float(v), 4) for v in w[:2]] + list(w[2:]) for c, w in weights.items()}
        wt, wr = np.full(n, np.nan), np.full(n, np.nan)
        for c, w in weights.items():
            sel = slice(None) if c is None else cat == c
            wt[sel], wr[sel] = w[0], w[1]
        z, mean, sd, _ = _reduce(wt * zt + wr * zr, ctx["codes"], ok)
        with np.errstate(divide="ignore", invalid="ignore"):
            za = (wt * f["zta"].to_numpy(float) + wr * f["zra"].to_numpy(float) - mean) / sd
            zb = (wt * f["ztb"].to_numpy(float) + wr * f["zrb"].to_numpy(float) - mean) / sd
        for name_set, g in ((a, b) for a in tpvi.FEATURE_SETS for b in tpvi.OUTFIELD_GROUPS):
            # bruit par jeu de statistiques et par groupe de poste, comme l'indice v1.0
            in_group = np.isfinite(z) & (ctx["group"] == g) & (ctx["set"] == name_set)
            cur = in_group & (ctx["rank"] == k)
            if not cur.any():
                continue
            win = in_group & (ctx["rank"] <= k)
            nu = tpvi.noise_constant(za[win], zb[win], ha[win], hb[win])
            if not np.isfinite(nu):          # jeu trop rare dans la fenêtre : bruit du groupe entier
                pooled = np.isfinite(z) & (ctx["group"] == g) & (ctx["rank"] <= k)
                nu = tpvi.noise_constant(za[pooled], zb[pooled], ha[pooled], hb[pooled])
            tau2 = np.clip(1.0 - nu * ctx["mean_inv"][cur], *tpvi.TAU2_BOUNDS)
            noise = nu * ctx["inv"][cur]
            cols["z"][cur], cols["za"][cur], cols["zb"][cur] = z[cur], za[cur], zb[cur]
            cols["nu"][cur], cols["tau2"][cur], cols["r"][cur] = nu, tau2, tau2 / (tau2 + noise)
            cols["u"][cur], cols["var_u"][cur] = z[cur] / np.sqrt(tau2), noise / tau2
    for c, v in cols.items():
        f[f"{name}_{c}"] = v
    f[f"{name}_xhat"] = f[f"{name}_r"] * f[f"{name}_u"]
    return log


def levels(f: pd.DataFrame, name: str) -> dict:
    """Niveaux des compétitions d'après le score `name` (liens des saisons ≤ S), puis x = xhat + niveau."""
    ctx = _context(f)
    season_order = {s: i for i, s in enumerate(ctx["order"])}
    level, se, store = np.full(len(f), np.nan), np.full(len(f), np.nan), {}
    for k, season in enumerate(ctx["order"]):
        win = (ctx["rank"] <= k) & np.isfinite(f[f"{name}_u"].to_numpy()) & np.isfinite(f[f"{name}_var_u"].to_numpy())
        if not win.any():
            continue
        obs = f.loc[win, ["player_id", "comp", "season", "minutes"]].assign(u=f.loc[win, f"{name}_u"], var_u=f.loc[win, f"{name}_var_u"])
        tiers = f[ctx["rank"] <= k].groupby("comp")["tier"].first().to_dict()
        fit = tpvi.fit_levels(tpvi.level_links(tpvi._by_competition(obs), season_order), tiers)
        store[season] = fit
        cur = ctx["rank"] == k
        level[cur] = f.loc[cur, "comp"].map(lambda c: fit["levels"].get(c, {}).get("level", np.nan))
        se[cur] = f.loc[cur, "comp"].map(lambda c: fit["levels"].get(c, {}).get("se", np.nan))
    unranked = ~(se < tpvi.MAX_LEVEL_SE)
    level[unranked], se[unranked] = np.nan, np.nan
    f[f"{name}_level"] = level
    f[f"{name}_x"] = f[f"{name}_xhat"] + level
    f[f"{name}_var"] = (1.0 - f[f"{name}_r"]) + se ** 2
    return store


def blend_ridge(x: np.ndarray, y: np.ndarray, weight: np.ndarray, folds: np.ndarray, alphas=BLEND_ALPHAS):
    """Ridge sans constante de y sur quelques signaux ; alpha choisi par validation croisée groupée."""
    w = weight / weight.mean()

    def fit(m, alpha):
        xw = x[m] * w[m, None]
        return np.linalg.solve(xw.T @ x[m] + alpha * np.eye(x.shape[1]), xw.T @ y[m])

    best, best_err = alphas[0], np.inf
    groups = np.unique(folds)
    if len(groups) >= 3:
        for alpha in alphas:
            err = 0.0
            for g in groups:
                held = folds == g
                err += float((w[held] * (y[held] - x[held] @ fit(~held, alpha)) ** 2).sum())
            if err < best_err - 1e-12:
                best, best_err = alpha, err
    return fit(np.ones(len(y), bool), best), best


def _folds(d: pd.DataFrame) -> np.ndarray:
    return (d["comp"].astype(str) + "|" + d["season"].astype(str)).astype("category").cat.codes.to_numpy() % tpvi.CV_FOLDS


def learned_weights(pairs: pd.DataFrame, k: int, columns=("zt", "zr"), by: str | None = None, changers_only: bool = False,
                    minute_weights: bool = True) -> dict:
    """Poids appris sur les paires S' → S'+1 dont l'issue est connue à la fin de la saison de rang k (S'+1 ≤ k)."""
    d = pairs[(pairs["k"] <= k - 1) & np.isfinite(pairs[list(columns)]).all(axis=1)]
    if changers_only:
        d = d[d["changer"]]
    out = {}
    for c in ([None] if by is None else sorted(d[by].dropna().unique())):
        dd = d if c is None else d[d[by] == c]
        if len(dd) < MIN_PAIRS:
            continue
        weight = dd["minutes"].to_numpy(float) if minute_weights else np.ones(len(dd))
        beta, alpha = blend_ridge(dd[list(columns)].to_numpy(float), dd["y"].to_numpy(float), weight, _folds(dd))
        out[c] = (float(beta[0]), float(beta[1]), alpha, int(len(dd)))
    return out


def concurrent_weights(f: pd.DataFrame, k: int) -> dict:
    """Poids appris sur le plus-minus de la même saison, écarts entre coéquipiers, saisons de rang ≤ k."""
    ctx = _context(f)
    target = f["target"].to_numpy(float)
    m = f["ok"].to_numpy() & (ctx["rank"] <= k) & np.isfinite(target)
    if m.sum() < MIN_PAIRS:
        return {}
    w = f["minutes"].to_numpy(float)[m]
    w = w / w.mean()
    team = np.unique(f.groupby(["comp", "season", "team_id"], sort=True).ngroup().to_numpy()[m], return_inverse=True)[1]
    x = tpvi._center(np.column_stack([f["zt"].to_numpy(float)[m], f["zr"].to_numpy(float)[m]]), team, w)
    y = tpvi._center(target[m], team, w)[:, 0]
    beta, alpha = blend_ridge(x, y, w, _folds(f[m]))
    return {None: (float(beta[0]), float(beta[1]), alpha, int(m.sum()))}


def _team_adjusted(f: pd.DataFrame) -> np.ndarray:
    """Critère d'un joueur moins la moyenne des autres joueurs de son équipe (au moins cinq autres)."""
    t = f["target_ok"]
    g = t.groupby([f["comp"], f["season"], f["team_id"]])
    total, count = g.transform("sum"), g.transform("count")
    return np.where(count >= 6, t - (total - t) / (count - 1).replace(0, np.nan), np.nan)


def _pairs(f: pd.DataFrame, order: list[str], v1_levels: dict) -> pd.DataFrame:
    """Paires S → S+1 (ligne principale du joueur), issue `y`, critère hors équipe d'arrivée `y_team`."""
    p = tpvi._pairs(f, order)
    p["k"] = p["season"].map({s: i for i, s in enumerate(order)})
    p["y"], p["y_team"] = p["target_ok_n"], p["target_team_n"]
    p = p[np.isfinite(p["y"])].copy()
    p["move"] = p["comp"] != p["comp_n"]
    # niveaux connus à la fin de la saison S (paramètres v1.0 de S)
    p["lv_o"] = [v1_levels.get(s, {}).get(c, {}).get("level", np.nan) for c, s in zip(p["comp"], p["season"])]
    p["lv_d"] = [v1_levels.get(s, {}).get(c, {}).get("level", np.nan) for c, s in zip(p["comp_n"], p["season"])]
    return p


@_quiet
def candidates(scored: pd.DataFrame, ratings: pd.DataFrame, target: pd.DataFrame, v1_levels: dict) -> dict:
    """Calcule tous les candidats. `scored` : lignes publiées de l'indice v1.0 ; `target` : critère par ligne.

    Renvoie {"frame": lignes avec les scores de chaque candidat, "pairs": paires S → S+1, "weights": poids appris
    par saison, "levels": niveaux des candidats B et C par saison, "order": saisons}.
    """
    f = signals(scored, ratings).merge(target[KEYS + ["target", "pm_minutes"]], on=KEYS, how="left")
    f["target_ok"] = f["target"].where(f["pm_minutes"] >= tpvi.MIN_TARGET_MINUTES)
    f["target_team"] = _team_adjusted(f)
    order = sorted(f["season"].unique())
    weights = {
        "B": combine(f, "B", lambda k: {None: (0.0, 1.0)}, halves=("rt_min_a", "rt_min_b")),
        "C": combine(f, "C", lambda k: {None: (0.5, 0.5)}),
    }
    base = _pairs(f, order, v1_levels)
    base = base[base["ok"]]
    weights["D"] = combine(f, "D", lambda k: learned_weights(base, k))
    weights["Dc"] = combine(f, "Dc", lambda k: concurrent_weights(f, k))
    weights["E1"] = combine(f, "E1", lambda k: learned_weights(base, k, by="group"), "group")
    weights["E2"] = combine(f, "E2", lambda k: learned_weights(base, k, by="tier3"), "tier3")
    weights["E4"] = combine(f, "E4", lambda k: learned_weights(base, k, changers_only=True))
    # E3 : mélange des deux signaux déjà rétrécis chacun selon sa fiabilité
    shrunk = _pairs(f, order, v1_levels)
    f["E3_xhat"], weights["E3"] = np.nan, {}
    for k, season in enumerate(order):
        w = learned_weights(shrunk, k, columns=("xhat", "B_xhat"), minute_weights=False)
        if w:
            cur = (f["season"] == season).to_numpy()
            f.loc[cur, "E3_xhat"] = w[None][0] * f.loc[cur, "xhat"] + w[None][1] * f.loc[cur, "B_xhat"]
            weights["E3"][season] = {"None": [round(w[None][0], 4), round(w[None][1], 4), w[None][2], w[None][3]]}
    lv = {name: levels(f, name) for name in ("B", "C")}
    # déploiement : hybride là où la note existe, indice v1.0 ailleurs
    f["A_xhat"] = f["xhat"]
    f["Cdep_xhat"] = f["C_xhat"].where(np.isfinite(f["C_xhat"]), f["xhat"])
    f["Ddep_xhat"] = f["D_xhat"].where(np.isfinite(f["D_xhat"]), f["xhat"])
    pairs = _pairs(f, order, v1_levels)
    for name in ("B", "C"):
        store = lv[name]
        lo = [store.get(s, {}).get("levels", {}).get(c, {}).get("level", np.nan) for c, s in zip(pairs["comp"], pairs["season"])]
        ld = [store.get(s, {}).get("levels", {}).get(c, {}).get("level", np.nan) for c, s in zip(pairs["comp_n"], pairs["season"])]
        pairs[f"{name}adj_xhat"] = pairs[f"{name}_xhat"] + np.array(lo, float) - np.array(ld, float)
    pairs["Aadj_xhat"] = pairs["xhat"] + pairs["lv_o"] - pairs["lv_d"]
    pairs["CadjA_xhat"] = pairs["C_xhat"] + pairs["lv_o"] - pairs["lv_d"]       # hybride, niveaux de l'indice v1.0
    return {"frame": f, "pairs": pairs, "weights": weights, "levels": lv, "order": order}


# ============================================
# 3. COMPARAISONS APPARIÉES
# ============================================

def _rank(v: np.ndarray) -> np.ndarray:
    return pd.Series(v).rank().to_numpy()


def _top_decile(pred: np.ndarray, y: np.ndarray) -> tuple[float, float]:
    """Précision du décile supérieur (part de ses joueurs dans le décile supérieur réel) et issue moyenne."""
    k = max(int(round(0.1 * len(y))), 1)
    top = np.argsort(-pred, kind="mergesort")[:k]
    return float((y[top] >= np.sort(y)[-k]).mean()), float(y[top].mean())


def _bootstrap(x: np.ndarray, y: np.ndarray, players: np.ndarray, reps: int, rng) -> np.ndarray:
    """Corrélations de chaque colonne de x avec y sur des rééchantillons de joueurs (tirage avec remise)."""
    unique, idx = np.unique(players, return_inverse=True)
    out = []
    for start in range(0, reps, 200):
        b = min(200, reps - start)
        w = rng.multinomial(len(unique), np.full(len(unique), 1.0 / len(unique)), size=b).astype(float)[:, idx]
        sw = w.sum(1, keepdims=True)
        mx, my = w @ x / sw, (w @ y / sw[:, 0])[:, None]
        cov = w @ (x * y[:, None]) / sw - mx * my
        vx, vy = w @ (x ** 2) / sw - mx ** 2, (w @ (y ** 2) / sw[:, 0])[:, None] - my ** 2
        with np.errstate(divide="ignore", invalid="ignore"):
            out.append(cov / np.sqrt(vx * vy))
    return np.vstack(out)


def compare(d: pd.DataFrame, names: list[str], label: str, y: str = "y", base: str | None = None, reps: int = BOOTSTRAP,
            ranking: bool = True) -> dict:
    """Corrélations de chaque candidat avec l'issue `y` sur les lignes où tous existent, et écart apparié à `base`.

    Par candidat : r et son intervalle à 95 %, rho de Spearman, précision et issue moyenne du décile supérieur ;
    face à la référence : dr, drho, leurs intervalles à 95 % (bootstrap par joueur) et la part des tirages ≤ 0.
    """
    base = base or names[0]
    cols = [f"{n}_xhat" for n in names]
    d = d[np.isfinite(d[cols].to_numpy(float)).all(axis=1) & np.isfinite(d[y].to_numpy(float))]
    res: dict = {"n": int(len(d)), "players": int(d["player_id"].nunique())}
    if len(d) < 100:
        return res
    x, target, players = d[cols].to_numpy(float), d[y].to_numpy(float), d["player_id"].to_numpy()
    if (x.std(axis=0) == 0).any() or target.std() == 0:
        return res
    xr, yr = np.column_stack([_rank(x[:, j]) for j in range(len(cols))]), _rank(target)
    rng = np.random.default_rng([SEED, zlib.crc32(label.encode("utf-8"))])
    boot, boot_rank = _bootstrap(x, target, players, reps, rng), _bootstrap(xr, yr, players, reps, rng)
    j0 = names.index(base)
    pct = lambda v: [round(float(q), 3) for q in np.nanpercentile(v, [2.5, 97.5])]      # noqa: E731
    for j, name in enumerate(names):
        r, rho = float(np.corrcoef(x[:, j], target)[0, 1]), float(np.corrcoef(xr[:, j], yr)[0, 1])
        e = {"r": round(r, 3), "r_ci": pct(boot[:, j]), "rho": round(rho, 3)}
        if ranking:
            precision, mean = _top_decile(x[:, j], target)
            e["top_decile_precision"], e["top_decile_mean"] = round(precision, 3), round(mean, 3)
        if j != j0:
            dr, drho = boot[:, j] - boot[:, j0], boot_rank[:, j] - boot_rank[:, j0]
            e["dr"] = round(r - float(np.corrcoef(x[:, j0], target)[0, 1]), 3)
            e["dr_ci"], e["share_not_better"] = pct(dr), round(float((dr <= 0).mean()), 3)
            e["drho"] = round(rho - float(np.corrcoef(xr[:, j0], yr)[0, 1]), 3)
            e["drho_ci"] = pct(drho)
        res[name] = e
    return res


def _coverage(f: pd.DataFrame, name: str, halves=("ma", "mb")) -> dict:
    """Une moitié de saison prédit l'autre : part des écarts dans les intervalles à 50, 80 et 95 %."""
    z = {50: 0.6745, 80: tpvi.Z80, 95: 1.96}
    hits, total = {q: 0 for q in z}, 0
    for src, dst in ((0, 1), (1, 0)):
        ms, md = f[halves[src]].to_numpy(float), f[halves[dst]].to_numpy(float)
        zs, zd = f[f"{name}_z{'ab'[src]}"].to_numpy(float), f[f"{name}_z{'ab'[dst]}"].to_numpy(float)
        tau2, nu = f[f"{name}_tau2"].to_numpy(float), f[f"{name}_nu"].to_numpy(float)
        ok = np.isfinite(zs) & np.isfinite(zd) & (ms >= tpvi.MIN_HALF_MINUTES) & (md >= tpvi.MIN_HALF_MINUTES) & np.isfinite(nu)
        r = tau2[ok] / (tau2[ok] + nu[ok] / ms[ok])
        err = np.abs(zd[ok] - r * zs[ok]) / np.sqrt(tau2[ok] * (1 - r) + nu[ok] / md[ok])
        total += int(ok.sum())
        for q, zq in z.items():
            hits[q] += int((err <= zq).sum())
    return {"n": total, **{f"coverage_{q}": (round(h / total, 3) if total else None) for q, h in hits.items()}}


@_quiet
def evaluate(cand: dict, reps: int = BOOTSTRAP) -> dict:
    """Tableaux de comparaison des candidats sur les segments, les postes, les niveaux et les saisons."""
    f, pairs, order = cand["frame"], cand["pairs"], cand["order"]
    learned = pairs[np.isfinite(pairs["D_xhat"])]
    out: dict = {"weights": cand["weights"]}

    def segments(d, names, label, **kw):
        return {seg: compare(d[np.asarray(rule(d), bool)], names, f"{label}/{seg}", reps=reps, **kw) for seg, rule in SEGMENTS.items()}

    # population commune (indice et note) : toutes les saisons pour A, B, C ; saisons où les poids appris existent pour D
    out["common"] = segments(pairs, ["A", "B", "C"], "common")
    out["common_learned"] = segments(learned, ["A", "B", "C", "D", "Dc"], "learned")
    # hybrides contextuels contre l'hybride simple
    out["context"] = {seg: compare(learned[np.asarray(SEGMENTS[seg](learned), bool)], ["C", "D", "Dc", "E1", "E2", "E3", "E4"],
                                   f"context/{seg}", reps=reps, ranking=False)
                      for seg in ("all", "same_club", "changed_club", "changed_club_and_competition", "limited_minutes", "substantial_minutes")}
    # déploiement : toutes les lignes de l'indice, hybride là où la note existe
    out["deployment"] = segments(pairs, ["A", "Cdep", "Ddep"], "deployment")
    # critère hors équipe d'arrivée : le joueur fait-il mieux que ses nouveaux coéquipiers ?
    out["destination_team"] = segments(pairs, ["A", "B", "C"], "team", y="y_team", ranking=False)
    # changement de compétition : prédiction ramenée au niveau de la compétition d'arrivée
    moves = {s: SEGMENTS[s] for s in ("changed_competition", "changed_club_and_competition", "stronger_competition", "stronger_competition_changed_club")}
    moves["weaker_competition"] = lambda d: d["move"] & (d["lv_d"] - d["lv_o"] < -STRONGER)
    out["level_adjusted"] = {seg: compare(pairs[np.asarray(rule(pairs), bool)], ["Aadj", "A", "Badj", "Cadj", "CadjA"], f"adjusted/{seg}", reps=reps)
                             for seg, rule in moves.items()}
    for key, col in (("by_group", "group"), ("by_tier", "tier"), ("by_season", "season"), ("by_set", "set")):
        out[key] = {}
        for v in sorted(pairs[col].dropna().unique()):
            d = pairs[pairs[col] == v]
            label = str(int(v)) if col == "tier" else str(v)
            out[key][label] = {"all": compare(d, ["A", "B", "C"], f"{key}/{label}", reps=reps, ranking=False),
                               "changed_club": compare(d[d["changer"]], ["A", "B", "C"], f"{key}/{label}/changed", reps=reps, ranking=False)}
    # stabilité du score réduit d'une saison à la suivante, population commune
    both = pairs[np.isfinite(pairs["C_z"]) & np.isfinite(pairs["C_z_n"])]
    out["stability"] = {name: {seg: tpvi._corr(d[col], d[f"{col}_n"]) for seg, d in (("all", both), ("same_club", both[~both["changer"]]), ("changed_club", both[both["changer"]]))}
                        for name, col in (("A", "zt"), ("B", "B_z"), ("C", "C_z"))}
    # calibration : moitié de saison contre l'autre, et saison suivante dans l'intervalle à 80 %
    common = f[f["ok"]]
    v1 = common.assign(A_za=common["za"], A_zb=common["zb"], A_tau2=common["tau2"], A_nu=common["nu"])
    out["calibration"] = {"split_half": {"A": _coverage(v1, "A"), "B": _coverage(common, "B", ("rt_min_a", "rt_min_b")), "C": _coverage(common, "C"),
                                         "C_by_season": {s: _coverage(common[common["season"] == s], "C").get("coverage_80") for s in order}}}
    inside = {}
    d = pairs[np.isfinite(pairs["C_x"]) & np.isfinite(pairs["C_x_n"]) & np.isfinite(pairs["x"]) & np.isfinite(pairs["x_n"]) & np.isfinite(pairs["B_x"]) & np.isfinite(pairs["B_x_n"])]
    for name, x, var in (("A", "x", "var"), ("B", "B_x", "B_var"), ("C", "C_x", "C_var")):
        inside[name] = round(float((np.abs(d[f"{x}_n"] - d[x]) <= tpvi.Z80 * np.sqrt(d[var])).mean()), 3) if len(d) else None
    out["calibration"]["next_season_inside_80"] = {"n": int(len(d)), **inside}
    deciles = pairs[np.isfinite(pairs["C_xhat"]) & np.isfinite(pairs["xhat"])]
    out["calibration"]["outcome_by_decile"] = {name: [round(float(v), 3) for v in deciles.groupby(pd.qcut(deciles[col], 10, labels=False, duplicates="drop"))["y"].mean()]
                                               for name, col in (("A", "xhat"), ("C", "C_xhat"))} if len(deciles) >= 100 else {}
    # indice mixte : hybride (niveaux v1.0) là où la note existe, indice v1.0 ailleurs
    m = f[f["ok"] & np.isfinite(f["x"]) & np.isfinite(f["C_xhat"])]
    gap = pd.Series(tpvi.to_index(m["C_xhat"] + m["level"]) - tpvi.to_index(m["x"]))
    out["mixed_index"] = {"rows": int(len(m)), "within_competition_sd": {"A": round(float(m["xhat"].std()), 3), "C": round(float(m["C_xhat"].std()), 3)},
                          "mean_reliability": {"A": round(float(m["r"].mean()), 3), "C": round(float(m["C_r"].mean()), 3)},
                          "index_gap": {"median_abs": round(float(gap.abs().median()), 2), "p90_abs": round(float(gap.abs().quantile(0.9)), 2),
                                        "share_above_5": round(float((gap.abs() > 5).mean()), 3)} if len(m) else {}}
    return out


# ============================================
# 4. AUDIT DE LA NOTE DU FOURNISSEUR
# ============================================

def _share(mask) -> float | None:
    mask = np.asarray(mask, float)
    return round(float(mask.mean()), 3) if len(mask) else None


def rating_audit(cand: dict, lagged: pd.DataFrame, baselines: pd.DataFrame, match_audit: dict, v1_levels: dict) -> dict:
    """Couverture, distribution, temps de jeu, résultat des matchs, lien avec l'indice et son critère, stabilité, niveaux."""
    f, pairs, order = cand["frame"], cand["pairs"], cand["order"]
    scored = f[np.isfinite(f["x"])]
    out: dict = {"column": RATING_COLUMN, "formula": "non publiée, non maîtrisée par Tessera", "min_rated_share": MIN_RATED_SHARE}
    by = lambda col: {(str(int(k)) if col == "tier" else str(k)): {"share": _share(d["rated"]), "rows": int(len(d))} for k, d in scored.groupby(col)}      # noqa: E731
    comp_share = scored.groupby(["season", "comp"])["rated"].mean()
    out["coverage"] = {
        "scored_rows": int(len(scored)), "rated_share": _share(scored["rated"]),
        "by_season": by("season"), "by_tier": by("tier"), "by_group": by("group"), "by_set": by("set"),
        "by_season_and_tier": {s: {str(int(t)): _share(d["rated"]) for t, d in g.groupby("tier")} for s, g in scored.groupby("season")},
        "competitions": {s: {"total": int(len(v)), "rated": int((v > 0.8).sum()), "unrated": int((v < 0.05).sum()), "partial": int(((v >= 0.05) & (v <= 0.8)).sum())}
                         for s, v in ((s, comp_share[s]) for s in order if s in comp_share.index.get_level_values(0))},
        "match_rows": {"total": match_audit.get("rows"), "rated_share": round(match_audit["rated"] / match_audit["rows"], 3) if match_audit.get("rows") else None},
    }
    # distribution brute : la moyenne et la dispersion sont-elles les mêmes dans chaque compétition ?
    regular = f[f["rated"] & (f["minutes"] >= LIMITED_MINUTES)]
    stats = lambda d: {"mean": round(float(d["rating"].mean()), 3), "sd": round(float(d["rating"].std()), 3), "rows": int(len(d))}      # noqa: E731
    cs = regular.groupby(["comp", "season"])["rating"].agg(["mean", "std", "size"])
    cs = cs[cs["size"] >= 100]
    last = v1_levels.get(order[-1], {})
    by_comp = regular.groupby("comp")["rating"].mean().to_frame("mean")
    by_comp["level"] = [last.get(c, {}).get("level", np.nan) for c in by_comp.index]
    by_comp = by_comp.dropna()
    out["distribution"] = {
        "minutes_floor": LIMITED_MINUTES, "overall": stats(regular),
        "by_tier": {str(int(t)): stats(d) for t, d in regular.groupby("tier")}, "by_season": {s: stats(d) for s, d in regular.groupby("season")},
        "by_group": {g: stats(d) for g, d in regular.groupby("group")},
        "competition_season_means": {"count": int(len(cs)), "min": round(float(cs["mean"].min()), 3), "max": round(float(cs["mean"].max()), 3),
                                     "sd": round(float(cs["mean"].std()), 3)} if len(cs) else {},
        "raw_mean_vs_estimated_level": tpvi._corr(by_comp["mean"], by_comp["level"]),
    }
    # temps de jeu et résultat du match
    bins = {}
    for b in range(len(MATCH_MINUTE_BINS) - 1):
        n, rated, s1, s2 = match_audit.get(f"bin{b}", [0, 0, 0.0, 0.0])
        bins[f"{MATCH_MINUTE_BINS[b]}-{MATCH_MINUTE_BINS[b + 1]}"] = {
            "rows": n, "rated_share": round(rated / n, 3) if n else None, "mean": round(s1 / rated, 3) if rated else None,
            "sd": round(float(np.sqrt(max(s2 / rated - (s1 / rated) ** 2, 0.0))), 3) if rated else None}
    out["playing_time"] = {"match_rating_by_minutes": bins, "season_rating_vs_minutes": tpvi._corr(f["zr"], f["minutes"]),
                           "index_vs_minutes": tpvi._corr(f.loc[f["ok"], "zt"], f.loc[f["ok"], "minutes"])}
    if match_audit.get("result", [0])[0]:
        n, sr, sd_, srr, sdd, srd = match_audit["result"]
        cov, vr, vd = srd / n - sr / n * sd_ / n, srr / n - (sr / n) ** 2, sdd / n - (sd_ / n) ** 2
        out["match_result"] = {"rows": n, "rating_vs_team_goal_difference": round(float(cov / np.sqrt(vr * vd)), 3) if vr > 0 and vd > 0 else None,
                               **{f"mean_{k}": round(match_audit[k][1] / match_audit[k][0], 3) if match_audit[k][0] else None for k in ("loss", "draw", "win")}}
    # lien avec l'indice et les références simples
    m = f[f["ok"] & (f["minutes"] >= LIMITED_MINUTES)].merge(baselines, on=KEYS, how="left")
    team = [m["comp"], m["season"], m["team_id"]]
    between = lambda col: round(float(m.groupby(team)[col].transform("mean").var() / m[col].var()), 3) if len(m) > 30 else None      # noqa: E731
    out["components"] = {
        "rows": int(len(m)), "rating_vs_index": tpvi._corr(m["zr"], m["zt"]),
        "rating_vs_index_by_group": {g: tpvi._corr(d["zr"], d["zt"]) for g, d in m.groupby("group")},
        "rating_vs": {b: tpvi._corr(m["zr"], m[b]) for b in ("xg_xa", "goals_assists", "vaep", "playing_time")},
        "index_vs": {b: tpvi._corr(m["zt"], m[b]) for b in ("xg_xa", "goals_assists", "vaep", "playing_time")},
        "between_team_variance_share": {"rating": between("zr"), "index": between("zt")},
    }
    # recouvrement avec le critère de la même saison (indice : paramètres des saisons passées)
    t = f[f["ok"]].merge(lagged[KEYS + ["z"]].rename(columns={"z": "z_lag"}), on=KEYS, how="left")
    t = t[np.isfinite(t["z_lag"]) & np.isfinite(t["target_ok"])]
    if len(t) >= 100:
        codes = t.groupby(["comp", "season", "team_id"], sort=True).ngroup().to_numpy()
        ones = np.ones(len(t))
        center = lambda col: tpvi._center(t[col].to_numpy(float), codes, ones)[:, 0]      # noqa: E731
        y, zl, zr = center("target_ok"), center("z_lag"), center("zr")
        x = np.column_stack([zl, zr])
        beta = np.linalg.lstsq(x, y, rcond=None)[0]
        r2 = lambda xx, b: round(float(1 - ((y - xx @ b) ** 2).sum() / (y ** 2).sum()), 4)      # noqa: E731
        out["criterion_overlap"] = {
            "rows": int(len(t)), "rating": {"all": tpvi._corr(t["zr"], t["target_ok"]), "within_team": tpvi._corr(zr, y)},
            "index": {"all": tpvi._corr(t["z_lag"], t["target_ok"]), "within_team": tpvi._corr(zl, y)},
            "within_team_r2": {"index": r2(x[:, :1], np.linalg.lstsq(x[:, :1], y, rcond=None)[0]), "index_and_rating": r2(x, beta)},
        }
    # fiabilité (moitié contre moitié) et stabilité d'une saison à la suivante
    halves = f[f["ok"] & (f["ma"] >= tpvi.MIN_HALF_MINUTES) & (f["mb"] >= tpvi.MIN_HALF_MINUTES)]
    both = pairs[np.isfinite(pairs["zr"]) & np.isfinite(pairs["zr_n"])]
    out["stability"] = {
        "split_half": {"rating": tpvi._corr(halves["zra"], halves["zrb"]), "index": tpvi._corr(halves["zta"], halves["ztb"])},
        "mean_reliability": {"rating": round(float(f.loc[f["ok"], "B_r"].mean()), 3), "index": round(float(f.loc[f["ok"], "r"].mean()), 3)},
        "next_season": {name: {seg: tpvi._corr(d[col], d[f"{col}_n"]) for seg, d in (("all", both), ("same_club", both[~both["changer"]]), ("changed_club", both[both["changer"]]))}
                        for name, col in (("rating", "zr"), ("index", "zt"))},
    }
    # comparabilité entre compétitions : niveaux tirés de la note contre niveaux de l'indice
    lb = cand["levels"]["B"].get(order[-1], {}).get("levels", {})
    lv = pd.DataFrame({"index": {c: v["level"] for c, v in last.items()}, "rating": {c: v["level"] for c, v in lb.items()},
                       "tier": {c: v["tier"] for c, v in last.items()}}).dropna()
    out["competition_levels"] = {"competitions": int(len(lv)), "rating_levels_vs_index_levels": tpvi._corr(lv["rating"].astype(float), lv["index"].astype(float)) if len(lv) else None,
                                 "tier_means": {t: {"index": round(float(d["index"].astype(float).mean()), 3), "rating": round(float(d["rating"].astype(float).mean()), 3)}
                                                for t, d in lv.groupby("tier")}}
    return out


# ============================================
# 5. D'OÙ VIENT L'APPORT DE LA NOTE ?
# ============================================

@_quiet
def decompose(cand: dict, rows: pd.DataFrame, reps: int = BOOTSTRAP) -> dict:
    """Part de la note expliquée par les statistiques de l'indice, résidu, et piste des poids appris sur la note.

    `proxy` : note réduite prédite hors pli par un ridge sur les statistiques réduites de l'indice ; `residual` :
    le reste. `distilled` : poids appris sur la note des saisons ≤ S, appliqués à toutes les lignes de l'indice,
    y compris celles dont la compétition ne porte pas la note.
    """
    f, order = cand["frame"].copy(), cand["order"]
    if "set" not in rows:
        rows = tpvi.assign_sets(rows)
    rows = rows.reset_index(drop=True)
    idx = f[KEYS].merge(rows[KEYS].assign(i=np.arange(len(rows))), on=KEYS, how="left")["i"].to_numpy()
    rank = f["season"].map({s: i for i, s in enumerate(order)}).to_numpy()
    fold = f.groupby(["comp", "season"], sort=True).ngroup().to_numpy() % tpvi.CV_FOLDS
    codes = f.groupby(["comp", "season", "group"], sort=True).ngroup().to_numpy()
    zr, ok, group, row_set = f["zr"].to_numpy(float), f["ok"].to_numpy(), f["group"].to_numpy(), f["set"].to_numpy()
    scored = np.isfinite(f["z"].to_numpy(float))
    proxy, distilled = np.full(len(f), np.nan), np.full(len(f), np.nan)
    explained, drift = {}, {}

    def ridge(x, y):
        return np.linalg.solve(x.T @ x + PROXY_ALPHA * np.eye(x.shape[1]), x.T @ y)

    for name in ("basic", "full"):
        std = tpvi.standardize(rows, name)
        z, has = np.nan_to_num(std["z"][idx], nan=0.0), std["ok"][idx]
        for g in tpvi.OUTFIELD_GROUPS:
            in_group = has & (group == g)
            m = in_group & ok & (row_set == name)
            if m.sum() >= MIN_PAIRS:        # prédiction hors pli (plis par compétition et saison)
                pred = np.zeros(int(m.sum()))
                for k in range(tpvi.CV_FOLDS):
                    held = fold[m] == k
                    if held.any() and (~held).any():
                        pred[held] = z[m][held] @ ridge(z[m][~held], zr[m][~held])
                proxy[m] = pred
                explained[f"{name}/{g}"] = round(float(1 - ((zr[m] - pred) ** 2).sum() / ((zr[m] - zr[m].mean()) ** 2).sum()), 3)
            for k in range(len(order)):     # poids appris sur la note des saisons ≤ S, appliqués à toutes les lignes du jeu
                train, cur = in_group & ok & (rank <= k), in_group & scored & (row_set == name) & (rank == k)
                if train.sum() >= MIN_PAIRS and cur.any():
                    distilled[cur] = z[cur] @ ridge(z[train], zr[train])
            if name == "basic":             # dérive : poids des deux premières saisons, variance expliquée ensuite
                early = in_group & ok & (rank <= 1)
                if early.sum() >= MIN_PAIRS:
                    beta = ridge(z[early], zr[early])
                    for k, season in enumerate(order):
                        cur = in_group & ok & (rank == k)
                        if cur.sum() >= 30:
                            drift.setdefault(season, {})[g] = round(float(1 - ((zr[cur] - z[cur] @ beta) ** 2).sum() / ((zr[cur] - zr[cur].mean()) ** 2).sum()), 3)
    reduce = lambda v, mask: _reduce(v, codes, mask)[0]      # noqa: E731
    f["P_xhat"] = reduce(proxy, ok)
    f["R_xhat"] = reduce(zr - proxy, ok)
    f["A_xhat"], f["B_xhat"], f["C_xhat"] = f["zt"], f["zr"], 0.5 * f["zt"] + 0.5 * f["zr"]
    f["CP_xhat"], f["CR_xhat"] = 0.5 * f["zt"] + 0.5 * f["P_xhat"], 0.5 * f["zt"] + 0.5 * f["R_xhat"]
    # piste : indice v1.0 et score aux poids appris sur la note, sur toutes les lignes de l'indice
    f["V_xhat"] = reduce(f["z"].to_numpy(float), scored)
    f["F_xhat"] = reduce(distilled, scored)
    f["VF_xhat"] = 0.5 * f["V_xhat"] + 0.5 * f["F_xhat"]
    pairs = tpvi._pairs(f, order)
    pairs["y"], pairs["y_team"] = pairs["target_ok_n"], pairs["target_team_n"]
    pairs = pairs[np.isfinite(pairs["y"])]
    seg = {"all": pairs, "same_club": pairs[~pairs["changer"]], "changed_club": pairs[pairs["changer"]]}
    out = {
        "explained_variance": explained,
        "proxy_vs_index": tpvi._corr(f["P_xhat"], f["zt"]), "residual_vs_index": tpvi._corr(f["R_xhat"], f["zt"]),
        "unshrunk": {s: compare(d, ["A", "B", "C", "P", "R", "CP", "CR"], f"decompose/{s}", reps=reps, ranking=False) for s, d in seg.items()},
        "unshrunk_destination_team": {s: compare(d, ["A", "B", "C", "P", "R", "CP", "CR"], f"decompose-team/{s}", y="y_team", reps=reps, ranking=False) for s, d in seg.items()},
        "drift": {"trained_on": order[:2], "explained_variance_by_season": drift},
        "distilled": {"scored_rows": int(scored.sum()), "rows_with_score": int((scored & np.isfinite(f["F_xhat"].to_numpy())).sum())},
    }
    for label, d in (("all_rows", pairs), ("rated_rows", pairs[pairs["rated"]]), ("unrated_rows", pairs[~pairs["rated"]])):
        out["distilled"][label] = {
            s: {"next_season": compare(dd, ["V", "F", "VF"], f"distilled/{label}/{s}", reps=reps, ranking=False),
                "destination_team": compare(dd, ["V", "F", "VF"], f"distilled-team/{label}/{s}", y="y_team", reps=reps, ranking=False)}
            for s, dd in (("all", d), ("same_club", d[~d["changer"]]), ("changed_club", d[d["changer"]]))}
    return out


# ============================================
# 6. GARDIENS
# ============================================

GK_INDICATORS = {       # indicateur : (somme, base) ; base « minutes » = par 90 minutes couvertes
    "goals_prevented": ("g_goals_prevented", "minutes"), "prevented_per_shot_value": ("g_prevented_full", "g_shots_on_target_value"),
    "saves": ("g_saves", "minutes"), "saves_inside_box": ("g_saves_inside_box", "minutes"), "goals_conceded": ("g_conceded", "minutes"),
    "high_claims": ("g_keeper_high_claim", "minutes"), "punches": ("g_punches", "minutes"), "sweeper_actions": ("g_keeper_sweeper", "minutes"),
    "accurate_passes": ("g_accurate_passes", "minutes"), "pass_accuracy": ("g_accurate_passes", "g_accurate_passes_total"),
    "accurate_long_balls": ("g_long_balls_accurate", "minutes"), "long_ball_accuracy": ("g_long_balls_accurate", "g_long_balls_accurate_total"),
    "provider_rating": ("g_rating", "rating"),
}


def _gk_value(g: pd.DataFrame, name: str, tag: str = "") -> np.ndarray:
    total, base = GK_INDICATORS[name]
    covered = g[f"m_{total[2:]}{tag}"].to_numpy(float)
    minutes = g[f"minutes{tag}"].to_numpy(float)
    value = g[f"{total}{tag}"].to_numpy(float)
    enough = (covered >= MIN_RATED_SHARE * minutes) & (covered > 0)
    if base == "minutes":
        v = 90.0 * _ratio(value, covered)
    elif base == "rating":
        v = _ratio(value, covered)
    else:
        v = _ratio(value, g[f"{base}{tag}"].to_numpy(float))
    return np.where(enough, v, np.nan)


@_quiet
def goalkeepers(gk: pd.DataFrame, plus_minus: pd.DataFrame, outfield: pd.DataFrame) -> dict:
    """Fiabilité et stabilité des indicateurs de gardien. Aucun indice n'est calculé.

    Par indicateur : couverture, corrélation entre moitiés de saison, d'une saison à la suivante (tous, même
    club, changement de club), et vers les buts évités de la saison suivante. `outfield` : critère par ligne
    de joueur de champ (séparation gardien / équipe).
    """
    if gk is None or gk.empty:
        return {"rows": 0}
    g = gk.reset_index(drop=True)
    regular = g[g["minutes"] >= GK_MIN_MINUTES].reset_index(drop=True)
    halves = g[(g["minutes_a"] >= GK_MIN_HALF) & (g["minutes_b"] >= GK_MIN_HALF)].reset_index(drop=True)
    order = sorted(g["season"].unique())
    nxt = {s: order[i + 1] for i, s in enumerate(order[:-1])}
    z = pd.DataFrame({"player_id": regular["player_id"], "comp": regular["comp"], "season": regular["season"], "team_id": regular["team_id"],
                      "minutes": regular["minutes"]})
    for name in GK_INDICATORS:
        v = pd.Series(_gk_value(regular, name))
        grp = v.groupby([regular["comp"], regular["season"]])
        z[name] = ((v - grp.transform("mean")) / grp.transform("std").replace(0, np.nan)).to_numpy()
    main = z.sort_values(["player_id", "season", "minutes", "comp"], ascending=[True, True, False, True]).drop_duplicates(["player_id", "season"])
    a = main.assign(next_season=main["season"].map(nxt))
    j = a.merge(main.rename(columns={c: f"{c}_n" for c in main.columns if c != "player_id"}), left_on=["player_id", "next_season"], right_on=["player_id", "season_n"])
    j["changer"] = j["team_id"] != j["team_id_n"]
    out: dict = {"rows": int(len(g)), "regular_rows": int(len(regular)), "minutes_floor": GK_MIN_MINUTES,
                 "pairs": int(len(j)), "pairs_changed_club": int(j["changer"].sum()), "indicators": {}}
    for name in GK_INDICATORS:
        out["indicators"][name] = {
            "coverage": _share(np.isfinite(z[name])),
            "split_half": tpvi._corr(_gk_value(halves, name, "_a"), _gk_value(halves, name, "_b")),
            "next_season": {"all": tpvi._corr(j[name], j[f"{name}_n"]), "same_club": tpvi._corr(j.loc[~j["changer"], name], j.loc[~j["changer"], f"{name}_n"]),
                            "changed_club": tpvi._corr(j.loc[j["changer"], name], j.loc[j["changer"], f"{name}_n"])},
            "to_next_goals_prevented": tpvi._corr(j[name], j["goals_prevented_n"]),
        }
    # le plus-minus d'un gardien se confond avec le niveau de son équipe : il ne peut pas servir de critère
    pmz = plus_minus.assign(pm=pd.to_numeric(plus_minus["pm_net"], errors="coerce"))
    grp = pmz.groupby(["comp", "season"])["pm"]
    pmz["pm_z"] = (pmz["pm"] - grp.transform("mean")) / grp.transform("std").replace(0, np.nan)
    team = outfield.groupby(["comp", "season", "team_id"])["target"].mean().rename("team_mean").reset_index()
    k = regular[["player_id", "comp", "season", "team_id"]].merge(pmz[pd.to_numeric(pmz["pm_minutes"], errors="coerce") >= tpvi.MIN_TARGET_MINUTES][["player_id", "comp", "season", "pm_z"]],
                                                                   on=["player_id", "comp", "season"]).merge(team, on=["comp", "season", "team_id"])
    out["plus_minus_vs_team_mean"] = tpvi._corr(k["pm_z"], k["team_mean"])
    out["rating_vs_goals_conceded"] = tpvi._corr(z["provider_rating"], z["goals_conceded"])
    return out


# ============================================
# 7. DÉCISION ET RAPPORT
# ============================================

def selection(evaluation: dict, audit: dict, challenger: str = "C") -> dict:
    """Applique la règle de décision fixée à l'avance. L'indice v1.0 n'est remplacé que si tous les critères passent."""
    def gain(table: dict, seg: str):
        e = table.get(seg, {}).get(challenger)
        return (e["dr"], e["dr_ci"][0], e["dr_ci"][1]) if e and "dr" in e else (None, None, None)

    common, team = evaluation["common"], evaluation["destination_team"]
    all_gain, changers_gain = gain(common, "all"), gain(common, "changed_club")
    passed = lambda g: g[0] is not None and g[0] >= MIN_GAIN and g[1] > 0      # noqa: E731
    worst = [(seg, gain(common, seg)) for seg in RECRUITMENT_SEGMENTS]
    team_gain = gain(team, "changed_club")
    # couverture de la note aux saisons où chaque niveau de compétition est présent
    recent = list(audit["coverage"]["by_season_and_tier"].values())[-3:]
    coverage = min((v for season in recent for v in season.values() if v is not None), default=0.0)
    cal = evaluation["calibration"]
    half = cal["split_half"]
    nxt = cal["next_season_inside_80"]
    calibrated = (half["C"].get("coverage_80") is not None and half["A"].get("coverage_80") is not None
                  and abs(half["C"]["coverage_80"] - 0.8) <= abs(half["A"]["coverage_80"] - 0.8) + 0.01
                  and nxt.get("C") is not None and nxt.get("A") is not None and nxt["C"] >= nxt["A"] - 0.02)
    context = evaluation["context"].get("all", {})
    richer = [n for n in ("D", "E1", "E2", "E3", "E4") if context.get(n, {}).get("dr_ci", [0, 0])[0] > 0 and context[n]["dr"] >= MIN_GAIN]
    criteria = {
        "meaningful_gain": bool(passed(all_gain) and passed(changers_gain)),
        "gain_within_destination_team": bool(team_gain[1] is not None and team_gain[1] > 0),
        "no_material_deterioration": bool(all(g[0] is not None and g[0] > -MAX_LOSS and g[2] >= 0 for _, g in worst)),
        "provenance_cleared": RIGHTS_CONFIRMED,
        "complete_coverage": bool(coverage >= MIN_COVERAGE),
        "calibration_preserved": bool(calibrated),
    }
    return {
        "baseline": tpvi.MODEL_VERSION, "challenger": challenger, "thresholds": {"min_gain": MIN_GAIN, "max_loss": MAX_LOSS, "min_coverage": MIN_COVERAGE},
        "gain": {"all": all_gain[0], "all_ci": [all_gain[1], all_gain[2]], "changed_club": changers_gain[0], "changed_club_ci": [changers_gain[1], changers_gain[2]],
                 "changed_club_within_destination_team": team_gain[0], "changed_club_within_destination_team_ci": [team_gain[1], team_gain[2]]},
        "lowest_recent_coverage": round(float(coverage), 3), "richer_variants_that_beat_the_simple_hybrid": richer,
        "criteria": criteria, "decision": "replace_baseline" if all(criteria.values()) else "keep_baseline",
    }


def _clean(value):
    """JSON strict : types numpy convertis, NaN et infinis remplacés par null."""
    if isinstance(value, dict):
        return {str(k): _clean(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_clean(v) for v in value]
    if isinstance(value, (bool, np.bool_)):
        return bool(value)
    if isinstance(value, (int, np.integer)):
        return int(value)
    if isinstance(value, (float, np.floating)):
        return float(value) if np.isfinite(value) else None
    return value


def report(rows: pd.DataFrame, plus_minus: pd.DataFrame, ratings: pd.DataFrame, gk: pd.DataFrame, match_audit: dict,
           reps: int = BOOTSTRAP) -> dict:
    """Rapport complet de l'étude. L'indice v1.0 est calculé tel quel ; rien n'y est modifié."""
    if "set" not in rows:
        rows = tpvi.assign_sets(rows)
    rows = rows.reset_index(drop=True)
    published = tpvi.compute(rows, plus_minus)
    lagged = tpvi.compute(rows, plus_minus, lag=1)
    target = tpvi.attach_target(rows[KEYS + ["group", "tier", "minutes"]], plus_minus)
    v1_levels = {s: p["levels"]["levels"] for s, p in published["params"].items()}
    cand = candidates(published["rows"], ratings, target, v1_levels)
    evaluation = evaluate(cand, reps)
    audit = rating_audit(cand, lagged["rows"], tpvi.baseline_scores(rows), match_audit, v1_levels)
    outfield = target[target["group"].isin(tpvi.OUTFIELD_GROUPS)]
    return _clean({
        "model": MODEL_VERSION, "status": "research", "baseline": tpvi.MODEL_VERSION, "seasons": cand["order"],
        "criterion": {"outcome": "plus-minus de la saison suivante, réduit par compétition", "minutes": tpvi.MIN_TARGET_MINUTES},
        "bootstrap": {"replicates": reps, "unit": "player", "seed": SEED, "interval": 0.95},
        "candidates": {"A": "indice v1.0", "B": "note du fournisseur seule", "C": "hybride simple, parts égales", "D": "hybride appris sur les paires passées",
                       "Dc": "hybride appris sur le plus-minus de la même saison", "E1": "poids par groupe de poste", "E2": "poids par niveau de compétition",
                       "E3": "signaux rétrécis séparément", "E4": "poids appris sur les changements de club",
                       "Cdep": "C, indice v1.0 quand la note manque", "Ddep": "D, indice v1.0 quand la note manque",
                       "Aadj": "A ramené au niveau d'arrivée", "Badj": "B ramené au niveau d'arrivée (niveaux de la note)",
                       "Cadj": "C ramené au niveau d'arrivée (niveaux de l'hybride)", "CadjA": "C ramené au niveau d'arrivée (niveaux de l'indice v1.0)"},
        "sources": tpvi.SOURCES + [{"source": "PitchAPI", "tables": ["player_match." + RATING_COLUMN], "use": "note de match du fournisseur, signal étudié",
                                    "status": "recherche réservée au propriétaire ; formule non publiée, droit de diffusion d'un dérivé non établi"}],
        "excluded": [e for e in tpvi.EXCLUDED_SOURCES if e["source"] in ("Transfermarkt", "WhoScored", "Wikidata")],
        "rating": audit, "evaluation": evaluation, "decomposition": decompose(cand, rows, reps),
        "goalkeepers": goalkeepers(gk, plus_minus, outfield), "selection": selection(evaluation, audit),
    })
