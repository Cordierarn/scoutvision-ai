"""
Drapeau des sources (phase 5G).

TESSERA_SOURCES   off (défaut) | shadow
  off     : rien ne s'exécute, aucun appel réseau, aucun fichier écrit. La release reste la seule source.
  shadow  : lecture double ; les adaptateurs écrivent la zone brute et des rapports de comparaison,
            jamais la release ni public/data.

Il n'existe pas de mode « primary » en phase 5G : aucune bascule n'est possible tant qu'une divergence
critique reste inexpliquée et que les portes de lancement ne sont pas levées par écrit. Retour arrière :
supprimer la variable (ou `off`) ; prepare_data.py n'importe pas ce paquet.

TESSERA_BIOGRAPHY   legacy (défaut) | candidate     (phase 5H)
  legacy     : les valeurs biographiques restent celles de la release ; la commande `biography` ne fait que comparer.
  candidate  : elle écrit en plus une copie des fichiers joueurs dans .research/ (hors Git), jamais dans public/data.
Aucune valeur ne branche Wikidata sur la release, le serveur ou l'application.
"""

from __future__ import annotations

import os

MODES = ("off", "shadow")
BIOGRAPHY_MODES = ("legacy", "candidate")


class SourcesDisabled(RuntimeError):
    pass


def _read(name: str, modes: tuple[str, ...], env: dict | None) -> str:
    value = (env if env is not None else os.environ).get(name, "").strip().lower() or modes[0]
    if value not in modes:
        raise ValueError(f"{name}={value!r} inconnu (attendu : {', '.join(modes)})")
    return value


def mode(env: dict | None = None) -> str:
    return _read("TESSERA_SOURCES", MODES, env)


def biography_mode(env: dict | None = None) -> str:
    return _read("TESSERA_BIOGRAPHY", BIOGRAPHY_MODES, env)


def require_shadow(env: dict | None = None) -> None:
    if mode(env) != "shadow":
        raise SourcesDisabled("TESSERA_SOURCES n'est pas « shadow » : aucune source n'est lue (défaut off).")
