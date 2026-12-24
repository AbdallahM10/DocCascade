import pytest
from fastapi.testclient import TestClient

from app.eval.calibrate import choose
from app.eval.metrics import first_relevant_rank, mrr_at, percentile, recall_at
from app.eval.runner import Run
from app.eval.testset import Evidence, Question, load_testset, relevant_chunks
from app.ingest.models import Chunk
from app.retrieval.router import Telemetry
from tests.conftest import TEST_KEY


def test_metrics() -> None:
    assert first_relevant_rank(["a", "b", "c"], {"b", "c"}) == 2
    assert first_relevant_rank(["a"], {"z"}) is None
    ranks = [1, 2, 6, None]
    assert recall_at(ranks, 5) == 0.5
    assert mrr_at(ranks, 5) == pytest.approx((1 + 1 / 2) / 4)
    assert percentile([5, 1, 4, 2, 3], 90) == 5
    assert percentile([5, 1, 4, 2, 3], 50) == 3


def test_evidence_is_found_despite_line_breaks_and_only_in_its_document() -> None:
    def chunk(name: str, text: str) -> Chunk:
        return Chunk(name, 0, text, 1, None, 0, len(text), None)

    question = Question(1, "?", "exact", "test", (Evidence("a.pdf", "stop the drug at once"),))
    chunks = [
        ("a.pdf", chunk("hit", "Always: Stop the\ndrug at on-\nce.")),
        ("a.pdf", chunk("miss", "Stop smoking.")),
        ("b.pdf", chunk("other", "Stop the drug at once.")),
    ]
    assert relevant_chunks(question, chunks) == {"hit"}


def test_testset_is_balanced() -> None:
    questions = load_testset()
    assert len({q.id for q in questions}) == len(questions) == 40
    for split in ("tune", "test"):
        for style in ("exact", "everyday"):
            assert sum(q.split == split and q.style == style for q in questions) == 10


def test_calibration_takes_the_fast_route_only_where_it_loses_nothing() -> None:
    def run(rank: int | None, coverage: float) -> Run:
        return Run(rank, 1, [], "ESCALATE", Telemetry(30, 10, 20, 7, coverage, ""))

    # The fast search misses the second answer, and only its coverage gives that away.
    fast = [run(1, coverage=1.0), run(None, coverage=0.65)]
    full = [run(1, coverage=1.0), run(1, coverage=0.65)]
    chosen = choose(fast, full)
    assert chosen.fast_share == 0.5
    assert chosen.recall == 1.0
    assert chosen.thresholds.coverage > 0.65


def test_evaluation_route_returns_the_saved_results(client: TestClient) -> None:
    assert client.get("/evaluation").status_code == 401
    res = client.get("/evaluation", headers={"X-Internal-Key": TEST_KEY})
    assert set(res.json()["groups"]["test"]["methods"]) == {"dense", "fast", "full", "cascade"}
