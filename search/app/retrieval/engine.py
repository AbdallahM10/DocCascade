"""Cascaded search over a workspace.

question -> BM25 -> router -> EARLY_EXIT: BM25 results
                           -> ESCALATE:   BM25 + dense, fused with RRF
"""

import hashlib
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Literal

import numpy as np

from app.ingest.models import Chunk
from app.retrieval.bm25 import BM25Index, Ranking
from app.retrieval.dense import DenseIndex, Encoder, split_for_embedding
from app.retrieval.fusion import fuse
from app.retrieval.router import Route, Telemetry, Thresholds, route
from app.retrieval.store import ChunkStore, StoredDocument, StoredVectors
from app.retrieval.text import chunk_title, query_tokens

Mode = Literal["auto", "fast", "full"]

# How many chunks each method passes to the fusion.
CANDIDATES = 100
MAX_CACHED_WORKSPACES = 20


@dataclass(frozen=True)
class Timings:
    """Milliseconds per stage. None means the stage did not run."""

    load_ms: float
    """Reading the index from disk. Close to zero once it is in memory."""
    bm25_ms: float
    dense_ms: float | None
    splade_ms: float | None
    fusion_ms: float | None
    total_search_ms: float
    """BM25, routing, dense and fusion together. Does not include `load_ms`."""


@dataclass(frozen=True)
class Result:
    chunk_id: str
    document_id: str
    score: float
    rank: int


@dataclass(frozen=True)
class SearchOutcome:
    route: Route
    telemetry: Telemetry | None
    """None when the workspace has no documents."""
    timings: Timings
    results: list[Result]


@dataclass(frozen=True)
class WorkspaceIndex:
    chunks: list[tuple[str, str]]
    """(chunk id, document id) by position."""
    bm25: BM25Index
    dense: DenseIndex


class SearchEngine:
    def __init__(self, store: ChunkStore, encoder: Encoder, thresholds: Thresholds) -> None:
        self._store = store
        self._encoder = encoder
        self._thresholds = thresholds
        # Most recently used last. None: the workspace has no documents.
        self._cache: OrderedDict[str, WorkspaceIndex | None] = OrderedDict()
        # Held while files change and while an index is built, so a search
        # never caches an index made from old files.
        self._lock = threading.Lock()

    def add_document(
        self, workspace_id: str, document_id: str, file_name: str, chunks: list[Chunk]
    ) -> None:
        """Adds or replaces a document. The index is rebuilt at the next search."""
        document = StoredDocument(document_id, file_name, chunks)
        # Embedding is the slow part, so it happens before taking the lock.
        self._vectors(workspace_id, document)
        with self._lock:
            self._store.save(workspace_id, document)
            self._cache.pop(workspace_id, None)

    def delete_document(self, workspace_id: str, document_id: str) -> None:
        with self._lock:
            self._store.delete(workspace_id, document_id)
            self._cache.pop(workspace_id, None)

    def search(self, workspace_id: str, query: str, top_k: int, mode: Mode) -> SearchOutcome:
        started = time.perf_counter()
        index = self.workspace_index(workspace_id)
        loaded = time.perf_counter()
        load_ms = _ms(started, loaded)
        if index is None:
            return SearchOutcome("ESCALATE", None, Timings(load_ms, 0, None, None, None, 0), [])

        tokens = query_tokens(query)
        ranking = index.bm25.search(tokens, CANDIDATES)
        chosen, telemetry = route(index.bm25, tokens, ranking, self._thresholds)
        if mode != "auto":
            chosen = "EARLY_EXIT" if mode == "fast" else "ESCALATE"
        bm25_done = finished = time.perf_counter()

        dense_ms = fusion_ms = None
        if chosen == "ESCALATE":
            dense = index.dense.search(self._encoder.encode([query])[0], CANDIDATES)
            dense_done = time.perf_counter()
            ranking = fuse([ranking, dense])
            finished = time.perf_counter()
            dense_ms, fusion_ms = _ms(bm25_done, dense_done), _ms(dense_done, finished)

        return SearchOutcome(
            route=chosen,
            telemetry=telemetry,
            timings=Timings(
                load_ms=load_ms,
                bm25_ms=_ms(loaded, bm25_done),
                dense_ms=dense_ms,
                splade_ms=None,
                fusion_ms=fusion_ms,
                total_search_ms=_ms(loaded, finished),
            ),
            results=self._results(index, ranking[:top_k]),
        )

    @staticmethod
    def _results(index: WorkspaceIndex, ranking: Ranking) -> list[Result]:
        return [
            Result(*index.chunks[position], score=score, rank=rank)
            for rank, (position, score) in enumerate(ranking, start=1)
        ]

    def workspace_index(self, workspace_id: str) -> WorkspaceIndex | None:
        """The index in memory, built from disk if needed. None: no documents."""
        with self._lock:
            if workspace_id not in self._cache:
                self._cache[workspace_id] = self._build(workspace_id)
                if len(self._cache) > MAX_CACHED_WORKSPACES:
                    self._cache.popitem(last=False)
            self._cache.move_to_end(workspace_id)
            return self._cache[workspace_id]

    def _build(self, workspace_id: str) -> WorkspaceIndex | None:
        documents = [d for d in self._store.load(workspace_id) if d.chunks]
        if not documents:
            return None
        titles, bodies, chunks, vectors, owners = [], [], [], [], []
        for document in documents:
            stored = self._vectors(workspace_id, document)
            vectors.append(stored.vectors)
            owners.append(stored.owners + len(chunks))
            for chunk in document.chunks:
                titles.append(chunk_title(document.file_name, chunk.heading))
                bodies.append(chunk.text)
                chunks.append((chunk.chunk_id, document.document_id))
        return WorkspaceIndex(
            chunks=chunks,
            bm25=BM25Index(titles, bodies),
            dense=DenseIndex(np.concatenate(vectors), np.concatenate(owners)),
        )

    def _vectors(self, workspace_id: str, document: StoredDocument) -> StoredVectors:
        """The document's embeddings, from disk if they are still valid."""
        texts, owners = [], []
        for position, chunk in enumerate(document.chunks):
            pieces = split_for_embedding(chunk_title(document.file_name, chunk.heading), chunk.text)
            texts.extend(pieces)
            owners.extend([position] * len(pieces))
        fingerprint = hashlib.sha256("\0".join([self._encoder.name, *texts]).encode()).hexdigest()

        stored = self._store.load_vectors(workspace_id, document.document_id, fingerprint)
        if stored is None:
            stored = StoredVectors(self._encoder.encode(texts), np.array(owners, dtype=np.int64))
            self._store.save_vectors(workspace_id, document.document_id, fingerprint, stored)
        return stored


def _ms(start: float, end: float) -> float:
    return round((end - start) * 1000, 3)
