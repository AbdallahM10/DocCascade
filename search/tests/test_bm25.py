import pytest

from app.retrieval.bm25 import BM25Index
from app.retrieval.text import chunk_title, query_tokens


def test_ranks_the_chunk_with_the_rare_word_first() -> None:
    index = BM25Index(["", "", ""], ["the patient rests", "the patient has asthma", "the car"])
    ranking = index.search(["patient", "asthma"], top_k=10)
    assert [position for position, _ in ranking] == [1, 0]


def test_works_when_the_workspace_has_one_chunk() -> None:
    [(position, score)] = BM25Index([""], ["wash your hands"]).search(["hands"], top_k=5)
    assert position == 0
    assert score > 0


def test_title_match_counts_and_the_text_breaks_the_tie() -> None:
    titles = ["allergy guide", "allergy guide", "fire plan"]
    index = BM25Index(titles, ["general rules", "penicillin rules", "use the stairs"])
    ranking = index.search(["allergy", "penicillin"], top_k=5)
    assert [position for position, _ in ranking] == [1, 0]


def test_score_matches_the_formula() -> None:
    # Two chunks of equal length, one match: idf = ln(1 + 1.5/1.5) and the tf part is 1.
    [(_, score)] = BM25Index(["", ""], ["alpha beta", "gamma delta"]).search(["alpha"], 5)
    assert score == pytest.approx(0.6931, abs=1e-4)


def test_query_tokens_drop_stop_words_unless_nothing_is_left() -> None:
    assert query_tokens("What do I do about Penicillin?") == ["about", "penicillin"]
    assert query_tokens("Who is it?") == ["who", "is", "it"]
    assert query_tokens("Où est la procédure ؟ حساسية") == [
        "où",
        "est",
        "la",
        "procédure",
        "حساسية",
    ]


def test_chunk_title_is_made_of_words() -> None:
    assert chunk_title("Procedures_2025-v2.pdf", "Allergies") == "Procedures 2025 v2 Allergies"
    assert chunk_title("notes.docx", None) == "notes"
