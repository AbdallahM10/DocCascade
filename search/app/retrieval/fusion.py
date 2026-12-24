"""Reciprocal Rank Fusion: merges rankings whose scores cannot be compared.

From the Cascaded Blended RAG research code (experiments/04_baseline_blended_rag.py).
"""

from collections import defaultdict
from collections.abc import Sequence

from app.retrieval.bm25 import Ranking

RRF_K = 60


def rrf_score(rank: int, k: int = RRF_K) -> float:
    return 1.0 / (k + rank)


def fuse(rankings: Sequence[Ranking]) -> Ranking:
    """Only ranks count, not scores. Chunks ranked well by several methods come first."""
    scores: defaultdict[int, float] = defaultdict(float)
    for ranking in rankings:
        for rank, (position, _) in enumerate(ranking, start=1):
            scores[position] += rrf_score(rank)
    return sorted(scores.items(), key=lambda item: item[1], reverse=True)
