import threading
import time

import numpy as np

from app.ingest.chunk import MAX_WORDS
from app.retrieval.dense import MAX_PIECES, PIECE_OVERLAP, PIECE_WORDS, DenseIndex, FairLock
from app.retrieval.dense import split_for_embedding as split


def test_long_chunks_are_split_and_no_word_is_lost() -> None:
    words = [f"w{i}" for i in range(MAX_WORDS)]
    pieces = split("Title", " ".join(words))
    assert len(pieces) == MAX_PIECES
    assert all(piece.startswith("Title ") for piece in pieces)
    assert all(len(piece.split()) <= PIECE_WORDS + PIECE_OVERLAP + 1 for piece in pieces)
    assert {w for piece in pieces for w in piece.split()} == {"Title", *words}


def test_short_chunks_stay_whole() -> None:
    assert split("Title", "a few words") == ["Title a few words"]


def test_a_chunk_scores_as_its_best_piece_and_appears_once() -> None:
    vectors = np.array([[0, 1], [1, 0], [0.8, 0.6]], dtype=np.float32)
    index = DenseIndex(vectors, owners=np.array([0, 0, 1]))
    ranking = index.search(np.array([1, 0], dtype=np.float32), top_k=5)
    assert [position for position, _ in ranking] == [0, 1]
    assert np.allclose([score for _, score in ranking], [1.0, 0.8])


def test_a_question_does_not_wait_for_a_whole_document() -> None:
    lock = FairLock()
    batches_done = 0
    first_batch_started = threading.Event()

    def embed_document() -> None:
        nonlocal batches_done
        for _ in range(50):
            with lock:
                first_batch_started.set()
                time.sleep(0.01)
                batches_done += 1

    document = threading.Thread(target=embed_document)
    document.start()
    first_batch_started.wait()
    with lock:
        done_before_question = batches_done
    document.join()
    assert done_before_question < 10
