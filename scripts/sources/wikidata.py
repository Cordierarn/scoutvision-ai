"""
Wikidata (CC0) : identité et biographie seulement (QID, date de naissance, taille, nationalités, pied).

Chaque fait garde son QID, le nombre de références de la déclaration et la date d'extraction. Un candidat n'est
rattaché à un joueur Tessera que par la table d'identités (nom, club, nationalité) ; une collision passe en revue.

Règle de priorité (`merge`) : une valeur validée n'est jamais remplacée ; une valeur héritée non validée (par
exemple dérivée de Transfermarkt, phase 5F) peut être remplacée par un fait Wikidata référencé d'un lien accepté,
et l'écart est toujours consigné comme conflit. Ce module n'écrit jamais la release.
"""

from __future__ import annotations

import datetime as dt
import json

from . import registry
from .http import Fetcher
from .identity import IdentityLink, IdentityMap, country_codes, name_score, normalize

ENDPOINT = "https://query.wikidata.org"
# Ni le nom du produit ni une adresse personnelle ne partent vers un service externe
USER_AGENT = "football-identity-research/0.2 (read-only; low-rate batches)"
BATCH = 25
FOOTBALLER = "Q937857"
FOOT = {"Q1843233": "Right", "Q2183543": "Left", "Q457332": "Both"}  # pied dominant (P8006) ; P552 est la main dominante

# Deux temps : QID par libellé (index des libellés), puis faits par QID ; une seule requête lourde expire
FIND = """SELECT DISTINCT ?item ?label WHERE {
  VALUES ?label { %s }
  { ?item rdfs:label ?label } UNION { ?item skos:altLabel ?label }
  ?item wdt:P106 wd:%s .
}"""
DAY_PRECISION = 11  # wikibase:timePrecision ; 9 = année, 10 = mois, rendus « 1er janvier » ou « 1er du mois »
DETAILS = """SELECT ?item ?dob ?dobPrecision (COUNT(DISTINCT ?ref) AS ?dobRefs) ?height ?foot
 (GROUP_CONCAT(DISTINCT ?clubLabel; separator="|") AS ?clubs) (GROUP_CONCAT(DISTINCT ?iso; separator="|") AS ?countries) WHERE {
  VALUES ?item { %s }
  OPTIONAL { ?item p:P569 ?st . ?st psv:P569 [ wikibase:timeValue ?dob ; wikibase:timePrecision ?dobPrecision ] ; wikibase:rank ?dobRank .
    FILTER(?dobRank != wikibase:DeprecatedRank) OPTIONAL { ?st prov:wasDerivedFrom ?ref } }
  OPTIONAL { ?item p:P2048/psn:P2048/wikibase:quantityAmount ?height }
  OPTIONAL { ?item wdt:P8006 ?foot }
  OPTIONAL { ?item wdt:P54 ?club . ?club rdfs:label ?clubLabel . FILTER(LANG(?clubLabel) = "en") }
  OPTIONAL { ?item wdt:P27/wdt:P298 ?iso }
} GROUP BY ?item ?dob ?dobPrecision ?height ?foot"""


def _literal(name: str) -> str:
    return '"' + name.replace("\\", "\\\\").replace('"', '\\"') + '"@en'


class WikidataAdapter:
    source = "wikidata"

    def __init__(self, fetcher: Fetcher | None = None, *, now=lambda: dt.datetime.now(dt.timezone.utc), **fetch_kw):
        src = registry.require(self.source, "identity")
        self.now = now
        self.http = fetcher or Fetcher(self.source, ENDPOINT, headers={"User-Agent": USER_AGENT, "Accept": "application/sparql-results+json"},
                                       terms_version=src.terms_version, now=now, backoff=5.0, **fetch_kw)

    def candidates(self, names: list[str]) -> list[dict]:
        labels: dict[str, set[str]] = {}
        uniq = sorted({n for n in names if n})
        for i in range(0, len(uniq), BATCH):
            q = FIND % (" ".join(_literal(n) for n in uniq[i:i + BATCH]), FOOTBALLER)
            for b in self.http.get_json("sparql", {"query": q, "format": "json"}).get("results", {}).get("bindings", []):
                labels.setdefault(b["item"]["value"].rsplit("/", 1)[-1], set()).add(b["label"]["value"])
        qids = sorted(labels)
        out: list[dict] = []
        for i in range(0, len(qids), BATCH):
            q = DETAILS % " ".join(f"wd:{x}" for x in qids[i:i + BATCH])
            data = self.http.get_json("sparql", {"query": q, "format": "json"})
            for rec in parse(data, self.now().isoformat()):
                for label in sorted(labels.get(rec["qid"], ())):
                    out.append({**rec, "label": label})
        return out


