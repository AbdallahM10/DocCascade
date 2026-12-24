from pathlib import Path

from app.ingest.models import Chunk
from app.retrieval.engine import SearchEngine
from app.retrieval.router import Thresholds
from app.retrieval.store import ChunkStore
from tests.conftest import FakeEncoder

WORKSPACE, OTHER_WORKSPACE = "a" * 24, "b" * 24


def add(engine: SearchEngine, document: str, *texts: str, workspace: str = WORKSPACE) -> None:
    chunks = [
        Chunk(f"{document}_{i}", i, text, i + 1, None, 0, len(text), None)
        for i, text in enumerate(texts)
    ]
    engine.add_document(workspace, document, f"{document}.pdf", chunks)


def ids(outcome) -> list[str]:
    return [result.chunk_id for result in outcome.results]


def test_auto_exits_early_without_running_the_model(
    engine: SearchEngine, encoder: FakeEncoder
) -> None:
    add(engine, "guide", "penicillin allergy", "wash hands", "fire exit", "visitor hours")
    encoder.encoded.clear()
    outcome = engine.search(WORKSPACE, "What is a penicillin allergy?", 5, "auto")
    assert outcome.route == "EARLY_EXIT"
    assert ids(outcome) == ["guide_0"]
    assert encoder.encoded == []
    assert outcome.timings.dense_ms is None and outcome.timings.fusion_ms is None


def test_auto_escalates_and_finds_a_synonym(engine: SearchEngine) -> None:
    add(engine, "guide", "call the doctor at night", "wash hands", "fire exit", "visitor hours")
    fast = engine.search(WORKSPACE, "physician", 5, "fast")
    auto = engine.search(WORKSPACE, "physician", 5, "auto")
    assert ids(fast) == []
    assert auto.route == "ESCALATE"
    assert ids(auto)[0] == "guide_0"
    assert auto.timings.dense_ms is not None and auto.timings.fusion_ms is not None


def test_full_mode_overrides_the_router(engine: SearchEngine) -> None:
    add(engine, "guide", "penicillin allergy", "wash hands", "fire exit", "visitor hours")
    outcome = engine.search(WORKSPACE, "penicillin allergy", 3, "full")
    assert outcome.route == "ESCALATE"
    assert outcome.telemetry and outcome.telemetry.decision.startswith("early_exit")
    assert [r.rank for r in outcome.results] == [1, 2, 3]


def test_adding_and_deleting_documents_updates_the_search(engine: SearchEngine) -> None:
    add(engine, "one", "penicillin allergy", "wash hands")
    assert ids(engine.search(WORKSPACE, "penicillin", 5, "fast")) == ["one_0"]
    add(engine, "two", "penicillin dose")
    assert set(ids(engine.search(WORKSPACE, "penicillin", 5, "fast"))) == {"one_0", "two_0"}
    engine.delete_document(WORKSPACE, "one")
    for mode in ("fast", "full"):
        assert ids(engine.search(WORKSPACE, "penicillin", 5, mode)) == ["two_0"]


def test_workspaces_never_see_each_other(engine: SearchEngine) -> None:
    add(engine, "secret", "penicillin allergy", workspace=OTHER_WORKSPACE)
    outcome = engine.search(WORKSPACE, "penicillin", 5, "full")
    assert (outcome.results, outcome.telemetry) == ([], None)


def test_restart_reuses_saved_vectors_and_repairs_missing_ones(tmp_path: Path) -> None:
    thresholds = Thresholds(24, 4, 3.5, 0.7)
    add(SearchEngine(ChunkStore(tmp_path), FakeEncoder(), thresholds), "one", "call the doctor")

    restarted = FakeEncoder()
    SearchEngine(ChunkStore(tmp_path), restarted, thresholds).search(WORKSPACE, "medic", 5, "full")
    assert restarted.encoded == ["medic"]

    for path in tmp_path.rglob("*.npz"):
        path.unlink()
    repaired = FakeEncoder()
    engine = SearchEngine(ChunkStore(tmp_path), repaired, thresholds)
    assert ids(engine.search(WORKSPACE, "medic", 5, "full")) == ["one_0"]
    assert repaired.encoded == ["one call the doctor", "medic"]
