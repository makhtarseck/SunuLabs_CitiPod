from fastapi.testclient import TestClient

from citipod_ocr.main import app

client = TestClient(app)


def test_health() -> None:
    assert client.get("/health").json() == {"status": "ok"}


def test_extraction_is_simulated_and_awaits_human_validation() -> None:
    body = client.post("/v1/identity/extract", json={"documentType": "PASSPORT"}).json()
    assert body["simulated"] is True
    assert body["fields"]
    assert all(field["validationStatus"] == "PENDING" for field in body["fields"])


def test_unknown_document_is_rejected() -> None:
    response = client.post("/v1/identity/extract", json={"documentType": "INCONNU"})
    assert response.status_code == 422
