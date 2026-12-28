import pytest
from fastapi.testclient import TestClient

from citipod_ocr.main import MAX_BYTES, app
from citipod_ocr.printed import simplify
from tests.specimen import FRONT, card_zone, passport_zone, specimen, zone_text

client = TestClient(app)


def read(document_type: str, content: bytes) -> tuple[int, dict[str, tuple[str, float]]]:
    response = client.post(
        "/v1/documents/read", params={"documentType": document_type}, content=content
    )
    if response.status_code != 200:
        return response.status_code, {}
    assert response.json()["simulated"] is False
    return 200, {
        item["name"]: (item["value"], item["confidence"]) for item in response.json()["readings"]
    }


def test_health() -> None:
    assert client.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize("rotate", [0, 90, 180, 270])
def test_front_of_a_card_is_read_whatever_its_direction(rotate: int) -> None:
    status, found = read("ECOWAS_ID", specimen(FRONT, rotate))
    assert status == 200
    # En petits caractères, le moteur peut perdre un tréma : on compare sans.
    assert simplify(found.pop("firstName")[0]) == "AISSATOU PERSONNE"
    assert {name: value for name, (value, _) in found.items()} == {
        "documentNumber": "10120000201000000",
        "lastName": "EXEMPLE",
        "birthDate": "2000-02-01",
        "birthPlace": "THIÈS",
        "issueDate": "2020-03-15",
        "expiryDate": "2030-03-14",
    }
    # Aucune MRZ ne confirme : jamais la confiance maximale.
    assert all(confidence <= 0.9 for _, confidence in found.values())


def test_front_and_zone_confirm_each_other() -> None:
    _, found = read("ECOWAS_ID", specimen(FRONT + zone_text(card_zone())))
    assert found["birthDate"] == ("2000-02-01", 0.99)
    assert found["firstName"][1] == 0.97
    assert found["nationality"][0] == "Sénégalaise"


def test_contradiction_is_reported_as_doubtful() -> None:
    _, found = read("ECOWAS_ID", specimen(FRONT + zone_text(card_zone(birth="010201"))))
    assert found["birthDate"][1] < 0.8


def test_passport() -> None:
    _, found = read("PASSPORT", specimen(zone_text(passport_zone(), x=60)))
    assert found["documentNumber"] == ("A00000000", 0.97)
    assert found["birthDate"] == ("1990-02-03", 0.97)
    assert found["lastName"][0] == "EXEMPLE"
    assert found["firstName"][0] == "AISSATOU PERSONNE"


def test_other_document_gives_no_identity() -> None:
    _, found = read("OTHER", specimen(FRONT))
    assert set(found) == {"documentNumber", "issueDate"}


def test_document_without_identity_invents_nothing() -> None:
    page = specimen([(60, 700, 14, "Liste des courses"), (60, 670, 14, "Riz, huile, savon")])
    assert read("ECOWAS_ID", page) == (200, {})


def test_unknown_document_is_rejected() -> None:
    assert read("INCONNU", specimen(FRONT))[0] == 422


@pytest.mark.parametrize(
    "content",
    [b"", b"du texte", b"%PDF-1.7 abime", b"\xff\xd8\xff abime", specimen([])],
    ids=["vide", "texte", "pdf", "jpeg", "page blanche"],
)
def test_unreadable_document_is_rejected(content: bytes) -> None:
    assert read("PASSPORT", content)[0] == 422


def test_oversized_document_is_rejected() -> None:
    assert read("PASSPORT", b"%PDF-" + b"0" * MAX_BYTES)[0] == 413
