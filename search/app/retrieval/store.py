"""Keeps each workspace's chunks and embeddings on disk.

Layout: <data_dir>/indexes/<workspaceId>/chunks/<documentId>.json
                                        /vectors/<documentId>.npz

The chunks are the source of truth. The vectors are a cache: slow to compute, but they can
always be made again from the chunks.
"""

import json
import os
import tempfile
from collections.abc import Callable
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import BinaryIO

import numpy as np

from app.ingest.models import Chunk


@dataclass(frozen=True)
class StoredDocument:
    document_id: str
    file_name: str
    chunks: list[Chunk]


@dataclass(frozen=True)
class StoredVectors:
    vectors: np.ndarray
    owners: np.ndarray
    """For each vector, the index of its chunk within the document."""


class ChunkStore:
    def __init__(self, data_dir: str | Path) -> None:
        self._root = Path(data_dir) / "indexes"

    def _chunks_path(self, workspace_id: str, document_id: str) -> Path:
        return self._root / workspace_id / "chunks" / f"{document_id}.json"

    def _vectors_path(self, workspace_id: str, document_id: str) -> Path:
        return self._root / workspace_id / "vectors" / f"{document_id}.npz"

    def save(self, workspace_id: str, document: StoredDocument) -> None:
        """Adds or replaces a document."""
        content = {"fileName": document.file_name, "chunks": [asdict(c) for c in document.chunks]}
        data = json.dumps(content, ensure_ascii=False).encode()
        path = self._chunks_path(workspace_id, document.document_id)
        _write_atomically(path, lambda file: file.write(data))

    def load(self, workspace_id: str) -> list[StoredDocument]:
        documents = []
        for path in sorted((self._root / workspace_id / "chunks").glob("*.json")):
            content = json.loads(path.read_text(encoding="utf-8"))
            chunks = [Chunk(**chunk) for chunk in content["chunks"]]
            documents.append(StoredDocument(path.stem, content["fileName"], chunks))
        return documents

    def save_vectors(
        self, workspace_id: str, document_id: str, fingerprint: str, stored: StoredVectors
    ) -> None:
        _write_atomically(
            self._vectors_path(workspace_id, document_id),
            lambda file: np.savez(
                file, vectors=stored.vectors, owners=stored.owners, fingerprint=fingerprint
            ),
        )

    def load_vectors(
        self, workspace_id: str, document_id: str, fingerprint: str
    ) -> StoredVectors | None:
        """None if there are none, or if they were made from another text or model."""
        path = self._vectors_path(workspace_id, document_id)
        if not path.exists():
            return None
        with np.load(path) as data:
            if str(data["fingerprint"]) != fingerprint:
                return None
            return StoredVectors(data["vectors"], data["owners"])

    def delete(self, workspace_id: str, document_id: str) -> None:
        """Deleting a document that is not stored is not an error, so it is safe to retry."""
        self._chunks_path(workspace_id, document_id).unlink(missing_ok=True)
        self._vectors_path(workspace_id, document_id).unlink(missing_ok=True)


def _write_atomically(path: Path, write: Callable[[BinaryIO], object]) -> None:
    """Writes to a temporary file and renames it, so nobody reads a half-written file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temp_name = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
    try:
        with os.fdopen(handle, "wb") as file:
            write(file)
        os.replace(temp_name, path)
    except BaseException:
        Path(temp_name).unlink(missing_ok=True)
        raise
