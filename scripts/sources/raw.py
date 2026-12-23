"""
Zone brute versionnée : chaque réponse d'une source est gardée telle quelle, une fois.

  .cache/sources/raw/<source>/<terms_version>/<sha256>.json.gz     contenu exact (gzip)
  .cache/sources/raw/<source>/manifest.jsonl                       une ligne par lecture

Ligne du manifeste : source, endpoint, params (jamais de clé), sha256, bytes, retrieved_at, api_version,
source_terms_version, status. Un contenu déjà présent (même empreinte) n'est pas réécrit : la zone est
immuable et rejouable. Le répertoire est sous .cache/ (ignoré par Git) : rien n'est publié.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import threading
from dataclasses import asdict, dataclass
from pathlib import Path

from .registry import ROOT

DEFAULT_ROOT = ROOT / ".cache" / "sources" / "raw"
SECRET_PARAMS = {"apikey", "api_key", "key", "token", "x-api-key"}


@dataclass(frozen=True)
class RawRecord:
    source: str
    endpoint: str
    params: dict
    sha256: str
    bytes: int
    retrieved_at: str
    api_version: str | None
    source_terms_version: str | None
    status: int


def clean_params(params: dict | None) -> dict:
    return {k: v for k, v in sorted((params or {}).items()) if k.lower() not in SECRET_PARAMS}


class RawZone:
    def __init__(self, root: Path = DEFAULT_ROOT):
        self.root = Path(root)
        self._lock = threading.Lock()
        self._index: dict[str, tuple[int, dict]] = {}   # source → (taille du manifeste lue, dernière lecture par requête)

    def _blob(self, source: str, terms: str | None, sha: str) -> Path:
        return self.root / source / (terms or "unversioned") / f"{sha}.json.gz"

    def put(self, source: str, endpoint: str, params: dict | None, payload: bytes, *, retrieved_at: str,
            api_version: str | None, terms_version: str | None, status: int = 200) -> RawRecord:
        sha = hashlib.sha256(payload).hexdigest()
        rec = RawRecord(source, endpoint, clean_params(params), sha, len(payload), retrieved_at, api_version, terms_version, status)
        with self._lock:
            blob = self._blob(source, terms_version, sha)
            if not blob.exists():
                blob.parent.mkdir(parents=True, exist_ok=True)
                tmp = blob.with_suffix(".tmp")
                tmp.write_bytes(gzip.compress(payload, mtime=0))
                tmp.replace(blob)
            manifest = self.root / source / "manifest.jsonl"
            manifest.parent.mkdir(parents=True, exist_ok=True)
            index = self._load_index(source)
            with manifest.open("a", encoding="utf-8") as f:
                f.write(json.dumps(asdict(rec), ensure_ascii=False, sort_keys=True) + "\n")
            self._remember(index, rec)
            self._index[source] = (manifest.stat().st_size, index)
        return rec

    def get(self, rec: RawRecord) -> bytes:
        data = gzip.decompress(self._blob(rec.source, rec.source_terms_version, rec.sha256).read_bytes())
        if hashlib.sha256(data).hexdigest() != rec.sha256:
            raise ValueError(f"zone brute corrompue : {rec.sha256}")
        return data

    def records(self, source: str) -> list[RawRecord]:
        manifest = self.root / source / "manifest.jsonl"
        if not manifest.exists():
            return []
        return [RawRecord(**json.loads(line)) for line in manifest.read_text(encoding="utf-8").splitlines() if line.strip()]

    def latest(self, source: str, endpoint: str, params: dict | None = None) -> RawRecord | None:
        with self._lock:
            return self._load_index(source).get(self._key(endpoint, clean_params(params)))

    @staticmethod
    def _key(endpoint: str, params: dict) -> tuple[str, str]:
        return endpoint, json.dumps(params, sort_keys=True)

    def _remember(self, index: dict, rec: RawRecord) -> None:
        key = self._key(rec.endpoint, rec.params)
        if rec.status == 200 and (key not in index or rec.retrieved_at >= index[key].retrieved_at):
            index[key] = rec

    def _load_index(self, source: str) -> dict:
        """Dernière lecture par requête ; relu seulement si le manifeste a changé (des milliers de lectures par passage)."""
        manifest = self.root / source / "manifest.jsonl"
        size = manifest.stat().st_size if manifest.exists() else 0
        if self._index.get(source, (-1, None))[0] != size:
            index: dict = {}
            for rec in self.records(source):
                self._remember(index, rec)
            self._index[source] = (size, index)
        return self._index[source][1]
