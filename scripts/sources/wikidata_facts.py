"""
Faits biographiques de Wikidata, déclaration par déclaration (phase 5H).

Le prototype 5G comptait les références d'une date sans les lire. Ici chaque déclaration garde son identifiant, son
rang, sa précision et ses références classées, parce qu'une date CC0 dont l'unique référence est une base que le
registre refuse n'est pas une source indépendante de cette base.

Fiche d'un candidat :
  {qid, retrieved_at, matched: [noms demandés], dob: [déclaration], height: [déclaration],
   clubs: [{club, start, end}], countries: [codes ISO et FIFA], positions: [QID], female}
  déclaration {statement, value, rank, precision, references: [classe], retrieved_at}

Classe d'une référence (`reference_class`) :
  restricted   cite une base que le registre des sources refuse (Transfermarkt, FBref, WhoScored, Understat)
  community    importée d'une édition de Wikimedia ou d'une autre base contributive, sans source primaire
  independent  toute autre source nommée ; indépendante des bases refusées, ce qui n'est pas une validation juridique
"""

from __future__ import annotations

import re
import urllib.parse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

from .wikidata import FOOTBALLER, WikidataAdapter

LANGS = ("en", "mul", "fr", "es", "de", "pt", "it", "nl")
ITEM_BATCH, CLUB_BATCH = 150, 150
NAMES_URL_BUDGET = 5000  # octets encodés par requête : au-delà de 8 ko d'URL, le service répond 431
WORKERS = 3  # le service public admet cinq requêtes simultanées par client

DAY, FEMALE = 11, "Q6581072"
# Libellés contrôlés chez Wikidata le 2026-12-23
RESTRICTED_ITEMS = {"Q2449070", "Q56239490", "Q123120532", "Q17082873", "Q18002875"}  # Transfermarkt, FBref, WhoScored, Sports Reference
RESTRICTED_PROPERTIES = {"P2446", "P2447", "P3699", "P7223", "P7455", "P12758",       # identifiants Transfermarkt
                         "P5750", "P8642", "P13664", "P13665"}                        # identifiants FBref
RESTRICTED_URL = re.compile(r"transfermarkt\.|fbref\.|whoscored\.|understat\.", re.I)
COMMUNITY_PROPERTIES = {"P143", "P4656"}                                 # importé de, URL d'import Wikimedia
COMMUNITY_ITEMS = {"Q15241312", "Q83365652", "Q98769076", "Q1307356"}   # Freebase, Roglo, GeneaStar, Salzburgwiki
# Contexte d'une référence, pas une source : consulté le, nommé, titre, langue, dates, archive
REFERENCE_CONTEXT = {"P813", "P1810", "P1476", "P407", "P577", "P1065", "P2960", "P1683", "P304", "P958"}
STRENGTH = ("independent", "community", "restricted")

_SPARQL = {
    "dob": """SELECT ?i ?st ?rank ?v ?precision WHERE { VALUES ?i { %s } ?i p:P569 ?st . ?st wikibase:rank ?rank ;
 psv:P569 [ wikibase:timeValue ?v ; wikibase:timePrecision ?precision ] }""",
    "height": """SELECT ?i ?st ?rank ?v WHERE { VALUES ?i { %s } ?i p:P2048 ?st . ?st wikibase:rank ?rank ;
 psn:P2048 [ wikibase:quantityAmount ?v ] }""",
    "references": """SELECT ?st ?ref ?p ?v WHERE { VALUES ?i { %s } { ?i p:P569 ?st } UNION { ?i p:P2048 ?st }
 ?st prov:wasDerivedFrom ?ref . ?ref ?p ?v . FILTER(STRSTARTS(STR(?p), "http://www.wikidata.org/prop/reference/P")) }""",
    "clubs": """SELECT ?i ?st ?rank ?club ?start ?end WHERE { VALUES ?i { %s } ?i p:P54 ?st . ?st wikibase:rank ?rank ; ps:P54 ?club .
 OPTIONAL { ?st pq:P580 ?start } OPTIONAL { ?st pq:P582 ?end } }""",
    "countries": """SELECT ?i ?iso ?fifa WHERE { VALUES ?i { %s } ?i wdt:P27 ?c . OPTIONAL { ?c wdt:P298 ?iso } OPTIONAL { ?c wdt:P3441 ?fifa } }""",
    "profile": """SELECT ?i ?position ?sex WHERE { VALUES ?i { %s } { ?i wdt:P413 ?position } UNION { ?i wdt:P21 ?sex } }""",
}
_CLUBS = """SELECT ?i ?label ?kind WHERE { VALUES ?i { %s } { ?i rdfs:label ?label . FILTER(LANG(?label) IN (%s)) }
 UNION { ?i skos:altLabel ?label . FILTER(LANG(?label) IN (%s)) }
 UNION { ?i wdt:P31 ?k . ?k rdfs:label ?kind . FILTER(LANG(?kind) = "en") } }"""


