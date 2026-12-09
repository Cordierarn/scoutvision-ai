"""
Drapeau des sources (phase 5G).

TESSERA_SOURCES   off (défaut) | shadow
  off     : rien ne s'exécute, aucun appel réseau, aucun fichier écrit. La release reste la seule source.
  shadow  : lecture double ; les adaptateurs écrivent la zone brute et des rapports de comparaison,
            jamais la release ni public/data.

Il n'existe pas de mode « primary » en phase 5G : aucune bascule n'est possible tant qu'une divergence
critique reste inexpliquée et que les portes de lancement ne sont pas levées par écrit. Retour arrière :
supprimer la variable (ou `off`) ; prepare_data.py n'importe pas ce paquet.
"""

from __future__ import annotations

import os

MODES = ("off", "shadow")


class SourcesDisabled(RuntimeError):
    pass


def mode(env: dict | None = None) -> str:
    value = (env if env is not None else os.environ).get("TESSERA_SOURCES", "off").strip().lower() or "off"
    if value not in MODES:
        raise ValueError(f"TESSERA_SOURCES={value!r} inconnu (attendu : {', '.join(MODES)})")
    return value


def require_shadow(env: dict | None = None) -> None:
    if mode(env) != "shadow":
        raise SourcesDisabled("TESSERA_SOURCES n'est pas « shadow » : aucune source n'est lue (défaut off).")
