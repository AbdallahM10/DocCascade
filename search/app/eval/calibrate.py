"""Chooses the router's thresholds on the `tune` questions.

    python -m app.eval.calibrate

Rule: take the fast route as often as possible, while the cascade finds the answers at least as
well as always running the full search (Recall@5 and MRR@10). If several thresholds do equally
well, keep the strictest: a wrong early exit can hide an answer, a needless full search only
costs milliseconds.
"""

import itertools
from dataclasses import dataclass

from app.config import get_settings
from app.eval.metrics import mrr_at, recall_at
from app.eval.runner import DEPTH, Evaluation, Run
from app.eval.testset import load_testset
from app.retrieval.router import Thresholds, decide

GRID = {
    "high": [float(value) for value in range(10, 61, 2)],
    "gap": [float(value) for value in range(1, 13)],
    "idf": [2.5, 3.0, 3.5, 4.0, 4.5, 5.0, 5.5, 6.0],
    "coverage": [0.5, 0.6, 0.7, 0.8, 0.9, 1.0],
}


@dataclass(frozen=True)
class Outcome:
    thresholds: Thresholds
    fast_share: float
    recall: float
    mrr: float


def simulate(thresholds: Thresholds, fast: list[Run], full: list[Run]) -> Outcome:
    """What the cascade would have done. Needs no new search: both routes were already run."""
    ranks = []
    exits = 0
    for fast_run, full_run in zip(fast, full, strict=True):
        seen = fast_run.telemetry
        assert seen is not None
        decision = decide(seen.s1, seen.gap, seen.max_idf, seen.coverage, thresholds)
        early = decision.startswith("early_exit")
        exits += early
        ranks.append(fast_run.rank if early else full_run.rank)
    return Outcome(thresholds, exits / len(fast), recall_at(ranks, 5), mrr_at(ranks, DEPTH))


def choose(fast: list[Run], full: list[Run]) -> Outcome:
    full_ranks = [run.rank for run in full]
    min_recall, min_mrr = recall_at(full_ranks, 5), mrr_at(full_ranks, DEPTH)
    outcomes = (
        simulate(Thresholds(**dict(zip(GRID, values, strict=True))), fast, full)
        for values in itertools.product(*GRID.values())
    )
    allowed = [o for o in outcomes if o.recall >= min_recall and o.mrr >= min_mrr]

    def strictness(outcome: Outcome) -> tuple[float, ...]:
        t = outcome.thresholds
        return (outcome.fast_share, t.coverage, t.high, t.gap, t.idf)

    return max(allowed, key=strictness)


def main() -> None:
    questions = [q for q in load_testset() if q.split == "tune"]
    current = get_settings().thresholds
    runs = Evaluation(current).run(questions)
    full_ranks = [run.rank for run in runs["full"]]
    print(f"{len(questions)} tune questions")
    print(
        f"always full: Recall@5 {recall_at(full_ranks, 5):.2f}, MRR@10 {mrr_at(full_ranks, 10):.3f}"
    )
    for name, outcome in {
        "current": simulate(current, runs["fast"], runs["full"]),
        "chosen": choose(runs["fast"], runs["full"]),
    }.items():
        print(
            f"{name}: {outcome.thresholds}\n  fast route {outcome.fast_share:.0%}, "
            f"Recall@5 {outcome.recall:.2f}, MRR@10 {outcome.mrr:.3f}"
        )


if __name__ == "__main__":
    main()
