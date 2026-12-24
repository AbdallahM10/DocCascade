"""Tier 1: fast keyword search.

Adapted from the Cascaded Blended RAG research code (src/indexed_bm25.py): the score of every
term in every chunk is computed once when the index is built, so a query only adds numbers up.

Changes from the research version:
- Lucene's IDF, which is always positive. The original (rank_bm25) IDF is zero or negative for
  words found in half of the chunks or more, which breaks search in small workspaces.
- The weaker field adds a small part of its score (Elasticsearch calls this `tie_breaker`).
  All chunks of a file share its title, so title matches alone would leave them tied.
"""

import math
from collections import Counter
from collections.abc import Sequence

import numpy as np

from app.retrieval.text import tokenize

K1 = 1.5
B = 0.75
TIE_BREAKER = 0.3

Ranking = list[tuple[int, float]]
"""(chunk position in the index, score), best first."""


def inverse_document_frequency(total: int, containing: int) -> float:
    return math.log(1 + (total - containing + 0.5) / (containing + 0.5))


class _Field:
    """Precomputed BM25 scores for one field: term -> (chunk positions, scores)."""

    def __init__(self, texts: Sequence[str]) -> None:
        self.size = len(texts)
        counts = [Counter(tokenize(text)) for text in texts]
        lengths = np.array([sum(c.values()) for c in counts], dtype=np.float64)
        length_norm = K1 * (1 - B + B * lengths / (lengths.mean() or 1.0))

        grouped: dict[str, list[tuple[int, int]]] = {}
        for position, count in enumerate(counts):
            for term, frequency in count.items():
                grouped.setdefault(term, []).append((position, frequency))

        self.postings: dict[str, tuple[np.ndarray, np.ndarray]] = {}
        for term, entries in grouped.items():
            positions = np.array([p for p, _ in entries], dtype=np.int64)
            tf = np.array([f for _, f in entries], dtype=np.float64)
            idf = inverse_document_frequency(self.size, len(entries))
            self.postings[term] = (positions, idf * tf * (K1 + 1) / (tf + length_norm[positions]))

    def score(self, tokens: Sequence[str]) -> np.ndarray:
        scores = np.zeros(self.size)
        for token in tokens:
            if token in self.postings:
                positions, weights = self.postings[token]
                scores[positions] += weights
        return scores


class BM25Index:
    def __init__(self, titles: Sequence[str], bodies: Sequence[str]) -> None:
        self.size = len(bodies)
        self._title = _Field(titles)
        self._body = _Field(bodies)

    def search(self, tokens: Sequence[str], top_k: int) -> Ranking:
        """Best chunks containing at least one query word. Ties keep document order."""
        title, body = self._title.score(tokens), self._body.score(tokens)
        scores = np.maximum(title, body) + TIE_BREAKER * np.minimum(title, body)
        order = np.argsort(-scores, kind="stable")[:top_k]
        return [(int(i), float(scores[i])) for i in order if scores[i] > 0]

    def idf(self, term: str) -> float:
        """How rare a word is in the chunk texts. Words that never appear score highest."""
        containing = len(self._body.postings[term][0]) if term in self._body.postings else 0
        return inverse_document_frequency(self.size, containing)

    def body_contains(self, position: int, term: str) -> bool:
        return term in self._body.postings and position in self._body.postings[term][0]
