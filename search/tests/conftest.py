import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import app

TEST_KEY = "test-internal-key"


@pytest.fixture
def client() -> TestClient:
    app.dependency_overrides[get_settings] = lambda: Settings(internal_api_key=TEST_KEY)
    yield TestClient(app)
    app.dependency_overrides.clear()
