import pytest

from app.retrieval.fusion import fuse, rrf_score


def test_rrf_score_uses_k_60() -> None:
    assert rrf_score(1) == pytest.approx(1 / 61)


def test_agreement_beats_one_first_place() -> None:
    fused = fuse([[(7, 99.0), (3, 5.0)], [(5, 0.9), (3, 0.8)]])
    assert fused[0] == (3, pytest.approx(2 / 62))
    assert {position for position, _ in fused[1:]} == {5, 7}


def test_only_ranks_matter_not_scores() -> None:
    assert fuse([[(1, 1000.0), (2, 1.0)]]) == fuse([[(1, 0.2), (2, 0.1)]])


def test_an_empty_ranking_changes_nothing() -> None:
    assert [p for p, _ in fuse([[], [(4, 0.5), (9, 0.1)]])] == [4, 9]
