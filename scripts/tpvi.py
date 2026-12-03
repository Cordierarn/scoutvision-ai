"""
ScoutVision AI - Indice de valeur sportive (TPVI, Tessera Player Value Index)

Un indice de 0 à 100 par joueur et par saison : la contribution sportive d'un joueur, à poste égal, ramenée
au niveau de sa compétition et rétrécie selon son temps de jeu. Ce n'est ni une valeur marchande ni un prix.

Lignée des données (contrôlée par scripts/tests/test_tpvi.py) :
- entrées : tables PitchAPI player_match (statistiques de match, minutes, poste), match (dates), lineup, event
  et shot (plus-minus de scripts/plus_minus.py) ; niveau de compétition 1 à 4 défini par le propriétaire
  (prior de rétrécissement uniquement) ;
- exclus : tout ce qui vient de Transfermarkt (valeur, contrat, date de naissance et âge, taille, pied,
  valeur estimée, courbes d'âge et modèle de transfert qui en dépendent) ; les statistiques avancées et les
  cartes de chaleur reconstruites depuis WhoScored (un match de cette source ne fournit que ses statistiques
  de base et son poste de composition, natifs) ; la note du fournisseur ; les percentiles et valeurs rétrécies
  précalculés (leurs populations mêlent des lignes restreintes).

Méthode (docs/player-value-index.md) :
1. statistiques par 90 minutes recalculées depuis les matchs, centrées-réduites par compétition, saison et
   groupe de poste ;
2. poids d'un « plus-minus statistique » : ridge qui prédit le plus-minus en xG de la saison à partir de ces
   statistiques, ajusté sur les écarts entre coéquipiers pour ne pas apprendre la force de l'équipe ;
3. fiabilité : variance de bruit estimée sur les matchs pairs contre les impairs, d'où r = part de signal ;
4. niveau des compétitions : écarts de score des joueurs présents dans deux compétitions (même saison ou
   saisons consécutives), rétrécis vers la moyenne du niveau déclaré ;
5. niveau du joueur x = r × z / τ + niveau de sa compétition, en écarts-types vrais ; indice = 60 + 10 × x,
   borné à [0, 100] : 60 = titulaire moyen des cinq championnats de référence, 10 points = un écart-type entre
   titulaires d'une même compétition. L'échelle est une convention d'affichage, pas un paramètre estimé.

Chaque paramètre d'une saison S n'utilise que les données des saisons ≤ S (fenêtre croissante) : une saison
passée ne change pas quand une nouvelle saison arrive.
"""

from __future__ import annotations

import math

import numpy as np
import pandas as pd

MODEL_VERSION = "tpvi-1.0.0"

# ============================================
# LIGNÉE : COLONNES AUTORISÉES ET INTERDITES
# ============================================

# Statistiques de base servies dans toutes les compétitions (disposition réduite du fournisseur)
CORE_STATS = (
    "bs_accurate_crosses", "bs_accurate_crosses_total", "bs_accurate_passes", "bs_accurate_passes_total",
    "bs_aerials_won", "bs_aerials_won_total", "bs_assists", "bs_chances_created", "bs_clearances",
    "bs_dispossessed", "bs_dribbles_succeeded", "bs_dribbles_succeeded_total", "bs_duel_lost", "bs_duel_won",
    "bs_expected_goals", "bs_fouls", "bs_goals", "bs_ground_duels_won", "bs_ground_duels_won_total",
    "bs_headed_clearance", "bs_interceptions", "bs_long_balls_accurate", "bs_long_balls_accurate_total",
    "bs_passes_into_final_third", "bs_recoveries", "bs_shot_blocks", "bs_tackles", "bs_total_shots",
    "bs_touches", "bs_touches_opp_box", "bs_was_fouled",
)
# Statistiques de base servies seulement avec la disposition riche
RICH_STATS = (
    "bs_big_chance_created_team_title", "bs_big_chance_missed_title", "bs_blocked_shots",
    "bs_clearance_off_the_line", "bs_conceded_penalties", "bs_corners", "bs_defensive_actions",
    "bs_dribbled_past", "bs_errors_led_to_goal", "bs_expected_assists", "bs_expected_goals_non_penalty",
    "bs_expected_goals_on_target_variant", "bs_last_man_tackle", "bs_missed_penalty", "bs_offsides",
    "bs_owngoal", "bs_penalties_won", "bs_shots_off_target", "bs_shots_on_target", "bs_shots_woodwork",
)
# Statistiques avancées natives de PitchAPI (jamais lues sur un match reconstruit depuis une source externe)
ADVANCED_STATS = (
    "adv_actions", "adv_carrying__carries", "adv_carrying__carries_into_box",
    "adv_carrying__carries_into_final_third", "adv_carrying__carry_distance", "adv_carrying__dispossessed",
    "adv_carrying__miscontrols", "adv_carrying__progressive_carries", "adv_carrying__progressive_carry_distance",
    "adv_carrying__take_ons", "adv_carrying__take_ons_won", "adv_creation__chances_created", "adv_creation__gca",
    "adv_creation__sca", "adv_creation__sca_breakdown__defensive", "adv_creation__sca_breakdown__pass_dead",
    "adv_creation__sca_breakdown__pass_live", "adv_creation__sca_breakdown__shot",
    "adv_creation__sca_breakdown__take_on", "adv_creation__second_assists", "adv_creation__xag",
    "adv_creation__xg_buildup", "adv_creation__xg_chain", "adv_defending__aerials", "adv_defending__aerials_won",
    "adv_defending__blocks", "adv_defending__clearances", "adv_defending__duels_won",
    "adv_defending__interceptions", "adv_defending__tackles", "adv_passing__assists", "adv_passing__crosses",
    "adv_passing__key_passes", "adv_passing__passes", "adv_passing__passes_into_box",
    "adv_passing__progressive_pass_distance", "adv_passing__progressive_passes", "adv_passing__switches",
    "adv_passing__through_balls", "adv_possession_value__pv_defensive", "adv_possession_value__pv_offensive",
    "adv_possession_value__vaep_defensive", "adv_possession_value__vaep_offensive",
    "adv_possession_value__xt_total",
)
# Jeux de statistiques, du plus riche au plus pauvre : une ligne reçoit le premier disponible
FEATURE_SETS: dict[str, tuple[str, ...]] = {
    "full": CORE_STATS + ADVANCED_STATS,     # analyse événementielle native
    "basic": CORE_STATS + RICH_STATS,        # statistiques de base, disposition riche
    "core": CORE_STATS,                      # statistiques de base, disposition réduite
}
SET_BASIS = {"full": "min_adv", "basic": "min_rich", "core": "min_core"}
ALL_STATS = tuple(dict.fromkeys(CORE_STATS + RICH_STATS + ADVANCED_STATS))

# Tables et colonnes lues : tout le reste est ignoré
ALLOWED_TABLES = ("player_match", "match", "lineup", "event", "shot")
PLAYER_MATCH_KEYS = ("match_id", "date", "team_id", "player_id", "minutes", "position_slot", "position_role",
                     "analytics_available", "analytics_source")
# Fragments de nom interdits : sources restreintes, modèles dérivés et valeurs précalculées
FORBIDDEN_FRAGMENTS = (
    "market", "value_eur", "contract", "transfermarkt", "tm_", "birth", "age", "height", "foot", "estimated",
    "rating", "_pct", "_shrunk", "__prior", "whoscored", "salary", "wage", "fee",
)
EXTERNAL_ANALYTICS_SOURCES = ("whoscored",)

# Groupes de poste : poste de composition (8 valeurs) et rôle d'après la carte de chaleur native (9 valeurs)
POSITION_GROUP = {"GK": "GK", "CB": "CB", "FB": "FB", "WB": "FB", "DM": "MID", "CM": "MID", "AM": "AMW",
                  "W": "AMW", "ST": "ST"}
OUTFIELD_GROUPS = ("CB", "FB", "MID", "AMW", "ST")

REFERENCE_COMPETITIONS = ("ENG", "ESP", "ITA", "GER", "FRA")

