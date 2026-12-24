"""Search quality and speed measures."""

import statistics
from collections.abc import Sequence


def first_relevant_rank(ranking: Sequence[str], relevant: set[str]) -> int | None:
    """Position (from 1) of the first chunk that contains the answer."""
    return next((rank for rank, chunk in enumerate(ranking, start=1) if chunk in relevant), None)


def recall_at(ranks: Sequence[int | None], k: int) -> float:
    """Share of questions with an answer among the first k chunks (also called hit rate)."""
    return sum(rank is not None and rank <= k for rank in ranks) / len(ranks)


def mrr_at(ranks: Sequence[int | None], k: int) -> float:
    """Mean of 1/rank: 1.0 if the answer is always first, 0.5 if always second."""
    return sum(1 / rank for rank in ranks if rank is not None and rank <= k) / len(ranks)


def percentile(values: Sequence[float], percent: int) -> float:
    """Nearest-rank percentile: always one of the measured values."""
    ordered = sorted(values)
    return ordered[max(0, -(-len(ordered) * percent // 100) - 1)]


def summarize_times(values: Sequence[float]) -> dict[str, float]:
    return {
        "meanMs": round(statistics.fmean(values), 2),
        "medianMs": round(statistics.median(values), 2),
        "p90Ms": round(percentile(values, 90), 2),
    }
