"""
Sources de données football (phase 5G) : adaptateurs, zone brute versionnée, registre des sources,
table d'identités et comparaison en mode fantôme.

Ce paquet ne modifie jamais la release consommée par l'application : `prepare_data.py` ne l'importe pas.
Il ne s'exécute que derrière `TESSERA_SOURCES` (désactivé par défaut, voir flags.py) et n'écrit que dans
`.cache/sources/` (ignoré par Git) et `.research/sources/` (rapports agrégés, sans nom).

  cd scripts && python3 -m sources --help       # ou : npm run data:sources -- --help
"""