def _short(uri: str) -> str:
    return uri.rsplit("/", 1)[-1]


def reference_class(snaks: list[tuple[str, str]]) -> str | None:
    """Classe d'une référence d'après ses couples (propriété, valeur) ; None si elle ne nomme aucune source."""
    sources = [(p, v) for p, v in snaks if p not in REFERENCE_CONTEXT]
    if any(p in RESTRICTED_PROPERTIES or v in RESTRICTED_ITEMS or RESTRICTED_URL.search(v) for p, v in sources):
        return "restricted"
    if not sources:
        return None
    if any(p in COMMUNITY_PROPERTIES or v in COMMUNITY_ITEMS for p, v in sources):
        return "community"
    return "independent"


def best_rank(statements: list[dict]) -> list[dict]:
    """Déclarations du meilleur rang, comme le fait Wikidata ; jamais une déclaration dépréciée."""
    preferred = [s for s in statements if s["rank"] == "PreferredRank"]
    return preferred or [s for s in statements if s["rank"] == "NormalRank"]


def build_items(qids: list[str], facets: dict[str, list[dict]], matched: dict[str, set[str]], dates: dict[str, str]) -> dict[str, dict]:
    """Fiches par QID à partir des réponses SPARQL déjà réduites à {variable: valeur}."""
    items = {q: {"qid": q, "retrieved_at": dates.get(q), "matched": sorted(matched.get(q, ())), "dob": [], "height": [], "clubs": [],
                 "countries": set(), "positions": set(), "female": False} for q in qids}
    snaks: dict[tuple[str, str], list] = defaultdict(list)
    for r in facets["references"]:
        snaks[(_short(r["st"]), r["ref"])].append((_short(r["p"]), _short(r["v"]) if r["v"].startswith("http://www.wikidata.org/entity/") else r["v"]))
    classes: dict[str, set[str]] = defaultdict(set)
    for (st, _), pairs in snaks.items():
        c = reference_class(pairs)
        if c:
            classes[st].add(c)

    def statement(r: dict, value, precision=None) -> dict:
        st = _short(r["st"])
        return {"statement": st, "value": value, "rank": r["rank"].rsplit("#", 1)[-1], "precision": precision,
                "references": sorted(classes.get(st, ()), key=STRENGTH.index), "retrieved_at": dates.get(_short(r["i"]))}

    for r in facets["dob"]:
        # Date sans heure ni fuseau : les dix premiers caractères, jamais une conversion
        items[_short(r["i"])]["dob"].append(statement(r, r["v"][:10], int(r["precision"])))
    for r in facets["height"]:
        items[_short(r["i"])]["height"].append(statement(r, round(float(r["v"]) * 100, 1)))
    for r in facets["clubs"]:
        if not r["rank"].endswith("DeprecatedRank") and r["club"].startswith("http://www.wikidata.org/entity/"):
            items[_short(r["i"])]["clubs"].append({"club": _short(r["club"]), "start": _date(r.get("start")), "end": _date(r.get("end"))})
    for r in facets["countries"]:
        items[_short(r["i"])]["countries"] |= {r[k] for k in ("iso", "fifa") if r.get(k)}
    for r in facets["profile"]:
        it = items[_short(r["i"])]
        if r.get("position"):
            it["positions"].add(_short(r["position"]))
        it["female"] = it["female"] or _short(r.get("sex", "")) == FEMALE
    for it in items.values():
        it["countries"], it["positions"] = sorted(it["countries"]), sorted(it["positions"])
    return items