def parse(data: dict, retrieved_at: str) -> list[dict]:
    rows = {}
    for b in data.get("results", {}).get("bindings", []):
        v = {k: x.get("value") for k, x in b.items()}
        qid = v["item"].rsplit("/", 1)[-1]
        rec = rows.setdefault(qid, {"qid": qid, "label": v.get("label"), "dob": set(), "dob_refs": 0,
                                                      "height_cm": set(), "foot": set(), "clubs": set(), "countries": set(),
                                                      "retrieved_at": retrieved_at})
        # Une date connue à l'année ou au mois près n'est pas une date de naissance
        if v.get("dob") and int(v.get("dobPrecision") or DAY_PRECISION) == DAY_PRECISION:
            rec["dob"].add(v["dob"][:10])
            rec["dob_refs"] = max(rec["dob_refs"], int(float(v.get("dobRefs") or 0)))
        if v.get("height"):
            h = float(v["height"])
            rec["height_cm"].add(round(h * 100 if h < 3 else h))
        if v.get("foot"):
            rec["foot"].add(FOOT.get(v["foot"].rsplit("/", 1)[-1], "other"))
        rec["clubs"].update(c for c in (v.get("clubs") or "").split("|") if c)
        rec["countries"].update(c for c in (v.get("countries") or "").split("|") if c)
    out = []
    for rec in rows.values():
        # Plusieurs dates ou tailles déclarées : le fait est ambigu, on ne le retient pas
        out.append({**rec, "dob": next(iter(rec["dob"])) if len(rec["dob"]) == 1 else None, "dob_conflict": len(rec["dob"]) > 1,
                    "height_cm": next(iter(rec["height_cm"])) if len(rec["height_cm"]) == 1 else None,
                    "foot": next(iter(rec["foot"])) if len(rec["foot"]) == 1 else None,
                    "clubs": sorted(rec["clubs"]), "countries": sorted(rec["countries"])})
    return out


def link_players(players: list[dict], candidates: list[dict]) -> IdentityMap:
    """players : {player_id, name, teams: [noms], country (ISO-3 ou FIFA)} ; candidats de `candidates`."""
    by_name: dict[str, list[dict]] = {}
    for c in candidates:
        by_name.setdefault(normalize(c["label"]), []).append(c)
    imap = IdentityMap()
    for p in players:
        cands = by_name.get(normalize(p["name"]), [])
        for c in {c["qid"]: c for c in cands}.values():
            club = max((name_score(t, cl, club=True) for t in p.get("teams") or [] for cl in c["clubs"]), default=0.0)
            nat = 1.0 if country_codes(p.get("country")) & set(c["countries"]) else 0.0
            score = round(0.5 * 1.0 + 0.4 * (1.0 if club >= 0.85 else 0.0) + 0.1 * nat, 3)
            evidence = [f"name", f"club {club:.2f}", f"nationality {int(nat)}", f"candidates {len(cands)}"]
            imap.add(IdentityLink("player", p["player_id"], "wikidata", c["qid"], score, evidence))
    return imap.resolve()


def merge(current, current_status: str, candidate, candidate_ok: bool) -> tuple[object, str | None]:
    """(valeur retenue, conflit). current_status : validated | legacy | missing."""
    if candidate is None or not candidate_ok:
        return current, None
    if current is None:
        return candidate, None
    if current == candidate:
        return current, None
    if current_status == "validated":
        return current, f"conflict kept-validated {json.dumps(current)} vs {json.dumps(candidate)}"
    return candidate, f"conflict replaced-legacy {json.dumps(current)} vs {json.dumps(candidate)}"