MIN_SET_SHARE = 0.5          # part des minutes couverte par un jeu de statistiques pour l'utiliser
MIN_GROUP = 8                # joueurs d'un groupe de poste dans une compétition pour centrer-réduire
MIN_HALF_MINUTES = 180       # minutes de chaque moitié pour entrer dans l'estimation du bruit
MIN_FIT_ROWS = 150           # lignes pour ajuster les poids d'un groupe de poste
ALPHAS = (30.0, 100.0, 300.0, 1000.0, 3000.0, 10000.0, 30000.0)
LEVEL_LAMBDA_START = 3.0
LEVEL_LAMBDA_BOUNDS = (0.5, 100.0)
LEVEL_ITERATIONS = 6
MAX_LEVEL_SE = 1.0           # incertitude du niveau au-delà de laquelle une compétition n'est pas classée
INDEX_CENTER = 60.0          # titulaire moyen des compétitions de référence
INDEX_STEP = 10.0            # points par écart-type vrai entre titulaires d'une même compétition (échelle de −6 à +4)
TAU2_BOUNDS = (0.05, 1.0)
CV_FOLDS = 5
Z80 = 1.2816


def assert_lineage(columns) -> None:
    """Refuse toute colonne hors de la liste blanche ou dont le nom porte un fragment interdit."""
    allowed = set(ALL_STATS) | set(PLAYER_MATCH_KEYS)
    for col in columns:
        low = str(col).lower()
        if col not in allowed:
            raise ValueError(f"colonne hors lignée TPVI : {col}")
        if any(frag in low for frag in FORBIDDEN_FRAGMENTS):
            raise ValueError(f"colonne interdite dans TPVI : {col}")


# ============================================
# 1. STATISTIQUES PAR JOUEUR DEPUIS LES MATCHS
# ============================================

def _native_analytics(pm: pd.DataFrame) -> np.ndarray:
    """Match dont l'analyse événementielle est native : disponible et non reconstruite depuis une source externe."""
    avail = pm["analytics_available"].fillna(False).astype(bool).to_numpy() if "analytics_available" in pm else np.zeros(len(pm), bool)
    if "analytics_source" in pm:
        avail = avail & ~pm["analytics_source"].isin(EXTERNAL_ANALYTICS_SOURCES).to_numpy()
    served = [c for c in ADVANCED_STATS if c in pm.columns]
    has_stats = pm[served].notna().any(axis=1).to_numpy() if served else np.zeros(len(pm), bool)
    return avail & has_stats


def _modal(frame: pd.DataFrame, col: str, weight: np.ndarray) -> pd.Series:
    """Valeur de `col` la plus jouée (en minutes pondérées) par (team_id, player_id) ; égalité : ordre alphabétique."""
    f = frame[["team_id", "player_id", col]].assign(w=weight)
    f = f[f[col].notna() & (f["w"] > 0)]
    if f.empty:
        return pd.Series(dtype=object)
    agg = f.groupby(["team_id", "player_id", col], sort=True)["w"].sum().reset_index()
    agg = agg.sort_values(["team_id", "player_id", "w", col], ascending=[True, True, False, True])
    return agg.drop_duplicates(["team_id", "player_id"]).set_index(["team_id", "player_id"])[col]


def player_rows(pm: pd.DataFrame, comp: str, season: str, tier: float | None = None,
                eligible: pd.DataFrame | None = None) -> pd.DataFrame:
    """player_match d'une compétition et d'une saison → une ligne par (team_id, player_id).

    Colonnes : minutes et minutes couvertes par chaque jeu (`min_core`, `min_rich`, `min_adv`), minutes de
    matchs à analyse externe (`min_ext`), postes modaux, dates du premier et du dernier match, puis pour chaque
    statistique sa somme (`s__`), et la somme et les minutes de chaque moitié (matchs pairs `a__`, impairs `b__`).
    Les statistiques avancées ne sont sommées que sur les matchs à analyse native.
    `eligible` : couples (team_id, player_id) à conserver (population de l'app) ; None = tous.
    """
    if pm is None or pm.empty:
        return pd.DataFrame()
    keys = [c for c in PLAYER_MATCH_KEYS if c in pm.columns]
    stats = [c for c in ALL_STATS if c in pm.columns]
    assert_lineage(keys + stats)
    pm = pm.loc[pd.to_numeric(pm["minutes"], errors="coerce").fillna(0) > 0, keys + stats]
    if eligible is not None:
        pm = pm.merge(eligible[["team_id", "player_id"]].drop_duplicates(), on=["team_id", "player_id"])
    if pm.empty:
        return pd.DataFrame()
    pm = pm.sort_values(["team_id", "player_id", "date", "match_id"], kind="mergesort").reset_index(drop=True)
    minutes = pd.to_numeric(pm["minutes"], errors="coerce").fillna(0).to_numpy(float)
    has_core = pm["bs_touches"].notna().to_numpy() if "bs_touches" in pm else np.zeros(len(pm), bool)
    native = _native_analytics(pm) & has_core       # le jeu complet demande aussi les statistiques de base
    external = pm["analytics_source"].isin(EXTERNAL_ANALYTICS_SOURCES).to_numpy() if "analytics_source" in pm else np.zeros(len(pm), bool)
    has_rich = pm["bs_expected_assists"].notna().to_numpy() if "bs_expected_assists" in pm else np.zeros(len(pm), bool)

    values = pm[stats].apply(pd.to_numeric, errors="coerce").fillna(0.0).to_numpy(float).copy()
    adv = np.array([c.startswith("adv_") for c in stats])
    values[np.ix_(~native, adv)] = 0.0
    half = pm.groupby(["team_id", "player_id"]).cumcount().to_numpy() % 2

    base = pd.DataFrame({
        "team_id": pm["team_id"].to_numpy(), "player_id": pm["player_id"].to_numpy(), "matches": 1.0,
        "minutes": minutes, "min_core": minutes * has_core, "min_rich": minutes * has_rich,
        "min_adv": minutes * native, "min_ext": minutes * external,
    })
    time_cols = ["minutes", "min_core", "min_rich", "min_adv"]
    parts = [base]
    parts.append(pd.DataFrame(values, columns=[f"s__{c}" for c in stats]))
    for tag, mask in (("a", half == 0), ("b", half == 1)):
        parts.append(pd.DataFrame(base[time_cols].to_numpy() * mask[:, None], columns=[f"{tag}__{c}" for c in time_cols]))
        parts.append(pd.DataFrame(values * mask[:, None], columns=[f"{tag}__{c}" for c in stats]))
    wide = pd.concat(parts, axis=1)
    out = wide.groupby(["team_id", "player_id"], sort=True).sum()

    out["slot"] = _modal(pm, "position_slot", minutes) if "position_slot" in pm else None
    out["role"] = _modal(pm, "position_role", minutes * native) if "position_role" in pm else None
    dates = pd.to_datetime(pm["date"], errors="coerce", utc=True)
    grouped = dates.groupby([pm["team_id"], pm["player_id"]])
    out["first_date"], out["last_date"] = grouped.min(), grouped.max()
    out = out.reset_index()
    out.insert(0, "season", season)
    out.insert(0, "comp", comp)
    out["tier"] = float(tier) if tier is not None and not pd.isna(tier) else np.nan
    # statistique non servie dans cette compétition : colonnes absentes → nulles
    missing = [f"{tag}__{col}" for col in ALL_STATS for tag in ("s", "a", "b") if f"{tag}__{col}" not in out]
    if missing:
        out = pd.concat([out, pd.DataFrame(0.0, index=out.index, columns=missing)], axis=1)
    return out


def assign_sets(rows: pd.DataFrame) -> pd.DataFrame:
    """Jeu de statistiques (le plus riche disponible) et groupe de poste de chaque ligne."""
    rows = rows.copy()
    minutes = rows["minutes"].replace(0, np.nan)
    choice = np.full(len(rows), None, dtype=object)
    for name in reversed(list(FEATURE_SETS)):
        ok = (rows[SET_BASIS[name]] / minutes >= MIN_SET_SHARE).to_numpy()
        choice[ok] = name
    rows["set"] = choice
    # rôle d'après la carte de chaleur native quand l'analyse native couvre la ligne, poste de composition sinon
    role = rows["role"].map(POSITION_GROUP)
    slot = rows["slot"].map(POSITION_GROUP)
    rows["group"] = np.where((rows["set"] == "full") & role.notna(), role, slot)
    rows["group"] = rows["group"].where(rows["group"].notna(), role)
    rows["external_share"] = (rows["min_ext"] / minutes).fillna(0.0)
    return rows


