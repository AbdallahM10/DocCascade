"""Compares the search methods on the test set and writes results.json.

    python -m app.eval.compare

- dense: search by meaning only, as in most RAG apps
- fast: keyword search (BM25) only
- full: both, fused, for every question
- cascade: the router decides (what DocCascade does)

The `test` questions were not used to choose the thresholds, so they are the fair result.
"""

import json
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path

from app.config import get_settings
from app.eval.metrics import mrr_at, recall_at, summarize_times
from app.eval.runner import DEPTH, Evaluation, Run
from app.eval.testset import Question, load_testset

RESULTS_PATH = Path(__file__).with_name("results.json")


def summarize(runs: list[Run]) -> dict[str, float | None]:
    ranks = [run.rank for run in runs]
    routes = [run.route for run in runs if run.route]
    return {
        "recallAt5": round(recall_at(ranks, 5), 3),
        "mrrAt10": round(mrr_at(ranks, DEPTH), 3),
        **summarize_times([run.ms for run in runs]),
        "fastShare": round(routes.count("EARLY_EXIT") / len(routes), 3) if routes else None,
    }


def build_report(questions: list[Question], runs: dict[str, list[Run]]) -> dict[str, dict]:
    groups = {
        "test": lambda q: q.split == "test",
        "all": lambda q: True,
        "exact": lambda q: q.style == "exact",
        "everyday": lambda q: q.style == "everyday",
    }
    return {
        name: {
            "questions": sum(map(belongs, questions)),
            "methods": {
                method: summarize([r for q, r in zip(questions, rs, strict=True) if belongs(q)])
                for method, rs in runs.items()
            },
        }
        for name, belongs in groups.items()
    }


def main() -> None:
    questions = load_testset()
    thresholds = get_settings().thresholds
    evaluation = Evaluation(thresholds)
    groups = build_report(questions, evaluation.run(questions))
    report = {
        "generatedAt": datetime.now(UTC).isoformat(timespec="seconds"),
        "documents": len({name for name, _ in evaluation.chunks}),
        "chunks": len(evaluation.chunks),
        "thresholds": asdict(thresholds),
        "groups": groups,
    }
    RESULTS_PATH.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8", newline="\n")

    for name, group in groups.items():
        print(f"\n{name} ({group['questions']} questions)")
        print("| Method | Recall@5 | MRR@10 | Mean ms | Median ms | Fast route |")
        print("|---|---|---|---|---|---|")
        for method, m in group["methods"].items():
            share = "" if m["fastShare"] is None else f"{m['fastShare']:.0%}"
            print(
                f"| {method} | {m['recallAt5']:.2f} | {m['mrrAt10']:.2f} | {m['meanMs']:.1f} "
                f"| {m['medianMs']:.1f} | {share} |"
            )


if __name__ == "__main__":
    main()
