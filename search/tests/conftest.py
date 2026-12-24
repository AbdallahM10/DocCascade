import re
import zlib
from collections.abc import Iterator, Sequence
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import app, get_engine
from app.retrieval.engine import SearchEngine
from app.retrieval.router import Thresholds
from app.retrieval.store import ChunkStore

TEST_KEY = "test-internal-key"


class FakeEncoder:
    """Bag-of-words vectors, plus synonyms, so "meaning" is easy to predict in tests."""

    name = "fake"
    synonyms = {"physician": "doctor", "medic": "doctor"}

    def __init__(self) -> None:
        self.encoded: list[str] = []

    def encode(self, texts: Sequence[str]) -> np.ndarray:
        self.encoded.extend(texts)
        vectors = np.zeros((len(texts), 512), dtype=np.float32)
        for row, text in enumerate(texts):
            for word in re.findall(r"\w+", text.lower()):
                vectors[row, zlib.crc32(self.synonyms.get(word, word).encode()) % 512] += 1
        return vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-9)


@pytest.fixture
def encoder() -> FakeEncoder:
    return FakeEncoder()


@pytest.fixture
def store(tmp_path: Path) -> ChunkStore:
    return ChunkStore(tmp_path)


@pytest.fixture
def engine(store: ChunkStore, encoder: FakeEncoder) -> SearchEngine:
    return SearchEngine(store, encoder, Thresholds(high=24, gap=1, idf=1, coverage=0.7))


@pytest.fixture
def client(engine: SearchEngine) -> Iterator[TestClient]:
    app.dependency_overrides[get_settings] = lambda: Settings(internal_api_key=TEST_KEY)
    app.dependency_overrides[get_engine] = lambda: engine
    yield TestClient(app)
    app.dependency_overrides.clear()
