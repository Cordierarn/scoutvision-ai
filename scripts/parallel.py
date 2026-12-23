"""
Processus du pipeline : combien, et dans quel contexte.

Le pipeline ne met en parallèle que des travaux indépendants (une archive compétition × saison, un modèle candidat,
un replay de saison), dont les résultats sont repris dans l'ordre des demandes : le nombre de processus change la
durée, jamais un fichier. `--jobs 1` (ou SCOUTVISION_JOBS=1) garde tout dans un seul processus et sert de référence.
"""

from __future__ import annotations

import concurrent.futures
import multiprocessing
import os
from typing import Callable, Iterable, Iterator

# Un runner GitHub hébergé a quatre cœurs ; au-delà, la mémoire compterait plus que le temps gagné.
MAX_JOBS = 4


def default_jobs() -> int:
    """Processus utilisés : SCOUTVISION_JOBS, sinon un par cœur, quatre au plus."""
    asked = os.environ.get("SCOUTVISION_JOBS", "").strip()
    if asked:
        return max(1, int(asked))
    return max(1, min(MAX_JOBS, os.cpu_count() or 1))


def pool(workers: int, initializer: Callable | None = None, initargs: tuple = ()) -> concurrent.futures.ProcessPoolExecutor:
    """Processus neufs (« spawn ») : ils n'héritent ni des tables déjà chargées ni des fils d'exécution d'Arrow."""
    return concurrent.futures.ProcessPoolExecutor(max_workers=max(1, workers), mp_context=multiprocessing.get_context("spawn"),
                                                  initializer=initializer, initargs=initargs)


def ordered(function: Callable, tasks: Iterable, jobs: int, initializer: Callable | None = None,
            initargs: tuple = ()) -> Iterator:
    """Résultats de function(tâche), toujours dans l'ordre des tâches.

    jobs = 1 ou une seule tâche : tout a lieu dans le processus courant, tâche après tâche (l'initialiseur y est
    appelé une fois). Sinon les tâches partent dans min(jobs, tâches) processus ; la première erreur remonte telle
    quelle à sa place dans l'ordre, et les tâches pas encore commencées sont abandonnées.
    """
    tasks = list(tasks)
    if jobs <= 1 or len(tasks) <= 1:
        if initializer is not None:
            initializer(*initargs)
        for task in tasks:
            yield function(task)
        return
    executor = pool(min(jobs, len(tasks)), initializer, initargs)
    try:
        futures = [executor.submit(function, task) for task in tasks]
        for future in futures:
            yield future.result()
    finally:
        executor.shutdown(wait=True, cancel_futures=True)
