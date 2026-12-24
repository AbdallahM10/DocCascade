import pytest

from app.retrieval.bm25 import BM25Index
from app.retrieval.router import Thresholds, route

BODIES = ["penicillin allergy emergency", "hand washing rules", "fire exit plan", "visitor rules"]
INDEX = BM25Index([""] * 4, BODIES)
LOOSE = Thresholds(high=100, gap=0.5, idf=1.0, coverage=0.7)


def decide(query: str, thresholds: Thresholds = LOOSE):
    tokens = query.split()
    return route(INDEX, tokens, INDEX.search(tokens, 10), thresholds)


def test_clear_winner_exits_early() -> None:
    chosen, telemetry = decide("penicillin allergy")
    assert (chosen, telemetry.decision) == ("EARLY_EXIT", "early_exit_clear_winner")
    assert telemetry.coverage == 1.0
    assert telemetry.gap == pytest.approx(telemetry.s1 - telemetry.s2, abs=0.002)


def test_high_score_exits_early() -> None:
    thresholds = Thresholds(high=1.0, gap=100, idf=100, coverage=0.7)
    assert decide("penicillin", thresholds)[1].decision == "early_exit_high_score"


@pytest.mark.parametrize(
    ("query", "decision"),
    [
        ("antibiotic", "escalate_no_match"),
        ("rules", "escalate_unclear"),  # two chunks match equally well
        ("penicillin anaphylaxis", "escalate_low_coverage"),  # one word is in no document
    ],
)
def test_escalates_when_in_doubt(query: str, decision: str) -> None:
    chosen, telemetry = decide(query)
    assert (chosen, telemetry.decision) == ("ESCALATE", decision)


def test_common_words_are_not_a_clear_win() -> None:
    assert decide("penicillin", Thresholds(100, 0.5, idf=5, coverage=0))[0] == "ESCALATE"
