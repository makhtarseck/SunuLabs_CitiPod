import base64

import pytest
from fastapi.testclient import TestClient

from citipod_voice.main import app

client = TestClient(app)


def understand(language: str = "fr", audio: bytes = b"OggS", **extra: object) -> dict[str, object]:
    response = client.post(
        "/v1/understand",
        json={
            "language": language,
            "contentType": "audio/ogg",
            "audio": base64.b64encode(audio).decode(),
            **extra,
        },
    )
    return {"status": response.status_code, **response.json()}


def test_health() -> None:
    assert client.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize("language", ["fr", "wo", "en"])
def test_required_languages(language: str) -> None:
    body = understand(language)
    assert body["simulated"] is True
    assert body["readings"]


def test_directed_mode_answers_the_question() -> None:
    options = [{"value": "a", "label": "Premier"}, {"value": "b", "label": "Second"}]
    body = understand(question={"type": "select", "options": options})
    assert body["readings"] == [{"name": "answer", "value": "a", "confidence": 0.9}]


@pytest.mark.parametrize(
    "case",
    [{"language": "xx"}, {"audio": b""}, {"question": {"type": "photo"}}, {"audio": b"0" * 2**22}],
)
def test_invalid_request_is_rejected(case: dict[str, object]) -> None:
    assert understand(**case)["status"] == 422  # type: ignore[arg-type]


def test_speech_is_a_playable_file() -> None:
    response = client.post("/v1/speech", json={"language": "wo", "text": "Naka nga tudd ?"})
    assert response.headers["content-type"] == "audio/wav"
    assert response.content.startswith(b"RIFF")
