"""Search by meaning: MiniLM embeddings compared with FAISS.

Adapted from the Cascaded Blended RAG research code (src/dense_retriever.py): same model and
revision, normalized embeddings and exact inner-product search (cosine similarity).

Change from the research version: MiniLM reads at most 256 word pieces (about 200 words) and
silently ignores the rest. Our chunks are longer, so each one is embedded in up to three
pieces, and a chunk scores as well as its best piece.
"""

import math
import threading
from collections.abc import Sequence
from typing import Protocol

import faiss
import numpy as np

from app.ingest.chunk import MAX_WORDS
from app.retrieval.bm25 import Ranking

MODEL_NAME = "sentence-transformers/all-MiniLM-L6-v2"
MODEL_REVISION = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"

PIECE_WORDS = 150
PIECE_OVERLAP = 20
MAX_PIECES = math.ceil(MAX_WORDS / PIECE_WORDS)
# Small, because a question may have to wait for the batch that is running.
BATCH_SIZE = 8


class Encoder(Protocol):
    """Turns texts into normalized vectors. Tests use a small fake."""

    name: str

    def encode(self, texts: Sequence[str]) -> np.ndarray: ...


class FairLock:
    """A lock where nobody waits twice.

    With a plain `Lock`, a loop that releases it and takes it again at once usually wins, so a
    question had to wait until a whole document was embedded. Here the next in line holds
    `_turn` while it waits, and the loop must queue behind it.
    """

    def __init__(self) -> None:
        self._turn = threading.Lock()
        self._lock = threading.Lock()

    def __enter__(self) -> None:
        with self._turn:
            self._lock.acquire()

    def __exit__(self, *_: object) -> None:
        self._lock.release()


class MiniLMEncoder:
    name = f"{MODEL_NAME}@{MODEL_REVISION}"

    def __init__(self) -> None:
        # Imported here because loading PyTorch takes seconds and most tests do not need it.
        from sentence_transformers import SentenceTransformer

        self._model = SentenceTransformer(MODEL_NAME, revision=MODEL_REVISION, device="cpu")
        # The tokenizer is not thread-safe. The lock is taken per batch, so a question
        # does not have to wait until a whole document is embedded.
        self._lock = FairLock()

    def encode(self, texts: Sequence[str]) -> np.ndarray:
        batches = []
        for start in range(0, len(texts), BATCH_SIZE):
            with self._lock:
                batches.append(
                    self._model.encode(
                        list(texts[start : start + BATCH_SIZE]),
                        normalize_embeddings=True,
                        show_progress_bar=False,
                    )
                )
        return np.concatenate(batches).astype(np.float32)


def split_for_embedding(title: str, body: str) -> list[str]:
    """Pieces short enough for the model. Each one starts with the title for context."""
    words = body.split()
    pieces = max(1, math.ceil(len(words) / PIECE_WORDS))
    size = math.ceil(len(words) / pieces) if words else 0
    return [
        f"{title} {' '.join(words[max(0, i * size - PIECE_OVERLAP) : (i + 1) * size])}".strip()
        for i in range(pieces)
    ]


class DenseIndex:
    def __init__(self, vectors: np.ndarray, owners: np.ndarray) -> None:
        """`owners[i]` is the chunk position that vector `i` belongs to."""
        self._owners = owners
        self._index = faiss.IndexFlatIP(vectors.shape[1])
        self._index.add(vectors)

    def search(self, query_vector: np.ndarray, top_k: int) -> Ranking:
        # Enough vectors to find top_k different chunks even if all their pieces match.
        count = min(self._index.ntotal, top_k * MAX_PIECES)
        scores, rows = self._index.search(query_vector.reshape(1, -1), count)
        best: dict[int, float] = {}
        for score, row in zip(scores[0], rows[0], strict=True):
            best.setdefault(int(self._owners[row]), float(score))
        return list(best.items())[:top_k]
