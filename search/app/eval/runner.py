"""Runs the test questions through each search method and records ranks and times."""

import statistics
import time
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

from app.eval.metrics import first_relevant_rank
from app.eval.testset import Question, relevant_chunks
from app.ingest.chunk import chunk_sections
from app.ingest.extract import extract
from app.retrieval.dense import MiniLMEncoder
from app.retrieval.engine import CANDIDATES, SearchEngine
from app.retrieval.router import Route, Telemetry, Thresholds
from app.retrieval.store import ChunkStore

SEARCH_DIR = Path(__file__).parents[2]
SAMPLE_DOCS = SEARCH_DIR.parent / "docs" / "sample-docs"
EVAL_DATA = SEARCH_DIR / "data" / "eval"  # gitignored; keeps the embeddings between runs
WORKSPACE = "0" * 24
DEPTH = 10
REPEATS = 7


@dataclass(frozen=True)
class Run:
    """One question with one method."""

    rank: int | None
    """Position of the first chunk with the answer, if it is in the first `DEPTH`."""
    ms: float
    top: list[str]
    route: Route | None = None
    telemetry: Telemetry | None = None


class Evaluation:
    """The sample documents, indexed by the same code as in production."""

    def __init__(self, thresholds: Thresholds) -> None:
        self._encoder = MiniLMEncoder()
        self.engine = SearchEngine(ChunkStore(EVAL_DATA), self._encoder, thresholds)
        self.chunks = []
        for number, path in enumerate(sorted(SAMPLE_DOCS.glob("*.pdf")), start=1):
            document_id = f"{number:024x}"
            chunks = chunk_sections(document_id, extract(path.read_bytes()).sections)
            self.engine.add_document(WORKSPACE, document_id, path.name, chunks)
            self.chunks.extend((path.name, chunk) for chunk in chunks)
        self.engine.search(WORKSPACE, "warm up", DEPTH, "full")

    def run(self, questions: list[Question]) -> dict[str, list[Run]]:
        """Runs per method. The methods take turns, so a busy moment does not hurt only one."""
        methods: dict[str, Callable[[str], Run]] = {
            "dense": self._dense,
            "fast": lambda q: self._search(q, "fast"),
            "full": lambda q: self._search(q, "full"),
            "cascade": lambda q: self._search(q, "auto"),
        }
        results: dict[str, list[Run]] = {name: [] for name in methods}
        for question in questions:
            relevant = relevant_chunks(question, self.chunks)
            if not relevant:
                raise ValueError(f"Question {question.id}: its quote is not in the documents")
            attempts = [
                {name: method(question.question) for name, method in methods.items()}
                for _ in range(REPEATS)
            ]
            for name in methods:
                run = attempts[0][name]
                results[name].append(
                    Run(
                        rank=first_relevant_rank(run.top, relevant),
                        # The median ignores a slow attempt caused by another program.
                        ms=statistics.median(attempt[name].ms for attempt in attempts),
                        top=run.top,
                        route=run.route,
                        telemetry=run.telemetry,
                    )
                )
        return results

    def _search(self, question: str, mode: str) -> Run:
        outcome = self.engine.search(WORKSPACE, question, DEPTH, mode)
        top = [result.chunk_id for result in outcome.results]
        return Run(None, outcome.timings.total_search_ms, top, outcome.route, outcome.telemetry)

    def _dense(self, question: str) -> Run:
        """Search by meaning only, as in most RAG apps. Not a mode of the product."""
        index = self.engine.workspace_index(WORKSPACE)
        assert index is not None
        started = time.perf_counter()
        ranking = index.dense.search(self._encoder.encode([question])[0], CANDIDATES)
        ms = (time.perf_counter() - started) * 1000
        return Run(None, ms, [index.chunks[position][0] for position, _ in ranking[:DEPTH]])