def _date(v: str | None) -> str | None:
    return v[:10] if v and re.match(r"\d{4}-\d{2}-\d{2}", v) else None


def _literals(names: list[str]) -> str:
    esc = lambda n: '"' + n.replace("\\", "\\\\").replace('"', '\\"') + '"'
    return " ".join(f"{esc(n)}@{lang}" for n in names for lang in LANGS)


def name_batches(names: list[str], budget: int = NAMES_URL_BUDGET) -> list[list[str]]:
    """Lots de noms dont les littéraux encodés tiennent dans le budget (un nom accentué pèse plus)."""
    out: list[list[str]] = []
    used = budget
    for n in sorted({n for n in names if n}):
        size = len(urllib.parse.quote(_literals([n])))
        if used + size > budget:
            out.append([])
            used = 0
        out[-1].append(n)
        used += size
    return out


class FactsReader:
    def __init__(self, adapter: WikidataAdapter, workers: int = WORKERS):
        self.http, self.workers = adapter.http, workers

    def _query(self, q: str) -> tuple[list[dict], str]:
        data, at = self.http.get_dated_json("sparql", {"query": q, "format": "json"})
        return [{k: v["value"] for k, v in b.items()} for b in data["results"]["bindings"]], at

    def _batches(self, values: list[str], size: int, make) -> list[tuple[list[str], list[dict], str]]:
        return self._run([values[i:i + size] for i in range(0, len(values), size)], make)

    def _run(self, parts: list[list[str]], make) -> list[tuple[list[str], list[dict], str]]:
        with ThreadPoolExecutor(self.workers) as pool:
            return [(p, *res) for p, res in zip(parts, pool.map(lambda p: self._query(make(p)), parts))]

    def find(self, names: list[str]) -> dict[str, set[str]]:
        """QID → noms demandés dont il porte exactement le libellé ou un alias ; footballeurs seulement."""
        out: dict[str, set[str]] = defaultdict(set)
        query = """SELECT DISTINCT ?item ?label WHERE { VALUES ?label { %s } { ?item rdfs:label ?label } UNION { ?item skos:altLabel ?label }
 ?item wdt:P106 wd:""" + FOOTBALLER + " . }"
        for _, rows, _ in self._run(name_batches(names), lambda p: query % _literals(p)):
            for r in rows:
                out[_short(r["item"])].add(r["label"])
        return out

    def items(self, matched: dict[str, set[str]]) -> dict[str, dict]:
        qids = sorted(matched)
        facets: dict[str, list[dict]] = {}
        dates: dict[str, str] = {}
        for name, query in _SPARQL.items():
            facets[name] = []
            for part, rows, at in self._batches(qids, ITEM_BATCH, lambda p, query=query: query % " ".join(f"wd:{q}" for q in p)):
                facets[name] += rows
                for q in part:
                    dates[q] = min(at, dates.get(q, at))
        return build_items(qids, facets, matched, dates)

    def clubs(self, qids: list[str]) -> dict[str, dict]:
        """Club → {labels, kinds} (libellés et alias, natures en anglais)."""
        langs = ", ".join(f'"{lang}"' for lang in LANGS)
        out = {q: {"labels": set(), "kinds": set()} for q in qids}
        for _, rows, _ in self._batches(sorted(qids), CLUB_BATCH, lambda p: _CLUBS % (" ".join(f"wd:{q}" for q in p), langs, langs)):
            for r in rows:
                key = "labels" if r.get("label") else "kinds"
                out[_short(r["i"])][key].add(r.get("label") or r.get("kind"))
        return out
