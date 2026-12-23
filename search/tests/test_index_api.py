from pathlib import Path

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


def test_index_replace_and_delete(client: TestClient, tmp_path: Path) -> None:
    store = ChunkStore(tmp_path)
    res = send(client, make_pdf(["Page one text", "Page two text"]))
    assert res.status_code == 200
    body = res.json()
    assert body["pageCount"] == 2
    assert [(c["chunkId"], c["page"]) for c in body["chunks"]] == [
        (f"{DOCUMENT}_0", 1),
        (f"{DOCUMENT}_1", 2),
    ]
    assert body["chunks"][0]["charEnd"] == len("Page one text")
    assert len(store.load(WORKSPACE)[DOCUMENT]) == 2
    assert store.load(OTHER_WORKSPACE) == {}

    send(client, make_pdf(["Only page"]))
    assert len(store.load(WORKSPACE)[DOCUMENT]) == 1

    url = f"/index/{WORKSPACE}/{DOCUMENT}"
    assert client.delete(url, headers=HEADERS).status_code == 204
    assert store.load(WORKSPACE) == {}
    assert client.delete(url, headers=HEADERS).status_code == 204


def test_scanned_pdf_is_refused_and_not_stored(client: TestClient, tmp_path: Path) -> None:
    res = send(client, make_pdf([""]))
    assert res.status_code == 422
    assert "no text" in res.json()["detail"]
    assert ChunkStore(tmp_path).load(WORKSPACE) == {}


def test_bad_ids_cannot_reach_the_file_system(client: TestClient) -> None:
    assert send(client, make_pdf(["x"]), workspace="../../etc").status_code == 422


def test_index_routes_need_the_key(client: TestClient) -> None:
    assert send(client, make_pdf(["x"]), headers={}).status_code == 401
    assert client.delete(f"/index/{WORKSPACE}/{DOCUMENT}").status_code == 401
