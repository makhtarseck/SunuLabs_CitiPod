import pytest
from fastapi.testclient import TestClient

from citipod_voice.main import app

client = TestClient(app)


def test_health() -> None:
    assert client.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize("language", ["fr", "wo", "en"])
def test_required_languages(language: str) -> None:
    body = client.post("/v1/transcriptions", json={"language": language}).json()
    assert body["simulated"] is True
    assert body["language"] == language


def test_unknown_language_is_rejected() -> None:
    assert client.post("/v1/transcriptions", json={"language": "xx"}).status_code == 422