# ============================================
# 2. STATISTIQUES CENTRÉES-RÉDUITES
# ============================================

def _basis(stat: str) -> str:
    if stat.startswith("adv_"):
        return "min_adv"
    return "min_rich" if stat in RICH_STATS else "min_core"


def _per90(rows: pd.DataFrame, stats, tag: str) -> np.ndarray:
    """Valeurs par 90 minutes (saison `s`, moitié `a` ou `b`) ; base nulle → NaN."""
    out = np.full((len(rows), len(stats)), np.nan)
    for j, stat in enumerate(stats):
        base = rows[_basis(stat)] if tag == "s" else rows[f"{tag}__{_basis(stat)}"]
        base = base.to_numpy(float)
        with np.errstate(divide="ignore", invalid="ignore"):
            out[:, j] = np.where(base > 0, 90.0 * rows[f"{tag}__{stat}"].to_numpy(float) / base, np.nan)
    return out


def _group_codes(rows: pd.DataFrame, keys) -> np.ndarray:
    return rows.groupby(list(keys), sort=True, dropna=False).ngroup().to_numpy()


def _group_stats(values: np.ndarray, codes: np.ndarray, mask: np.ndarray):
    """Moyenne, écart-type et effectif par groupe, sur les lignes du masque ; renvoyés ligne par ligne."""
    n_groups = int(codes.max()) + 1 if len(codes) else 0
    v = np.where(mask[:, None] & np.isfinite(values), values, 0.0)
    ok = (mask[:, None] & np.isfinite(values)).astype(float)
    count = np.zeros((n_groups, values.shape[1]))
    total = np.zeros_like(count)
    square = np.zeros_like(count)
    np.add.at(count, codes, ok)
    np.add.at(total, codes, v)
    np.add.at(square, codes, v * v)
    with np.errstate(divide="ignore", invalid="ignore"):
        mean = total / count
        sd = np.sqrt(np.maximum(square / count - mean ** 2, 0.0))
    return mean[codes], sd[codes], count[codes]


def standardize(rows: pd.DataFrame, set_name: str, stats=None, basis: str | None = None) -> dict:
    """Écarts réduits des statistiques d'un jeu, par compétition, saison et groupe de poste.

    Renvoie `ok` (ligne notée par ce jeu), `z` (saison), `za` et `zb` (moitiés, avec la moyenne et l'écart-type
    de la saison). Une statistique sans dispersion dans un groupe vaut 0 ; un groupe de moins de MIN_GROUP joueurs
    n'est pas noté.
    """
    stats = list(stats if stats is not None else FEATURE_SETS[set_name])
    basis = basis or SET_BASIS[set_name]
    minutes = rows["minutes"].to_numpy(float)
    avail = (rows[basis].to_numpy(float) >= MIN_SET_SHARE * minutes) & (minutes > 0) & rows["group"].notna().to_numpy()
    codes = _group_codes(rows, ("comp", "season", "group"))
    raw = _per90(rows, stats, "s")
    mean, sd, count = _group_stats(raw, codes, avail)
    ok = avail & (count[:, 0] >= MIN_GROUP)

    def reduce(values: np.ndarray) -> np.ndarray:
        with np.errstate(divide="ignore", invalid="ignore"):
            z = (values - mean) / sd
        z[~np.isfinite(z)] = np.nan
        z[np.isnan(z) & np.isfinite(values) & (sd == 0)] = 0.0
        return z

    return {"stats": stats, "ok": ok, "z": reduce(raw), "za": reduce(_per90(rows, stats, "a")),
            "zb": reduce(_per90(rows, stats, "b")), "codes": codes}


# ============================================
# 3. POIDS : PLUS-MINUS STATISTIQUE
# ============================================

def _center(values: np.ndarray, codes: np.ndarray, weight: np.ndarray) -> np.ndarray:
    """Retire la moyenne pondérée de chaque groupe."""
    values = values.reshape(len(values), -1)
    n_groups = int(codes.max()) + 1
    total = np.zeros((n_groups, values.shape[1]))
    wsum = np.zeros(n_groups)
    np.add.at(total, codes, values * weight[:, None])
    np.add.at(wsum, codes, weight)
    return values - (total / wsum[:, None])[codes]


def _ridge(x: np.ndarray, y: np.ndarray, w: np.ndarray, alpha: float) -> np.ndarray:
    xtw = x.T * w
    return np.linalg.solve(xtw @ x + alpha * np.eye(x.shape[1]), xtw @ y)


