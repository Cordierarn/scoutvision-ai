"""
Registre des sources (docs/phase-5g/source-registry.json) : lecture, validation et garde d'usage.

Un adaptateur appelle `require(source_id, use)` avant tout accès réseau : une source REJECT, BLOCKED ou
REFERENCE ONLY, ou un usage non déclaré pour la source, lève `SourceNotAllowed`. Le registre ne lève aucune
porte de lancement : un verdict INTEGRATE reste soumis aux approbations écrites de docs/launch/launch-gates.json.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
REGISTRY = ROOT / "docs" / "phase-5g" / "source-registry.json"

VERDICTS = ("INTEGRATE", "PROTOTYPE", "REFERENCE ONLY", "REJECT", "BLOCKED")
USES = ("current", "identity", "reconciliation", "historical")
USABLE = ("INTEGRATE", "PROTOTYPE")
REQUIRED = ("id", "name", "url", "hosts", "licence", "commercial_use", "redistribution", "attribution", "derivative_use",
            "cache_policy", "verified_at", "evidence_url", "verdict", "uses", "runtime", "conditions")
ISO_DATE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


class SourceNotAllowed(RuntimeError):
    pass


@dataclass(frozen=True)
class Source:
    id: str
    verdict: str
    uses: tuple[str, ...]
    hosts: tuple[str, ...]
    attribution: str
    terms_version: str | None


def load(path: Path = REGISTRY) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def validate(reg: dict) -> list[str]:
    """Erreurs du registre ; vide : cohérent."""
    errors: list[str] = []
    if not ISO_DATE.match(str(reg.get("updated", ""))):
        errors.append("date de mise à jour invalide")
    seen: set[str] = set()
    for s in reg.get("sources", []):
        where = f"source {s.get('id', '?')}"
        for k in REQUIRED:
            if k not in s:
                errors.append(f"{where} : champ {k} manquant")
        if s.get("id") in seen:
            errors.append(f"{where} : identifiant en double")
        seen.add(s.get("id"))
        verdict = s.get("verdict")
        if verdict not in VERDICTS:
            errors.append(f"{where} : verdict inconnu {verdict}")
        uses = s.get("uses") or []
        if any(u not in USES for u in uses):
            errors.append(f"{where} : usage inconnu")
        if verdict not in USABLE and uses:
            errors.append(f"{where} : usage déclaré pour une source {verdict}")
        if verdict not in USABLE and s.get("runtime"):
            errors.append(f"{where} : source {verdict} déclarée dans le runtime")
        if verdict == "INTEGRATE" and not s.get("evidence_url"):
            errors.append(f"{where} : INTEGRATE sans preuve")
        if verdict in USABLE and not ISO_DATE.match(str(s.get("verified_at", ""))):
            errors.append(f"{where} : date de vérification invalide")
        if "historical" in uses and len(uses) > 1:
            errors.append(f"{where} : une source historique ne sert à rien d'autre")
    return errors


@lru_cache(maxsize=1)
def _sources() -> dict[str, Source]:
    reg = load()
    return {s["id"]: Source(s["id"], s["verdict"], tuple(s.get("uses") or ()), tuple(s.get("hosts") or ()),
                            s.get("attribution", ""), s.get("terms_version")) for s in reg["sources"]}


def require(source_id: str, use: str) -> Source:
    """Source autorisée pour cet usage, sinon SourceNotAllowed."""
    src = _sources().get(source_id)
    if src is None:
        raise SourceNotAllowed(f"source inconnue du registre : {source_id}")
    if src.verdict not in USABLE:
        raise SourceNotAllowed(f"source {source_id} classée {src.verdict} : aucun accès")
    if use not in src.uses:
        raise SourceNotAllowed(f"usage {use} non déclaré pour {source_id} (déclarés : {', '.join(src.uses) or 'aucun'})")
    return src


def blocked_hosts(reg: dict | None = None) -> set[str]:
    """Hôtes des sources dont le verdict interdit tout accès."""
    reg = reg or load()
    return {h for s in reg["sources"] if s["verdict"] not in USABLE for h in s.get("hosts") or []}
