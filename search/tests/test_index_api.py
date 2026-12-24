from fastapi.testclient import TestClient

from app.retrieval.store import ChunkStore
from tests.conftest import TEST_KEY
from tests.files import make_pdf

HEADERS = {"X-Internal-Key": TEST_KEY}
WORKSPACE, OTHER_WORKSPACE, DOCUMENT = "a" * 24, "b" * 24, "c" * 24


def send(client: TestClient, data: bytes, workspace: str = WORKSPACE, **kwargs):
    return client.post(
        "/index",
        data={"workspaceId": workspace, "documentId": DOCUMENT, "fileName": "guide.pdf"},
        files={"file": ("guide.pdf", data)},
        **{"headers": HEADERS, **kwargs},
    )


def test_index_replace_and_delete(client: TestClient, store: ChunkStore) -> None:
    res = send(client, make_pdf(["Page one text", "Page two text"]))
    assert res.status_code == 200
    body = res.json()
    assert body["pageCount"] == 2
    assert [(c["chunkId"], c["page"]) for c in body["chunks"]] == [
        (f"{DOCUMENT}_0", 1),
        (f"{DOCUMENT}_1", 2),
    ]
    assert body["chunks"][0]["charEnd"] == len("Page one text")
    assert len(store.load(WORKSPACE)[0].chunks) == 2
    assert store.load(OTHER_WORKSPACE) == []

    send(client, make_pdf(["Only page"]))
    assert len(store.load(WORKSPACE)[0].chunks) == 1

    url = f"/index/{WORKSPACE}/{DOCUMENT}"
    assert client.delete(url, headers=HEADERS).status_code == 204
    assert store.load(WORKSPACE) == []
    assert client.delete(url, headers=HEADERS).status_code == 204


def test_scanned_pdf_is_refused_and_not_stored(client: TestClient, store: ChunkStore) -> None:
    res = send(client, make_pdf([""]))
    assert res.status_code == 422
    assert "no text" in res.json()["detail"]
    assert store.load(WORKSPACE) == []


def test_bad_ids_cannot_reach_the_file_system(client: TestClient) -> None:
    assert send(client, make_pdf(["x"]), workspace="../../etc").status_code == 422


def test_index_routes_need_the_key(client: TestClient) -> None:
    assert send(client, make_pdf(["x"]), headers={}).status_code == 401
    assert client.delete(f"/index/{WORKSPACE}/{DOCUMENT}").status_code == 401


def test_search_returns_route_telemetry_and_timings(client: TestClient) -> None:
    send(client, make_pdf(["Penicillin allergy: stop the drug", "Wash hands", "Fire exit"]))
    body = {"workspaceId": WORKSPACE, "query": " penicillin allergy ", "topK": 2, "mode": "full"}
    res = client.post("/search", json=body, headers=HEADERS)
    assert res.status_code == 200
    data = res.json()
    assert data["route"] == "ESCALATE"
    assert data["results"][0] == {
        "chunkId": f"{DOCUMENT}_0",
        "documentId": DOCUMENT,
        "score": data["results"][0]["score"],
        "rank": 1,
    }
    assert len(data["results"]) == 2
    assert set(data["telemetry"]) == {"s1", "s2", "gap", "maxIdf", "coverage", "decision"}
    assert data["timings"]["spladeMs"] is None
    assert data["timings"]["totalSearchMs"] >= data["timings"]["bm25Ms"]


def test_search_rejects_bad_input_and_missing_key(client: TestClient) -> None:
    good = {"workspaceId": WORKSPACE, "query": "x"}
    for bad in ({"query": "  "}, {"mode": "slow"}, {"topK": 0}, {"workspaceId": "../x"}):
        assert client.post("/search", json={**good, **bad}, headers=HEADERS).status_code == 422
    assert client.post("/search", json=good).status_code == 401
