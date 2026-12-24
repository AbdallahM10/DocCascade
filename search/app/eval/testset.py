"""The test set: questions about the sample documents, and where each answer is."""

import json
import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from app.ingest.models import Chunk

TESTSET_PATH = Path(__file__).with_name("testset.json")


@dataclass(frozen=True)
class Evidence:
    document: str
    quote: str
    """Words copied from the document. A chunk that contains them answers the question."""


@dataclass(frozen=True)
class Question:
    id: int
    question: str
    style: Literal["exact", "everyday"]
    """exact: uses the document's words. everyday: how a person who has not read it would ask."""
    split: Literal["tune", "test"]
    """tune: used to choose the router's thresholds. test: only used to measure."""
    evidence: tuple[Evidence, ...]


def load_testset(path: Path = TESTSET_PATH) -> list[Question]:
    return [
        Question(**{**item, "evidence": tuple(Evidence(**e) for e in item["evidence"])})
        for item in json.loads(path.read_text(encoding="utf-8"))
    ]


def relevant_chunks(question: Question, chunks: Iterable[tuple[str, Chunk]]) -> set[str]:
    """Ids of the chunks that contain the answer. `chunks`: (file name, chunk) pairs.

    Quotes, not chunk ids, are stored in the test set, so it stays valid if chunking changes.
    """
    quotes = [(e.document, _letters(e.quote)) for e in question.evidence]
    return {
        chunk.chunk_id
        for file_name, chunk in chunks
        if any(
            file_name == document and quote in _letters(chunk.text) for document, quote in quotes
        )
    }


def _letters(text: str) -> str:
    """Only letters and digits, so line breaks and hyphens do not matter."""
    return re.sub(r"[\W_]", "", unicodedata.normalize("NFKC", text).lower())
