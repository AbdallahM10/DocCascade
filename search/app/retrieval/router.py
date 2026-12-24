"""The router: is the fast BM25 result good enough, or is the full search needed?

Adapted from the Cascaded Blended RAG research code (src/cascaded_router.py), its rule-based
router. Change: an early exit also needs `coverage`. The best chunk must contain most of the
question's words, weighted by how rare they are. A missing important word often means the
document uses a synonym, which only the search by meaning can find. A wrong early exit can
hide the answer, while a needless full search only costs some milliseconds.
"""

from dataclasses import dataclass
from typing import Literal

from app.retrieval.bm25 import BM25Index, Ranking

Route = Literal["EARLY_EXIT", "ESCALATE"]


@dataclass(frozen=True)
class Thresholds:
    high: float
    """A top score this high is enough."""
    gap: float
    """Or: the top score leads the second by this much..."""
    idf: float
    """...and the question has a word at least this rare."""
    coverage: float
    """Always needed: the share of the question found in the top chunk (0 to 1)."""


@dataclass(frozen=True)
class Telemetry:
    """What the router saw. Logged with every query."""

    s1: float
    s2: float
    gap: float
    max_idf: float
    coverage: float
    decision: str


def decide(s1: float, gap: float, max_idf: float, coverage: float, thresholds: Thresholds) -> str:
    """The rule itself. Separate from `route` so the calibration can try many thresholds."""
    if coverage < thresholds.coverage:
        return "escalate_low_coverage"
    if s1 >= thresholds.high:
        return "early_exit_high_score"
    if gap >= thresholds.gap and max_idf >= thresholds.idf:
        return "early_exit_clear_winner"
    return "escalate_unclear"


def route(
    index: BM25Index, tokens: list[str], ranking: Ranking, thresholds: Thresholds
) -> tuple[Route, Telemetry]:
    idf = {term: index.idf(term) for term in tokens}
    max_idf = max(idf.values(), default=0.0)
    if not ranking:
        return "ESCALATE", Telemetry(0.0, 0.0, 0.0, round(max_idf, 3), 0.0, "escalate_no_match")

    top, s1 = ranking[0]
    s2 = ranking[1][1] if len(ranking) > 1 else 0.0
    gap = s1 - s2
    found = sum(weight for term, weight in idf.items() if index.body_contains(top, term))
    coverage = found / sum(idf.values())

    decision = decide(s1, gap, max_idf, coverage, thresholds)
    telemetry = Telemetry(
        *(round(value, 3) for value in (s1, s2, gap, max_idf, coverage)), decision=decision
    )
    return ("EARLY_EXIT" if decision.startswith("early_exit") else "ESCALATE"), telemetry
