import pytest
from fastapi.testclient import TestClient

from citipod_ocr.main import MAX_BYTES, app

client = TestClient(app)
PDF = b"%PDF-1.7 exemple"


def read(document_type: str, content: bytes = PDF) -> tuple[int, dict[str, object]]:
    response = client.post(
        "/v1/documents/read", params={"documentType": document_type}, content=content
    )
    return response.status_code, response.json()


def test_health() -> None:
    assert client.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize(
    "document_type", ["NATIONAL_ID", "ECOWAS_ID", "PASSPORT", "DRIVING_LICENCE", "OTHER"]
)
def test_reading_is_simulated_and_carries_a_confidence(document_type: str) -> None:
    status, body = read(document_type)
    assert status == 200
    assert body["simulated"] is True
    readings = body["readings"]
    assert isinstance(readings, list) and readings
    assert all(0 <= item["confidence"] <= 1 for item in readings)


def test_unknown_document_is_rejected() -> None:
    assert read("INCONNU")[0] == 422


@pytest.mark.parametrize("content", [b"", b"du texte"])
def test_unreadable_document_is_rejected(content: bytes) -> None:
    assert read("PASSPORT", content)[0] == 422


def test_oversized_document_is_rejected() -> None:
    assert read("PASSPORT", PDF + b"0" * MAX_BYTES)[0] == 413
