"""
Transport HTTP commun des adaptateurs : délai, nouvelles tentatives avec attente exponentielle, 429 et
Retry-After, cache par la zone brute, suivi du quota quotidien.

Aucune clé ne passe par ce module : elle est lue par l'adaptateur dans l'environnement du serveur (ou ajoutée par le
proxy) et n'apparaît ni dans un message d'erreur, ni dans le manifeste, ni dans un journal. Sommeil, horloge et
transport sont injectés pour les tests (aucun test ne dépend de la date du jour ni du réseau).
"""

from __future__ import annotations

import datetime as dt
import json
import time
from dataclasses import dataclass, field
from typing import Callable

from .raw import RawZone, clean_params

HttpResponse = tuple[int, dict, bytes]
Transport = Callable[[str, dict, dict, float], HttpResponse]   # url, params, headers, timeout


class SourceError(RuntimeError):
    def __init__(self, message: str, status: int | None = None, code: str | None = None):
        super().__init__(message)
        self.status, self.code = status, code


class QuotaExhausted(SourceError):
    pass


def requests_transport(url: str, params: dict, headers: dict, timeout: float) -> HttpResponse:
    import requests

    r = requests.get(url, params=params, headers=headers, timeout=timeout)
    return r.status_code, {k.lower(): v for k, v in r.headers.items()}, r.content


@dataclass
class DailyQuota:
    """Compteur des appels du jour (UTC). Alerte à `warn` × limite, arrêt à `stop` × limite."""

    limit: int | None
    warn: float = 0.8
    stop: float = 0.95
    day: str = ""
    used: int = 0
    alerts: list[str] = field(default_factory=list)

    def charge(self, now: dt.datetime) -> None:
        today = now.strftime("%Y-%m-%d")
        if today != self.day:
            self.day, self.used = today, 0
        if self.limit and self.used >= self.limit * self.stop:
            raise QuotaExhausted(f"quota du jour presque épuisé : {self.used}/{self.limit} appels", 429, "QUOTA_GUARD")
        self.used += 1
        if self.limit and self.used == int(self.limit * self.warn):
            self.alerts.append(f"{today} : {self.used}/{self.limit} appels ({self.warn:.0%})")


def _retry_after(headers: dict) -> float | None:
    v = headers.get("retry-after")
    try:
        return max(0.0, float(v)) if v is not None else None
    except ValueError:
        return None


class Fetcher:
    def __init__(self, source: str, base_url: str, *, headers: dict | None = None, transport: Transport = requests_transport,
                 raw: RawZone | None = None, quota: DailyQuota | None = None, terms_version: str | None = None,
                 api_version: str | None = None, timeout: float = 30.0, max_attempts: int = 5, backoff: float = 1.0,
                 backoff_cap: float = 60.0, sleep: Callable[[float], None] = time.sleep,
                 now: Callable[[], dt.datetime] = lambda: dt.datetime.now(dt.timezone.utc), cache_ttl: float | None = None):
        self.source, self.base_url = source, base_url.rstrip("/")
        self._headers = dict(headers or {})
        self.transport, self.raw, self.quota = transport, raw, quota or DailyQuota(None)
        self.terms_version, self.api_version = terms_version, api_version
        self.timeout, self.max_attempts, self.backoff, self.backoff_cap = timeout, max_attempts, backoff, backoff_cap
        self.sleep, self.now, self.cache_ttl = sleep, now, cache_ttl
        self.stats = {"calls": 0, "cache_hits": 0, "http_429": 0, "retries": 0, "errors": 0}

    def _cached(self, endpoint: str, params: dict) -> tuple[bytes, str] | None:
        if self.raw is None or self.cache_ttl is None:
            return None
        rec = self.raw.latest(self.source, endpoint, params)
        if rec is None:
            return None
        age = (self.now() - dt.datetime.fromisoformat(rec.retrieved_at)).total_seconds()
        return (self.raw.get(rec), rec.retrieved_at) if age <= self.cache_ttl else None

    def get_bytes(self, endpoint: str, params: dict | None = None) -> bytes:
        return self._get(endpoint, params)[0]

    def _get(self, endpoint: str, params: dict | None = None) -> tuple[bytes, str]:
        """(contenu, date d'extraction) ; une réponse servie par la zone brute garde sa propre date."""
        params = dict(params or {})
        hit = self._cached(endpoint, params)
        if hit is not None:
            self.stats["cache_hits"] += 1
            return hit
        url = f"{self.base_url}/{endpoint.lstrip('/')}"
        last: SourceError | None = None
        for attempt in range(self.max_attempts):
            self.quota.charge(self.now())
            self.stats["calls"] += 1
            try:
                status, headers, body = self.transport(url, params, self._headers, self.timeout)
            except Exception as exc:  # réseau, délai : nouvelle tentative
                last = SourceError(f"{self.source} {endpoint} : {type(exc).__name__}")
                status, headers, body = None, {}, b""
            if status == 200:
                at = self.now().isoformat()
                if self.raw is not None:
                    self.raw.put(self.source, endpoint, params, body, retrieved_at=at,
                                 api_version=self.api_version, terms_version=self.terms_version)
                return body, at
            if status is not None:
                code = _error_code(body)
                last = SourceError(f"{self.source} {endpoint} {_brief(params)} : HTTP {status} {code or ''}".strip(), status, code)
                if status == 429:
                    self.stats["http_429"] += 1
                elif status < 500:
                    self.stats["errors"] += 1
                    raise last
            if attempt + 1 < self.max_attempts:
                self.stats["retries"] += 1
                wait = _retry_after(headers) if status == 429 else None
                self.sleep(min(self.backoff_cap, wait if wait is not None else self.backoff * 2 ** attempt))
        self.stats["errors"] += 1
        raise last or SourceError(f"{self.source} {endpoint} : échec")

    def get_json(self, endpoint: str, params: dict | None = None):
        return json.loads(self.get_bytes(endpoint, params))

    def get_dated_json(self, endpoint: str, params: dict | None = None) -> tuple[object, str]:
        body, at = self._get(endpoint, params)
        return json.loads(body), at


def _brief(params: dict) -> dict:
    """Paramètres d'un message d'erreur : une requête longue porte des noms de joueurs, seule sa longueur est dite."""
    return {k: v if len(str(v)) <= 60 else f"… ({len(str(v))} caractères)" for k, v in clean_params(params).items()}


def _error_code(body: bytes) -> str | None:
    try:
        err = json.loads(body).get("error")
        return err.get("code") if isinstance(err, dict) else None
    except Exception:
        return None
