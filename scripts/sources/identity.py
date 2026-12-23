"""
Table d'identités : identifiant Tessera ↔ identifiant d'une source externe, avec score, confiance et revue des
collisions. Les identifiants Tessera ne changent jamais ; une source externe ne fait qu'y être rattachée.

  IdentityLink {entity, tessera_id, source, external_id, score, confidence, evidence, status}
  confidence : high (score ≥ 0,90), medium (≥ 0,75), low (sinon)
  status     : accepted (high, sans collision), review (medium, ou collision), rejected (low)

Collision : deux identifiants Tessera pour un même identifiant externe, ou l'inverse. Tous les liens concernés
passent en revue : rien n'est accepté automatiquement.
"""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from difflib import SequenceMatcher

HIGH, MEDIUM = 0.90, 0.75
# Lettres sans décomposition Unicode : sans cette table, NFKD puis ASCII les supprime (« Børge » → « brge »)
SPECIAL_LETTERS = str.maketrans({"ø": "o", "Ø": "O", "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE", "ß": "ss", "ł": "l", "Ł": "L",
                                 "đ": "d", "Đ": "D", "ð": "d", "Ð": "D", "þ": "th", "Þ": "Th", "ı": "i", "ə": "a", "Ə": "A"})
# PitchAPI sert des codes FIFA, Wikidata des codes ISO 3166-1 alpha-3 (et FIFA quand il les connaît) ; seuls ceux qui diffèrent
FIFA_TO_ISO = {
    "ALG": "DZA", "ANG": "AGO", "ANT": "ATG", "ARU": "ABW", "ASA": "ASM", "BAH": "BHS", "BAN": "BGD", "BER": "BMU", "BHU": "BTN",
    "BOT": "BWA", "BRU": "BRN", "BUL": "BGR", "CAM": "KHM", "CAY": "CYM", "CGO": "COG", "CHA": "TCD", "CHI": "CHL", "CRC": "CRI",
    "CRO": "HRV", "CTA": "CAF", "DEN": "DNK", "EQG": "GNQ", "FIJ": "FJI", "GAM": "GMB", "GER": "DEU", "GRE": "GRC", "GRN": "GRD",
    "GUA": "GTM", "GUI": "GIN", "HAI": "HTI", "HON": "HND", "INA": "IDN", "IRI": "IRN", "KSA": "SAU", "KUW": "KWT", "KVX": "XKX",
    "LES": "LSO", "LIB": "LBN", "MAD": "MDG", "MAS": "MYS", "MGL": "MNG", "MRI": "MUS", "MTN": "MRT", "MYA": "MMR", "NCA": "NIC",
    "NED": "NLD", "NEP": "NPL", "NIG": "NER", "OMA": "OMN", "PAR": "PRY", "PHI": "PHL", "PLE": "PSE", "POR": "PRT", "PUR": "PRI",
    "RSA": "ZAF", "SAM": "WSM", "SEY": "SYC", "SIN": "SGP", "SKN": "KNA", "SLO": "SVN", "SOL": "SLB", "SRI": "LKA", "SUD": "SDN",
    "SUI": "CHE", "TAH": "PYF", "TAN": "TZA", "TOG": "TGO", "TPE": "TWN", "TRI": "TTO", "UAE": "ARE", "URU": "URY", "VAN": "VUT",
    "VIE": "VNM", "VIN": "VCT", "ZAM": "ZMB", "ZIM": "ZWE",
}
UK_NATIONS = {"ENG", "SCO", "WAL", "NIR"}  # citoyenneté britannique chez Wikidata
CLUB_TOKENS = {"fc", "afc", "cf", "sc", "ac", "as", "ssc", "sv", "fk", "cd", "ud", "rc", "club", "de", "calcio", "the"}


def normalize(name: str | None, *, club: bool = False) -> str:
    if not name:
        return ""
    s = unicodedata.normalize("NFKD", name.translate(SPECIAL_LETTERS)).encode("ascii", "ignore").decode().lower()
    s = re.sub(r"[^a-z0-9 ]+", " ", s.replace("&", " and "))
    tokens = [t for t in s.split() if not (club and t in CLUB_TOKENS)]
    return " ".join(tokens)