def fit_weights(z: np.ndarray, target: np.ndarray, weight: np.ndarray, team: np.ndarray, fold: np.ndarray,
                within_team: bool = True, alphas=ALPHAS) -> dict:
    """Ridge du plus-minus réduit sur les statistiques réduites ; alpha par validation croisée groupée.

    `team` : code d'équipe-saison (centrage intra-équipe) ; `fold` : pli de chaque ligne (une compétition-saison
    entière dans un seul pli). Renvoie poids, alpha et erreur de validation de chaque alpha.
    """
    x = np.nan_to_num(z, nan=0.0)
    y = target.astype(float)
    weight = weight / weight.mean()      # poids de moyenne 1 : alpha se lit en nombre de joueurs
    if within_team:
        codes = np.unique(team, return_inverse=True)[1]
        x, y = _center(x, codes, weight), _center(y, codes, weight)[:, 0]
    errors = {}
    for alpha in alphas:
        err = 0.0
        for k in np.unique(fold):
            test = fold == k
            if test.all() or not test.any():
                continue
            beta = _ridge(x[~test], y[~test], weight[~test], alpha)
            err += float((weight[test] * (y[test] - x[test] @ beta) ** 2).sum())
        errors[alpha] = err / float(weight.sum())
    alpha = min(errors, key=lambda a: (errors[a], a)) if errors else alphas[len(alphas) // 2]
    return {"weights": _ridge(x, y, weight, alpha), "alpha": float(alpha), "cv": errors, "n": int(len(y))}


def attach_target(rows: pd.DataFrame, plus_minus: pd.DataFrame) -> pd.DataFrame:
    """Plus-minus net de la compétition-saison, réduit parmi les joueurs de la population."""
    pm = plus_minus[["comp", "season", "player_id", "pm_net", "pm_minutes"]].drop_duplicates(["comp", "season", "player_id"])
    out = rows.merge(pm, on=["comp", "season", "player_id"], how="left")
    out["pm_net"] = pd.to_numeric(out["pm_net"], errors="coerce").astype(float)
    out["pm_minutes"] = pd.to_numeric(out["pm_minutes"], errors="coerce").astype(float)
    grouped = out.groupby(["comp", "season"])["pm_net"]
    sd = grouped.transform("std").replace(0, np.nan)
    out["target"] = (out["pm_net"] - grouped.transform("mean")) / sd
    return out


# ============================================
# 4. BRUIT ET FIABILITÉ
# ============================================

def noise_constant(score_a: np.ndarray, score_b: np.ndarray, min_a: np.ndarray, min_b: np.ndarray) -> float:
    """Variance de bruit d'un score réduit sur une minute (ν) : Var(moitié A − moitié B) = ν × (1/mA + 1/mB)."""
    ok = np.isfinite(score_a) & np.isfinite(score_b) & (min_a >= MIN_HALF_MINUTES) & (min_b >= MIN_HALF_MINUTES)
    if ok.sum() < 30:
        return float("nan")
    d2 = (score_a[ok] - score_b[ok]) ** 2
    return float(d2.sum() / (1.0 / min_a[ok] + 1.0 / min_b[ok]).sum())


def _reduce_scores(score: np.ndarray, codes: np.ndarray, ok: np.ndarray):
    mean, sd, _ = _group_stats(score[:, None], codes, ok)
    mean, sd = mean[:, 0], sd[:, 0]
    with np.errstate(divide="ignore", invalid="ignore"):
        z = np.where(ok & (sd > 0), (score - mean) / sd, np.nan)
    return z, mean, sd


def score_set(rows: pd.DataFrame, std: dict, weights: dict[str, np.ndarray], basis: str,
              window: np.ndarray, nus: dict[str, float] | None = None) -> pd.DataFrame:
    """Score d'un jeu de statistiques pour les lignes de la fenêtre.

    `weights` : poids par groupe de poste. Colonnes : `z` (score réduit dans la compétition), `nu`, `tau2`
    (part de variance vraie du groupe), `r` (fiabilité), `u` (score en écarts-types vrais, non rétréci),
    `var_u` (variance de bruit de `u`), `za`, `zb`, `ma`, `mb` (moitiés). `nus` : constantes de bruit imposées
    (sinon estimées sur la fenêtre).
    """
    n = len(rows)
    group = rows["group"].to_numpy()
    score = np.full(n, np.nan)
    half = {"a": np.full(n, np.nan), "b": np.full(n, np.nan)}
    for g, beta in weights.items():
        m = std["ok"] & window & (group == g)
        score[m] = np.nan_to_num(std["z"][m], nan=0.0) @ beta
        for tag in ("a", "b"):
            zh = std[f"z{tag}"][m]
            half[tag][m] = np.where(np.isfinite(zh).any(axis=1), np.nan_to_num(zh, nan=0.0) @ beta, np.nan)
    ok = np.isfinite(score)
    z, mean, sd = _reduce_scores(score, std["codes"], ok)
    with np.errstate(divide="ignore", invalid="ignore"):
        za, zb = (half["a"] - mean) / sd, (half["b"] - mean) / sd
    minutes = rows[basis].to_numpy(float)
    ma, mb = rows[f"a__{basis}"].to_numpy(float), rows[f"b__{basis}"].to_numpy(float)
    out = pd.DataFrame({"z": z, "za": za, "zb": zb, "ma": ma, "mb": mb, "m": minutes}, index=rows.index)
    out["nu"] = np.nan
    used = {}
    for g in weights:
        m = np.isfinite(z) & (group == g)
        nu = (nus or {}).get(g)
        if nu is None:
            nu = noise_constant(za[m], zb[m], ma[m], mb[m])
        used[g] = nu
        out.loc[m, "nu"] = nu
    with np.errstate(divide="ignore", invalid="ignore"):
        inv = np.where(np.isfinite(z) & (minutes > 0), 1.0 / minutes, np.nan)
    mean_inv, _, _ = _group_stats(inv[:, None], std["codes"], np.isfinite(inv))
    out["tau2"] = np.clip(1.0 - out["nu"].to_numpy() * mean_inv[:, 0], *TAU2_BOUNDS)
    noise = out["nu"].to_numpy() * inv
    out["r"] = out["tau2"] / (out["tau2"] + noise)
    out["u"] = out["z"] / np.sqrt(out["tau2"])
    out["var_u"] = noise / out["tau2"]
    out.attrs["nu"] = used
    return out


# ============================================
# 5. NIVEAU DES COMPÉTITIONS
# ============================================

def level_links(obs: pd.DataFrame, season_order: dict[str, int]) -> pd.DataFrame:
    """Paires d'observations d'un même joueur dans deux compétitions (même saison) ou sur deux saisons consécutives.

    `obs` : player_id, comp, season, u, var_u, minutes (une ligne par joueur, compétition et saison).
    """
    o = obs.assign(k=obs["season"].map(season_order))
    pairs = o.merge(o, on="player_id", suffixes=("_a", "_b"))
    same = (pairs["k_a"] == pairs["k_b"]) & (pairs["comp_a"] < pairs["comp_b"])
    following = pairs["k_b"] == pairs["k_a"] + 1
    pairs = pairs[same | following].copy()
    pairs["cross"] = (pairs["k_b"] != pairs["k_a"]).astype(float)
    pairs["y"] = pairs["u_b"] - pairs["u_a"]
    pairs["noise"] = pairs["var_u_a"] + pairs["var_u_b"]
    return pairs.sort_values(["player_id", "k_a", "comp_a", "k_b", "comp_b"], kind="mergesort").reset_index(drop=True)


def fit_levels(pairs: pd.DataFrame, tiers: dict[str, float], reference=REFERENCE_COMPETITIONS,
               fixed_lambda: float | None = None) -> dict:
    """Niveau de chaque compétition, en écarts-types vrais, relatif à la moyenne des compétitions de référence.

    Modèle : u_b − u_a = niveau_a − niveau_b + δ × [saisons différentes] ; niveau = moyenne du niveau déclaré
    + écart propre ; l'écart propre est rétréci avec la variance des écarts estimée sur les données (EM).
    """
    comps = sorted(set(pairs["comp_a"]) | set(pairs["comp_b"]) | set(tiers))
    tier_of = {c: ("?" if tiers.get(c) is None or pd.isna(tiers.get(c)) else str(int(tiers[c]))) for c in comps}
    tier_names = sorted(set(tier_of.values()))
    ti = {t: i for i, t in enumerate(tier_names)}
    ci = {c: len(tier_names) + i for i, c in enumerate(comps)}
    k = len(tier_names) + len(comps) + 1
    n = len(pairs)
    x = np.zeros((n, k))
    idx = np.arange(n)
    a, b = pairs["comp_a"].to_numpy(), pairs["comp_b"].to_numpy()
    np.add.at(x, (idx, [ti[tier_of[c]] for c in a]), 1.0)
    np.add.at(x, (idx, [ti[tier_of[c]] for c in b]), -1.0)
    np.add.at(x, (idx, [ci[c] for c in a]), 1.0)
    np.add.at(x, (idx, [ci[c] for c in b]), -1.0)
    x[:, -1] = pairs["cross"].to_numpy(float)
    y = pairs["y"].to_numpy(float)
    noise = pairs["noise"].to_numpy(float)
    penalty = np.full(k, 1e-6)
    comp_slice = slice(len(tier_names), len(tier_names) + len(comps))

    def solve(rows_mask, lam, intrinsic):
        w = 1.0 / (noise[rows_mask] + intrinsic)
        p = penalty.copy()
        p[comp_slice] = lam
        xtw = x[rows_mask].T * w
        gram = xtw @ x[rows_mask] + np.diag(p)
        return np.linalg.solve(gram, xtw @ y[rows_mask]), gram

    everything = np.ones(n, bool)
    intrinsic = 1.0
    lam = fixed_lambda if fixed_lambda is not None else LEVEL_LAMBDA_START
    for _ in range(LEVEL_ITERATIONS):
        # variance propre des paires (changement réel de forme) : résidu moins bruit de mesure
        beta, gram = solve(everything, lam, intrinsic)
        w2 = 1.0 / (noise + intrinsic) ** 2
        intrinsic = float(max(np.sum(w2 * ((y - x @ beta) ** 2 - noise)) / np.sum(w2), 0.05)) if n else 1.0
        if fixed_lambda is None and n:
            # variance des écarts propres au niveau déclaré (EM) : écart estimé² + son incertitude
            spread = float(np.mean(beta[comp_slice] ** 2 + np.diag(np.linalg.inv(gram))[comp_slice]))
            lam = float(np.clip(1.0 / max(spread, 1e-6), *LEVEL_LAMBDA_BOUNDS))
    beta, gram = solve(everything, lam, intrinsic)
    # variances mal spécifiées (compétitions courtes) : la covariance est dilatée par la dispersion résiduelle observée
    w_all = 1.0 / (noise + intrinsic)
    dispersion = max(float((w_all * (y - x @ beta) ** 2).sum() / max(n - len(comps), 1)), 1.0) if n else 1.0
    cov = dispersion * np.linalg.inv(gram)
    ref = [c for c in reference if c in ci] or comps
    anchor = np.zeros(k)
    for c in ref:
        anchor[ti[tier_of[c]]] += 1.0 / len(ref)
        anchor[ci[c]] += 1.0 / len(ref)
    links = pd.concat([pairs.loc[pairs["comp_a"] != pairs["comp_b"], "comp_a"],
                       pairs.loc[pairs["comp_a"] != pairs["comp_b"], "comp_b"]]).value_counts().to_dict() if n else {}
    levels = {}
    for c in comps:
        v = np.zeros(k)
        v[ti[tier_of[c]]] += 1.0
        v[ci[c]] += 1.0
        v -= anchor
        levels[c] = {"level": float(v @ beta), "se": float(math.sqrt(max(v @ cov @ v, 0.0))),
                     "links": int(links.get(c, 0)), "tier": tier_of[c]}
    return {"levels": levels, "delta": float(beta[-1]), "lambda": float(lam), "intrinsic": intrinsic,
            "dispersion": dispersion, "pairs": int(n), "reference": ref}


# ============================================
# 6. CALCUL PAR SAISON (FENÊTRE CROISSANTE)
# ============================================

WITHIN_TEAM = True      # poids ajustés sur les écarts entre coéquipiers (voir docs/player-value-index.md, validation)


def to_index(x):
    """Échelle de l'indice : 60 = titulaire moyen des compétitions de référence, 10 points par écart-type vrai."""
    return np.clip(INDEX_CENTER + INDEX_STEP * np.asarray(x, float), 0.0, 100.0)


def _phi(x):
    return 0.5 * (1.0 + np.vectorize(math.erf)(np.asarray(x, float) / math.sqrt(2.0)))


def _fit_params(rows: pd.DataFrame, std: dict, fit: np.ndarray, known: np.ndarray, team: np.ndarray,
                fold: np.ndarray, season_order: dict[str, int], within_team: bool) -> dict:
    """Poids, constantes de bruit et niveaux des compétitions estimés sur les lignes `fit` uniquement.
    `known` : lignes dont le niveau déclaré de la compétition est connu à cette date (saisons ≤ S)."""
    group = rows["group"].to_numpy()
    target = rows["target"].to_numpy(float)
    weight = rows["minutes"].to_numpy(float)
    params: dict = {"weights": {}, "alpha": {}, "n_fit": {}, "nu": {}}
    scored = {}
    for name in FEATURE_SETS:
        weights = {}
        for g in OUTFIELD_GROUPS:
            m = std[name]["ok"] & fit & (group == g) & np.isfinite(target)
            if m.sum() < MIN_FIT_ROWS:
                continue
            res = fit_weights(std[name]["z"][m], target[m], weight[m], team[m], fold[m], within_team)
            weights[g] = res["weights"]
            params["alpha"][f"{name}/{g}"] = res["alpha"]
            params["n_fit"][f"{name}/{g}"] = res["n"]
        params["weights"][name] = weights
        scored[name] = score_set(rows, std[name], weights, SET_BASIS[name], fit)
        params["nu"][name] = {g: v for g, v in scored[name].attrs["nu"].items() if v is not None and np.isfinite(v)}
        params["weights"][name] = {g: w for g, w in weights.items() if g in params["nu"][name]}
    best = _best(rows, scored)
    obs = best[np.isfinite(best["u"]) & np.isfinite(best["var_u"])]
    obs = _by_competition(obs)
    tiers = rows[known].groupby("comp")["tier"].first().to_dict()
    params["levels"] = fit_levels(level_links(obs, season_order), tiers)
    return params


def _best(rows: pd.DataFrame, scored: dict[str, pd.DataFrame]) -> pd.DataFrame:
    """Pour chaque ligne, le score du jeu de statistiques le plus riche qui la note."""
    out = rows[["comp", "season", "team_id", "player_id", "minutes", "group", "tier", "external_share",
                "first_date", "last_date"]].copy()
    cols = ["z", "r", "tau2", "u", "var_u", "nu", "za", "zb", "ma", "mb"]
    for c in cols:
        out[c] = np.nan
    out["set"] = None
    for name in reversed(list(FEATURE_SETS)):
        sc = scored[name]
        m = np.isfinite(sc["z"].to_numpy()) & np.isfinite(sc["r"].to_numpy())
        out.loc[m, cols] = sc.loc[m, cols].to_numpy()
        out.loc[m, "set"] = name
    return out


def _by_competition(obs: pd.DataFrame) -> pd.DataFrame:
    """Une observation par joueur, compétition et saison (plusieurs équipes : moyenne pondérée par la précision)."""
    o = obs.assign(p=1.0 / obs["var_u"].clip(lower=1e-6))
    o["pu"] = o["p"] * o["u"]
    g = o.groupby(["player_id", "comp", "season"], sort=True).agg(p=("p", "sum"), pu=("pu", "sum"), minutes=("minutes", "sum"))
    g["u"], g["var_u"] = g["pu"] / g["p"], 1.0 / g["p"]
    return g.reset_index()[["player_id", "comp", "season", "u", "var_u", "minutes"]]


def compute(rows: pd.DataFrame, plus_minus: pd.DataFrame, within_team: bool = WITHIN_TEAM, lag: int = 0,
            seasons=None) -> dict:
    """Scores par ligne (joueur, équipe, compétition, saison) et paramètres de chaque saison.

    `lag` = 0 : les paramètres de la saison S viennent des saisons ≤ S (publication).
    `lag` = 1 : ils viennent des saisons < S (validation hors échantillon) ; la première saison n'est pas notée.
    """
    if "set" not in rows:
        rows = assign_sets(rows)
    rows = attach_target(rows, plus_minus).reset_index(drop=True)
    order = sorted(rows["season"].unique())
    season_order = {s: i for i, s in enumerate(order)}
    std = {name: standardize(rows, name) for name in FEATURE_SETS}
    team = rows.groupby(["comp", "season", "team_id"], sort=True).ngroup().to_numpy()
    fold = rows.groupby(["comp", "season"], sort=True).ngroup().to_numpy() % CV_FOLDS
    rank = rows["season"].map(season_order).to_numpy()
    out, params = [], {}
    for s in (seasons or order):
        k = season_order[s]
        fit = rank <= k - lag
        if not fit.any():
            continue
        p = _fit_params(rows, std, fit, rank <= k, team, fold, season_order, within_team)
        current = rank == k
        scored = {name: score_set(rows, std[name], p["weights"][name], SET_BASIS[name], current, p["nu"][name])
                  for name in FEATURE_SETS}
        best = _best(rows, scored)[current]
        levels = p["levels"]["levels"]
        best["level"] = best["comp"].map(lambda c: levels.get(c, {}).get("level", np.nan))
        best["level_se"] = best["comp"].map(lambda c: levels.get(c, {}).get("se", np.nan))
        best["xhat"] = best["r"] * best["u"]
        best.loc[~(best["level_se"] < MAX_LEVEL_SE), ["level", "level_se"]] = np.nan      # compétition non classée
        best["x"] = best["xhat"] + best["level"]
        best["var"] = (1.0 - best["r"]) + best["level_se"] ** 2
        out.append(best)
        params[s] = p
    return {"rows": pd.concat(out, ignore_index=True) if out else pd.DataFrame(), "params": params, "seasons": order}


def player_seasons(scored: pd.DataFrame) -> pd.DataFrame:
    """Un enregistrement par joueur et par saison : lignes (équipes, compétitions) combinées au prorata des minutes."""
    ok = scored[np.isfinite(scored["x"]) & np.isfinite(scored["var"])].copy()
    total = ok.groupby(["player_id", "season"])["minutes"].transform("sum")
    w = ok["minutes"] / total
    for col in ("x", "xhat", "level", "r", "z", "external_share"):
        ok[f"w_{col}"] = w * ok[col]
    ok["w_var"] = w ** 2 * ok["var"]
    main = ok.sort_values(["player_id", "season", "minutes", "comp"], ascending=[True, True, False, True]) \
        .drop_duplicates(["player_id", "season"]).set_index(["player_id", "season"])
    g = ok.groupby(["player_id", "season"], sort=True)
    rec = g.agg(x=("w_x", "sum"), within=("w_xhat", "sum"), level=("w_level", "sum"), reliability=("w_r", "sum"),
                z=("w_z", "sum"), external_share=("w_external_share", "sum"), var=("w_var", "sum"),
                minutes=("minutes", "sum"), competitions=("comp", "nunique"))
    rec["comp"], rec["group"], rec["set"], rec["team_id"] = main["comp"], main["group"], main["set"], main["team_id"]
    sd = np.sqrt(rec["var"])
    rec["index"] = to_index(rec["x"])
    rec["low"] = to_index(rec["x"] - Z80 * sd)
    rec["high"] = to_index(rec["x"] + Z80 * sd)
    rec["performance"] = 100.0 * _phi(rec["z"])
    rec["league"] = to_index(rec["level"])
    rec["confidence"] = (1.0 - rec["var"]).clip(0.0, 1.0)
    return rec.reset_index()


# ============================================
# 7. ENREGISTREMENTS PUBLIÉS
# ============================================

LOW_RELIABILITY = 0.5       # moins de la moitié de la variance observée est du signal


def records(rows: pd.DataFrame, scored: pd.DataFrame, current_season: str | None) -> pd.DataFrame:
    """Un enregistrement par joueur et par saison de la population, noté ou non, avec son statut de qualité.

    `quality` : `ok`, `limited` (statistiques de base seulement ou fiabilité inférieure à LOW_RELIABILITY),
    `provisional` (saison en cours) ou `not_scored` (motif dans `reason`). `flags` détaille.
    """
    if "set" not in rows:
        rows = assign_sets(rows)
    population = rows.sort_values(["player_id", "season", "minutes", "comp"], ascending=[True, True, False, True])
    # minutes de la saison et date de coupure : dernier match connu des compétitions du joueur, noté ou non
    comp_cut = rows.groupby(["comp", "season"])["last_date"].transform("max")
    totals = rows.assign(comp_cut=comp_cut).groupby(["player_id", "season"]).agg(minutes=("minutes", "sum"), cutoff=("comp_cut", "max"))
    population = population.drop_duplicates(["player_id", "season"])[["player_id", "season", "comp", "team_id", "group", "set"]]
    out = population.merge(totals, on=["player_id", "season"])
    measures = ["x", "within", "level", "reliability", "z", "external_share", "var", "competitions", "index", "low", "high",
                "performance", "league", "confidence"]
    rec = player_seasons(scored) if len(scored) else pd.DataFrame(columns=["player_id", "season", "comp", "team_id", "group", "set"] + measures)
    out = out.merge(rec[["player_id", "season"] + measures], on=["player_id", "season"], how="left")
    if len(rec):      # compétition, équipe, poste et jeu de statistiques : ceux de la ligne notée principale
        main = rec.set_index(["player_id", "season"])
        key = pd.MultiIndex.from_frame(out[["player_id", "season"]])
        for col in ("comp", "team_id", "group", "set"):
            noted = pd.Series(main[col].reindex(key).to_numpy(), index=out.index)
            out[col] = noted.where(noted.notna(), out[col])
    no_level = scored[np.isfinite(scored["xhat"]) & ~np.isfinite(scored["level"])] if len(scored) else scored
    unranked = set(zip(no_level["player_id"], no_level["season"])) if len(scored) else set()
    reasons, flags, quality = [], [], []
    columns = ["player_id", "season", "group", "set", "index", "reliability", "external_share", "competitions"]
    for player, season, group, name, value, reliability, external, competitions in out[columns].itertuples(index=False, name=None):
        f = []
        is_scored = not pd.isna(value)
        reason = None
        if not is_scored:
            if group == "GK":
                reason = "goalkeeper"
            elif name is None or pd.isna(name):
                reason = "no_metrics"
            elif pd.isna(group):
                reason = "no_position"
            else:
                reason = "league_unranked" if (player, season) in unranked else "small_group"
        else:
            if name != "full":
                f.append(f"{name}_metrics")
            if external > 0:
                f.append("external_analytics_excluded")
            if reliability < LOW_RELIABILITY:
                f.append("low_reliability")
            if competitions > 1:
                f.append("multi_competition")
        if season == current_season:
            f.append("provisional")
        reasons.append(reason)
        flags.append(f)
        quality.append("not_scored" if not is_scored else "provisional" if season == current_season
                       else "limited" if any(x in f for x in ("basic_metrics", "core_metrics", "low_reliability")) else "ok")
    out["reason"], out["flags"], out["quality"] = reasons, flags, quality
    out["provisional"] = out["season"] == current_season
    out["model"] = MODEL_VERSION
    return out.sort_values(["season", "player_id"], kind="mergesort").reset_index(drop=True)


# ============================================
# 8. VALIDATION
# ============================================

BASELINES = {
    "vaep": (("adv_possession_value__vaep_offensive", "adv_possession_value__vaep_defensive"), "min_adv"),
    "xg_xa": (("bs_expected_goals", "bs_expected_assists"), "min_rich"),
    "goals_assists": (("bs_goals", "bs_assists"), "min_core"),
}
MINUTE_BINS = ((0, 900), (900, 1800), (1800, 2700), (2700, 100000))
MIN_TARGET_MINUTES = 900     # minutes sur le terrain pour qu'un plus-minus serve de critère


def _corr(a, b) -> dict:
    a, b = np.asarray(a, float), np.asarray(b, float)
    m = np.isfinite(a) & np.isfinite(b)
    if m.sum() < 30 or a[m].std() == 0 or b[m].std() == 0:
        return {"r": None, "n": int(m.sum())}
    return {"r": round(float(np.corrcoef(a[m], b[m])[0, 1]), 3), "n": int(m.sum())}


def baseline_scores(rows: pd.DataFrame) -> pd.DataFrame:
    """Références simples, réduites par compétition, saison et groupe de poste : valeur des actions, xG + xA,
    buts + passes décisives par 90 minutes, et minutes jouées."""
    out = rows[["comp", "season", "team_id", "player_id"]].copy()
    minutes = rows["minutes"].to_numpy(float)
    values = {"playing_time": minutes.copy()}
    for name, (stats, basis) in BASELINES.items():
        base = rows[basis].to_numpy(float)
        total = sum(rows[f"s__{s}"].to_numpy(float) for s in stats)
        with np.errstate(divide="ignore", invalid="ignore"):
            values[name] = np.where((base >= MIN_SET_SHARE * minutes) & (base > 0), 90.0 * total / base, np.nan)
    keys = [rows["comp"], rows["season"], rows["group"]]
    for name, v in values.items():
        s = pd.Series(v, index=rows.index)
        g = s.groupby(keys)
        out[name] = ((s - g.transform("mean")) / g.transform("std").replace(0, np.nan)).to_numpy()
    return out


def _pairs(frame: pd.DataFrame, order: list[str]) -> pd.DataFrame:
    """Ligne principale d'un joueur en saison S jointe à sa ligne principale en S+1."""
    nxt = {s: order[i + 1] for i, s in enumerate(order[:-1])}
    main = frame.sort_values(["player_id", "season", "minutes", "comp"], ascending=[True, True, False, True]) \
        .drop_duplicates(["player_id", "season"])
    a = main.assign(next_season=main["season"].map(nxt))
    b = main.rename(columns={c: f"{c}_n" for c in main.columns if c != "player_id"})
    j = a.merge(b, left_on=["player_id", "next_season"], right_on=["player_id", "season_n"])
    j["changer"] = j["team_id"] != j["team_id_n"]
    return j


def validate(rows: pd.DataFrame, plus_minus: pd.DataFrame, published: dict, lagged: dict) -> dict:
    """Validation chronologique : `published` = compute(lag=0), `lagged` = compute(lag=1).

    Critères : plus-minus de la saison (paramètres ajustés sur le passé seulement), plus-minus de la saison
    suivante, stabilité, calibration des intervalles sur les moitiés de saison, niveaux de compétition éprouvés
    sur les joueurs qui changent de compétition. Références : valeur des actions, xG + xA, buts + passes, minutes.
    """
    if "set" not in rows:
        rows = assign_sets(rows)
    rows = rows.reset_index(drop=True)
    order = sorted(rows["season"].unique())
    keys = ["comp", "season", "team_id", "player_id"]
    target = attach_target(rows[keys + ["group", "tier", "minutes"]], plus_minus)
    base = baseline_scores(rows)
    names = ["tpvi"] + list(base.columns[4:])
    out: dict = {"model": MODEL_VERSION, "seasons": order, "criterion_minutes": MIN_TARGET_MINUTES}

    def frame(res: dict) -> pd.DataFrame:
        f = res["rows"].merge(target[keys + ["target", "pm_minutes"]], on=keys, how="left").merge(base, on=keys, how="left")
        f = f[f["group"].isin(OUTFIELD_GROUPS)].copy()
        f["tpvi"] = f["xhat"]
        f["target_ok"] = f["target"].where(f["pm_minutes"] >= MIN_TARGET_MINUTES)
        return f

    lag, pub = frame(lagged), frame(published)

    # 1. Plus-minus de la même saison, paramètres du passé ; corrélation brute et entre coéquipiers
    def concurrent(f: pd.DataFrame) -> dict:
        res = {}
        team = f.groupby(["comp", "season", "team_id"], sort=True).ngroup().to_numpy()
        y = f["target_ok"].to_numpy(float)
        for name in names:
            v = f["z"].to_numpy(float) if name == "tpvi" else f[name].to_numpy(float)
            m = np.isfinite(v) & np.isfinite(y)
            within = {"r": None, "n": int(m.sum())}
            if m.sum() >= 30:
                codes = np.unique(team[m], return_inverse=True)[1]
                ones = np.ones(int(m.sum()))
                within = _corr(_center(v[m], codes, ones)[:, 0], _center(y[m], codes, ones)[:, 0])
            res[name] = {"all": _corr(v, y), "within_team": within}
        return res

    out["concurrent"] = {"overall": concurrent(lag),
                         "by_season": {s: concurrent(lag[lag["season"] == s])["tpvi"] for s in order if (lag["season"] == s).any()}}

    # 2. Plus-minus de la saison suivante
    pairs = _pairs(pub, order)

    def predictive(d: pd.DataFrame) -> dict:
        return {name: _corr(d[name], d["target_ok_n"]) for name in names}

    out["predictive"] = {
        "all": predictive(pairs), "stayers": predictive(pairs[~pairs["changer"]]),
        "changers": predictive(pairs[pairs["changer"]]),
        "changers_same_competition": predictive(pairs[pairs["changer"] & (pairs["comp"] == pairs["comp_n"])]),
        "by_group": {g: predictive(pairs[pairs["group"] == g])["tpvi"] for g in OUTFIELD_GROUPS},
        "by_tier": {str(int(t)): predictive(pairs[pairs["tier"] == t])["tpvi"] for t in sorted(pairs["tier"].dropna().unique())},
        "by_minutes": {f"{lo}-{hi}": predictive(pairs[(pairs["minutes"] >= lo) & (pairs["minutes"] < hi)])["tpvi"] for lo, hi in MINUTE_BINS},
        "by_set": {s: predictive(pairs[pairs["set"] == s])["tpvi"] for s in FEATURE_SETS if (pairs["set"] == s).any()},
        "by_season": {s: predictive(pairs[pairs["season"] == s])["tpvi"] for s in order[:-1]},
    }

    # 3. Stabilité d'une saison à la suivante
    out["stability"] = {
        subset: {**{name: _corr(d["z"] if name == "tpvi" else d[name], d["z_n"] if name == "tpvi" else d[f"{name}_n"]) for name in names},
                 "index_scale": _corr(d["x"], d["x_n"])}
        for subset, d in (("all", pairs), ("stayers", pairs[~pairs["changer"]]), ("changers", pairs[pairs["changer"]]))
    }

    # 4. Calibration : une moitié de saison prédit l'autre (paramètres du passé)
    def coverage(f: pd.DataFrame) -> dict:
        res = {"n": 0}
        hits = {50: 0, 80: 0, 95: 0}
        zq = {50: 0.6745, 80: Z80, 95: 1.96}
        total = 0
        for src, dst in (("a", "b"), ("b", "a")):
            ms, md = f[f"m{src}"].to_numpy(float), f[f"m{dst}"].to_numpy(float)
            zs, zd = f[f"z{src}"].to_numpy(float), f[f"z{dst}"].to_numpy(float)
            tau2, nu = f["tau2"].to_numpy(float), f["nu"].to_numpy(float)
            ok = np.isfinite(zs) & np.isfinite(zd) & (ms >= MIN_HALF_MINUTES) & (md >= MIN_HALF_MINUTES) & np.isfinite(nu)
            r = tau2[ok] / (tau2[ok] + nu[ok] / ms[ok])
            sd = np.sqrt(tau2[ok] * (1 - r) + nu[ok] / md[ok])
            err = np.abs(zd[ok] - r * zs[ok]) / sd
            total += int(ok.sum())
            for q, z in zq.items():
                hits[q] += int((err <= z).sum())
        res["n"] = total
        for q in hits:
            res[f"coverage_{q}"] = round(hits[q] / total, 3) if total else None
        return res

    out["calibration"] = {"split_half": {"all": coverage(lag), **{s: coverage(lag[lag["set"] == s]) for s in FEATURE_SETS if (lag["set"] == s).any()}}}
    sd = np.sqrt(pairs["var"].to_numpy(float))
    inside = np.abs(pairs["x_n"].to_numpy(float) - pairs["x"].to_numpy(float)) <= Z80 * sd
    ok = np.isfinite(pairs["x_n"].to_numpy(float)) & np.isfinite(sd)
    out["calibration"]["next_season_inside_80"] = {"share": round(float(inside[ok].mean()), 3) if ok.any() else None, "n": int(ok.sum())}

    # 5. Niveaux des compétitions : joueurs qui changent de compétition, niveaux estimés sans la saison d'arrivée
    lag_pairs = _pairs(lag, order)
    movers = lag_pairs[lag_pairs["comp"] != lag_pairs["comp_n"]].copy()
    # le niveau de départ et d'arrivée vient des paramètres de la saison d'arrivée (ajustés sur les saisons d'avant)
    lv = {s: p["levels"]["levels"] for s, p in lagged["params"].items()}
    movers["la"] = [lv.get(sn, {}).get(c, {}).get("level", np.nan) for c, sn in zip(movers["comp"], movers["season_n"])]
    movers["lb"] = [lv.get(sn, {}).get(c, {}).get("level", np.nan) for c, sn in zip(movers["comp_n"], movers["season_n"])]
    tier_mean = {s: pd.DataFrame(d).T.astype({"level": float}).groupby("tier")["level"].mean().to_dict() for s, d in lv.items()}
    tier_of = {s: {c: v["tier"] for c, v in d.items()} for s, d in lv.items()}
    movers["ta"] = [tier_mean.get(sn, {}).get(tier_of.get(sn, {}).get(c), np.nan) for c, sn in zip(movers["comp"], movers["season_n"])]
    movers["tb"] = [tier_mean.get(sn, {}).get(tier_of.get(sn, {}).get(c), np.nan) for c, sn in zip(movers["comp_n"], movers["season_n"])]
    movers = movers[np.isfinite(movers["u_n"]) & np.isfinite(movers["xhat"]) & np.isfinite(movers["la"]) & np.isfinite(movers["lb"])
                    & np.isfinite(movers["ta"]) & np.isfinite(movers["tb"])]
    obs = movers["u_n"].to_numpy(float)
    w = 1.0 / (movers["var_u_n"].to_numpy(float) + 1.0)

    def level_test(pred: np.ndarray) -> dict:
        err = obs - pred
        return {"r": _corr(pred, obs)["r"], "weighted_rmse": round(float(np.sqrt((w * err ** 2).sum() / w.sum())), 3) if len(err) else None,
                "bias_up": round(float(np.average(err[up], weights=w[up])), 3) if up.any() else None,
                "bias_down": round(float(np.average(err[down], weights=w[down])), 3) if down.any() else None}

    gap = (movers["la"] - movers["lb"]).to_numpy(float)
    up, down = gap < -0.25, gap > 0.25
    out["levels"] = {
        "movers": int(len(movers)),
        "no_adjustment": level_test(movers["xhat"].to_numpy(float)),
        "declared_tier_means": level_test((movers["xhat"] + movers["ta"] - movers["tb"]).to_numpy(float)),
        "estimated_levels": level_test((movers["xhat"] + gap).to_numpy(float)),
    }
    last = published["params"][order[-1]]["levels"]["levels"]
    lf = pd.DataFrame(last).T
    lf = lf[lf["tier"] != "?"].astype({"level": float, "tier": float})
    out["levels"]["tier_rank_correlation"] = round(float(lf["level"].rank().corr(lf["tier"].rank())), 3) if len(lf) > 3 else None
    out["levels"]["tier_means"] = {str(int(t)): round(float(v), 3) for t, v in lf.groupby("tier")["level"].mean().items()}

    # 6. Statistiques manquantes : score du jeu réduit contre score du jeu complet, sur les lignes qui ont les deux
    prepared = attach_target(rows, plus_minus)
    std = {name: standardize(prepared, name) for name in FEATURE_SETS}
    everything = np.ones(len(prepared), bool)
    final = published["params"][order[-1]]
    by_set = {name: score_set(prepared, std[name], final["weights"][name], SET_BASIS[name], everything, final["nu"][name])
              for name in FEATURE_SETS}
    outfield = prepared["group"].isin(OUTFIELD_GROUPS).to_numpy()
    out["missing_data"] = {f"full_vs_{name}": _corr(by_set["full"]["z"].to_numpy()[outfield], by_set[name]["z"].to_numpy()[outfield])
                           for name in FEATURE_SETS if name != "full"}

    # 7. Cohérence historique : score d'une saison avec ses paramètres contre le score avec ceux de la dernière saison
    latest = _best(prepared, by_set)
    own = published["rows"][keys + ["z", "set"]].merge(latest[keys + ["z", "set"]], on=keys, suffixes=("", "_latest"))
    own = own[own["set"] == own["set_latest"]]
    out["historical_consistency"] = {s: _corr(own.loc[own["season"] == s, "z"], own.loc[own["season"] == s, "z_latest"]) for s in order}
    return out


# ============================================
# 9. ARTEFACTS
# ============================================

# Colonnes lues dans chaque table : rien d'autre n'est chargé (scripts/prepare_tpvi.py)
TABLE_COLUMNS: dict[str, tuple[str, ...]] = {
    "player_season": ("team_id", "player_id", "league_tier"),
    "player_match": PLAYER_MATCH_KEYS + ALL_STATS,
    "match": ("match_id", "home_team_id", "away_team_id"),
    "lineup": ("match_id", "side", "role", "player_id"),
    "event": ("match_id", "event_type", "period", "minute", "minute_added", "seq", "team_id", "player_id", "sub_in_player_id"),
    "shot": ("match_id", "period", "situation", "is_own_goal", "expected_goals", "minute", "minute_added", "team_id"),
}

SOURCES = [
    {"source": "PitchAPI", "tables": ["player_match", "match", "lineup", "event", "shot"],
     "use": "statistiques de match, minutes, poste, dates, périodes à composition constante et xG des tirs",
     "status": "utilisée, selon les conditions du fournisseur"},
    {"source": "Niveau déclaré des compétitions (configuration du propriétaire)", "tables": ["player_season.league_tier"],
     "use": "prior de rétrécissement du niveau des compétitions, population de l'app", "status": "utilisée"},
]
EXCLUDED_SOURCES = [
    {"source": "Transfermarkt", "what": "valeur marchande, contrat, date de naissance et âge, taille, pied, valeur estimée, courbes d'âge et modèle de transfert dérivés",
     "status": "exclue"},
    {"source": "WhoScored", "what": "statistiques avancées, cartes de chaleur et rôles reconstruits (quatre championnats, 2021-22 à 2023-24)",
     "status": "isolée : jamais lue, les lignes concernées sont notées sur leurs statistiques de base natives"},
    {"source": "PitchAPI", "what": "note de match du fournisseur (formule non publiée), percentiles et valeurs rétrécies précalculés, RAPM publié sur deux saisons",
     "status": "non utilisée comme entrée"},
    {"source": "Wikidata", "what": "date de naissance (4,5 % des lignes)", "status": "non utilisée : couverture insuffisante pour une composante de potentiel"},
]

RECORD_COLUMNS = ("player_id", "season", "comp", "team_id", "group", "set", "minutes", "competitions", "cutoff",
                  "index", "low", "high", "performance", "league", "reliability", "confidence", "level_sd",
                  "potential", "quality", "reason", "flags", "provisional", "model")


def _plain(value, digits: int = 3):
    """Valeur sérialisable : NaN et NaT → None, flottants arrondis."""
    if isinstance(value, (list, tuple)):
        return [_plain(v, digits) for v in value]
    if value is None or value is pd.NaT:
        return None
    if isinstance(value, (pd.Timestamp,)):
        return value.strftime("%Y-%m-%d")
    if isinstance(value, (bool, np.bool_)):
        return bool(value)
    if isinstance(value, (int, np.integer)):
        return int(value)
    if isinstance(value, (float, np.floating)):
        if not math.isfinite(float(value)):
            return None
        return int(round(float(value))) if digits == 0 else round(float(value), digits)
    return value


def season_payload(rec: pd.DataFrame, params: dict, season: str, provisional: bool) -> dict:
    """Fichier d'une saison : enregistrements des joueurs et paramètres qui les ont produits."""
    r = rec[rec["season"] == season].copy()
    r["level_sd"] = r["x"] if "x" in r else np.nan
    r["potential"] = None       # composante de potentiel : aucune donnée d'âge indépendante en v1
    digits = {"index": 1, "low": 1, "high": 1, "performance": 1, "league": 1, "minutes": 0, "competitions": 0}
    for col in RECORD_COLUMNS:
        if col not in r:
            r[col] = None
    rows = [[_plain(v, digits.get(c, 3)) for c, v in zip(RECORD_COLUMNS, row)]
            for row in r[list(RECORD_COLUMNS)].itertuples(index=False, name=None)]
    weights = {name: {g: {stat: round(float(w), 5) for stat, w in zip(FEATURE_SETS[name], beta)} for g, beta in groups.items()}
               for name, groups in params["weights"].items()}
    levels = [{"comp": c, "level": _plain(v["level"]), "se": _plain(v["se"]) if v["se"] < MAX_LEVEL_SE else None,
               "ranked": bool(v["se"] < MAX_LEVEL_SE), "links": v["links"], "tier": v["tier"]}
              for c, v in sorted(params["levels"]["levels"].items())]
    cut = r["cutoff"].max() if len(r) else pd.NaT
    return {
        "model": MODEL_VERSION, "season": season, "provisional": bool(provisional), "cutoff": _plain(cut),
        "players": {"columns": list(RECORD_COLUMNS), "rows": rows},
        "parameters": {
            "weights": weights, "alpha": params["alpha"], "fitted_rows": params["n_fit"],
            "noise": {name: {g: _plain(v, 1) for g, v in d.items()} for name, d in params["nu"].items()},
            "levels": levels, "level_pairs": params["levels"]["pairs"], "level_reference": params["levels"]["reference"],
            "level_prior_precision": _plain(params["levels"]["lambda"]), "season_step": _plain(params["levels"]["delta"]),
        },
    }


def artifacts(rows: pd.DataFrame, plus_minus: pd.DataFrame, current_season: str | None, with_validation: bool = True) -> dict:
    """Tous les fichiers de l'indice : `index.json`, un fichier par saison, `validation.json` (chemins relatifs)."""
    rows = assign_sets(rows) if "set" not in rows else rows
    published = compute(rows, plus_minus)
    rec = records(rows, published["rows"], current_season)
    out: dict = {}
    seasons = []
    for season in published["seasons"]:
        payload = season_payload(rec, published["params"][season], season, season == current_season)
        out[f"{season}.json"] = payload
        r = rec[rec["season"] == season]
        seasons.append({
            "id": season, "file": f"{season}.json", "provisional": season == current_season, "cutoff": payload["cutoff"],
            "players": int(len(r)), "scored": int(r["index"].notna().sum()),
            "quality": {k: int(v) for k, v in r["quality"].value_counts().sort_index().items()},
            "not_scored": {k: int(v) for k, v in r["reason"].dropna().value_counts().sort_index().items()},
            "sets": {k: int(v) for k, v in r.loc[r["index"].notna(), "set"].value_counts().sort_index().items()},
            "competitions": int(r["comp"].nunique()),
        })
    out["index.json"] = {
        "model": MODEL_VERSION, "name": "Tessera Player Value Index",
        "description": "Indice de valeur sportive de 0 à 100 par joueur et par saison. Ni une valeur marchande, ni un prix.",
        "scale": {"center": INDEX_CENTER, "step": INDEX_STEP, "reference": list(REFERENCE_COMPETITIONS), "interval": 0.8,
                  "meaning": "60 = titulaire moyen des compétitions de référence ; 10 points = un écart-type vrai entre titulaires d'une même compétition"},
        "components": {"performance": "rang de 0 à 100 du score dans la compétition, à poste égal, non rétréci",
                       "league": "niveau de la compétition sur l'échelle de l'indice",
                       "reliability": "part de signal du score selon le temps de jeu (0 à 1)",
                       "confidence": "part de la variance résolue, niveau de la compétition compris (0 à 1)",
                       "potential": "non calculé : aucune donnée d'âge indépendante"},
        "seasons": seasons, "sources": SOURCES, "excluded": EXCLUDED_SOURCES,
        "validation": "validation.json" if with_validation else None,
    }
    if with_validation:
        out["validation.json"] = validate(rows, plus_minus, published, compute(rows, plus_minus, lag=1))
    return out
