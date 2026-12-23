from fastapi.testclient import TestClient

from tests.conftest import TEST_KEY


def test_health_with_valid_key(client: TestClient) -> None:
    res = client.get("/health", headers={"X-Internal-Key": TEST_KEY})
    assert res.status_code == 200
    assert res.json() == {"status": "ok"}


def test_health_without_key_is_rejected(client: TestClient) -> None:
    res = client.get("/health")
    assert res.status_code == 401


def test_health_with_wrong_key_is_rejected(client: TestClient) -> None:
    res = client.get("/health", headers={"X-Internal-Key": "wrong"})
    assert res.status_code == 401


def test_livez_needs_no_key(client: TestClient) -> None:
    res = client.get("/livez")
    assert res.status_code == 200