def country_codes(code: str | None) -> set[str]:
    """Codes équivalents d'un pays : FIFA, ISO alpha-3, et GBR pour les nations britanniques."""
    if not code:
        return set()
    return {code, FIFA_TO_ISO.get(code, code)} | ({"GBR"} if code in UK_NATIONS else set())


def name_score(a: str | None, b: str | None, *, club: bool = False) -> float:
    na, nb = normalize(a, club=club), normalize(b, club=club)
    if not na or not nb:
        return 0.0
    if na == nb:
        return 1.0
    ratio = SequenceMatcher(None, na, nb).ratio()
    ta, tb = set(na.split()), set(nb.split())
    overlap = len(ta & tb) / min(len(ta), len(tb))
    # « Arsenal » / « Arsenal London » : inclusion d'un nom dans l'autre
    return round(max(ratio, 0.92 * overlap), 3)


def confidence(score: float) -> str:
    return "high" if score >= HIGH else "medium" if score >= MEDIUM else "low"


@dataclass
class IdentityLink:
    entity: str
    tessera_id: str
    source: str
    external_id: str
    score: float
    evidence: list[str] = field(default_factory=list)
    confidence: str = ""
    status: str = ""

    def __post_init__(self):
        self.confidence = self.confidence or confidence(self.score)


class IdentityMap:
    def __init__(self):
        self.links: list[IdentityLink] = []

    def add(self, link: IdentityLink) -> None:
        self.links.append(link)

    def resolve(self) -> "IdentityMap":
        """Statuts : collisions et confiance moyenne en revue, faible rejetée."""
        by_ext = defaultdict(set)
        by_tid = defaultdict(set)
        for ln in self.links:
            if ln.confidence != "low":
                by_ext[(ln.entity, ln.source, ln.external_id)].add(ln.tessera_id)
                by_tid[(ln.entity, ln.source, ln.tessera_id)].add(ln.external_id)
        for ln in self.links:
            collision = len(by_ext[(ln.entity, ln.source, ln.external_id)]) > 1 or len(by_tid[(ln.entity, ln.source, ln.tessera_id)]) > 1
            if ln.confidence == "low":
                ln.status = "rejected"
            elif collision:
                ln.status = "review"
                if "collision" not in ln.evidence:
                    ln.evidence.append("collision")
            else:
                ln.status = "accepted" if ln.confidence == "high" else "review"
        return self

    def accepted(self, entity: str, source: str) -> dict[str, str]:
        """tessera_id → external_id des seuls liens acceptés."""
        return {ln.tessera_id: ln.external_id for ln in self.links if ln.entity == entity and ln.source == source and ln.status == "accepted"}

    def summary(self) -> dict:
        c = Counter((ln.entity, ln.source, ln.status) for ln in self.links)
        return {f"{e}/{s}/{st}": n for (e, s, st), n in sorted(c.items())}


def map_teams_by_fixtures(tessera_matches: list[dict], external_matches: list[dict], source: str) -> IdentityMap:
    """Clubs rattachés par vote sur les matchs du même jour (même domicile et extérieur), départagés par le nom.

    tessera_matches : {date, home_team_id, home_team, away_team_id, away_team}
    external_matches : {date, home, away} (noms de la source)
    """
    by_day = defaultdict(list)
    for m in tessera_matches:
        by_day[m["date"]].append(m)
    votes: dict[str, Counter] = defaultdict(Counter)
    names: dict[str, str] = {}
    for e in external_matches:
        for m in by_day.get(e["date"], []):
            s_home = name_score(m["home_team"], e["home"], club=True)
            s_away = name_score(m["away_team"], e["away"], club=True)
            # Un match du même jour dont un club au moins se reconnaît : les deux reçoivent une voix
            if max(s_home, s_away) >= MEDIUM:
                votes[e["home"]][m["home_team_id"]] += 1
                votes[e["away"]][m["away_team_id"]] += 1
                names[m["home_team_id"]], names[m["away_team_id"]] = m["home_team"], m["away_team"]
    imap = IdentityMap()
    for ext, counter in votes.items():
        (tid, n), *rest = counter.most_common()
        total = sum(counter.values())
        share = n / total
        score = round(0.7 * share + 0.3 * name_score(names[tid], ext, club=True), 3)
        imap.add(IdentityLink("team", tid, source, ext, score, [f"fixtures {n}/{total}"]))
    return imap.resolve()
