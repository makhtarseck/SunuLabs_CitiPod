"""Règles de lecture, sans le moteur : des lignes déjà reconnues suffisent."""

from datetime import date

import pytest

from citipod_ocr.contract import DocumentType, Reading
from citipod_ocr.engine import Line
from citipod_ocr.mrz import Mrz, check_digit, find_mrz
from citipod_ocr.printed import find_printed
from citipod_ocr.reader import combine
from tests.specimen import card_zone, passport_zone

TODAY = date(2026, 12, 28)


def lines(*rows: str) -> list[Line]:
    return [Line(row, 0.99, 0, 40 * index, 900, 40 * index + 30) for index, row in enumerate(rows)]


def zone(*rows: str) -> Mrz | None:
    return find_mrz(lines(*rows), TODAY)


def test_check_digit_of_the_icao_example() -> None:
    assert check_digit("520727") == "3"
    assert check_digit("D23145890734") == "9"


def test_card_zone() -> None:
    found = zone(*card_zone())
    assert found and (found.number, found.last_name) == ("X00000000", "EXEMPLE")
    assert (found.birth, found.expiry) == (date(2000, 2, 1), date(2030, 3, 14))
    assert (found.first_name, found.truncated) == ("AISSATOU PERSONNE", False)


def test_letters_read_for_digits_are_repaired_only_when_the_check_agrees() -> None:
    first, second, third = card_zone()
    found = zone(first, "OOO2O1" + second[6:], third)
    assert found and found.birth == date(2000, 2, 1)
    wrong = zone(first, "000207" + second[6:], third)
    assert wrong and wrong.birth is None and wrong.expiry == date(2030, 3, 14)


def test_zone_read_in_two_pieces() -> None:
    first, second = passport_zone()
    pieces = [
        Line(first, 0.9, 0, 0, 900, 30),
        Line(second[20:], 0.9, 410, 41, 900, 71),
        Line(second[:20], 0.9, 0, 40, 400, 70),
    ]
    found = find_mrz(pieces, TODAY)
    assert found and found.number == "A00000000" and found.birth == date(1990, 2, 3)


def test_long_card_number_continues_after_its_first_part() -> None:
    long = "D23145890734"
    first = f"I<SEN{long[:9]}<{long[9:]}{check_digit(long)}".ljust(30, "<")
    found = zone(first, *card_zone()[1:])
    assert found and found.number == long


def test_ordinary_text_is_not_a_zone() -> None:
    assert zone("REPUBLIQUE DU SENEGAL UN PEUPLE", "UN BUT UNE FOI <<<<<<<<<<<<<<<<<<") is None


@pytest.mark.parametrize(
    ("rows", "expected"),
    [
        (["Nom : EXEMPLE"], {"lastName": "EXEMPLE"}),
        (["Lieu de naissance : DAKAR"], {"birthPlace": "DAKAR"}),
        (["Lieu de nalssance", "DAKAR"], {"birthPlace": "DAKAR"}),
        (["Nom / Surname", "EXEMPLE"], {"lastName": "EXEMPLE"}),
        (["Né le 03/02/1990"], {"birthDate": "1990-02-03"}),
        (
            ["Date et lieu de naissance", "03/02/1990 à DAKAR"],
            {"birthDate": "1990-02-03", "birthPlace": "DAKAR"},
        ),
        # Un libellé n'est jamais une valeur, une date impossible ou future non plus.
        (["Prénoms", "Nom", "Sexe"], {}),
        (["Date de naissance", "31/02/1990"], {}),
        (["Date de naissance", "03/02/2090"], {}),
        (["Nom", "12345"], {}),
    ],
)
def test_printed_values(rows: list[str], expected: dict[str, str]) -> None:
    found = find_printed(lines(*rows), TODAY)
    assert {name: item.value for name, item in found.items()} == expected


def test_value_beside_its_label() -> None:
    row = [Line("Nom", 0.9, 0, 0, 60, 30), Line("EXEMPLE", 0.9, 90, 0, 300, 30)]
    assert find_printed(row, TODAY)["lastName"].value == "EXEMPLE"


def test_first_names_on_two_lines_are_to_be_checked() -> None:
    found = find_printed(lines("Prénoms", "Aïssatou", "Personne"), TODAY)["firstName"]
    assert found.value == "Aïssatou Personne" and found.score < 0.8


def test_child_or_centenarian_is_doubtful() -> None:
    def only(birth: date) -> Reading:
        return combine({}, Mrz(birth=birth), DocumentType.PASSPORT, TODAY)[0]

    assert only(date(2020, 1, 1)).confidence < 0.8
    assert only(date(1990, 1, 1)).confidence > 0.9
