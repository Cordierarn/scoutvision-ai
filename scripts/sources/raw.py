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

    def _blob(self, source: str, terms: str | None, sha: str) -> Path:
        return self.root / source / (terms or "unversioned") / f"{sha}.json.gz"

    def put(self, source: str, endpoint: str, params: dict | None, payload: bytes, *, retrieved_at: str,
            api_version: str | None, terms_version: str | None, status: int = 200) -> RawRecord:
        sha = hashlib.sha256(payload).hexdigest()
        blob = self._blob(source, terms_version, sha)
        if not blob.exists():
            blob.parent.mkdir(parents=True, exist_ok=True)
            tmp = blob.with_suffix(".tmp")
            tmp.write_bytes(gzip.compress(payload, mtime=0))
            tmp.replace(blob)
        rec = RawRecord(source, endpoint, clean_params(params), sha, len(payload), retrieved_at, api_version, terms_version, status)
        manifest = self.root / source / "manifest.jsonl"
        manifest.parent.mkdir(parents=True, exist_ok=True)
        with manifest.open("a", encoding="utf-8") as f:
            f.write(json.dumps(asdict(rec), ensure_ascii=False, sort_keys=True) + "\n")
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
        want = clean_params(params)
        hits = [r for r in self.records(source) if r.endpoint == endpoint and r.params == want and r.status == 200]
        return max(hits, key=lambda r: r.retrieved_at) if hits else None
