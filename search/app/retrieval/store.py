"""Keeps each workspace's chunks on disk. The search indexes are built from these files.

Layout: <data_dir>/indexes/<workspaceId>/chunks/<documentId>.json
"""

import json
import os
import tempfile
from dataclasses import asdict
from pathlib import Path

from app.ingest.models import Chunk


class ChunkStore:
    def __init__(self, data_dir: str | Path) -> None:
        self._root = Path(data_dir) / "indexes"

    def _path(self, workspace_id: str, document_id: str) -> Path:
        return self._root / workspace_id / "chunks" / f"{document_id}.json"

    def save(
        self, workspace_id: str, document_id: str, file_name: str, chunks: list[Chunk]
    ) -> None:
        """Adds or replaces a document. Readers never see a half-written file."""
        path = self._path(workspace_id, document_id)
        path.parent.mkdir(parents=True, exist_ok=True)
        content = {"fileName": file_name, "chunks": [asdict(chunk) for chunk in chunks]}
        handle, temp_name = tempfile.mkstemp(dir=path.parent, suffix=".tmp")
        try:
            with os.fdopen(handle, "w", encoding="utf-8") as file:
                json.dump(content, file, ensure_ascii=False)
            os.replace(temp_name, path)
        except BaseException:
            Path(temp_name).unlink(missing_ok=True)
            raise

    def delete(self, workspace_id: str, document_id: str) -> None:
        """Deleting a document that is not stored is not an error, so it is safe to retry."""
        self._path(workspace_id, document_id).unlink(missing_ok=True)

    def load(self, workspace_id: str) -> dict[str, list[Chunk]]:
        """All chunks of a workspace, by document id."""
        folder = self._root / workspace_id / "chunks"
        documents = {}
        for path in sorted(folder.glob("*.json")):
            content = json.loads(path.read_text(encoding="utf-8"))
            documents[path.stem] = [Chunk(**chunk) for chunk in content["chunks"]]
        return documents
