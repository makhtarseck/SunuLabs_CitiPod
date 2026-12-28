"""Zone de lecture automatique (MRZ, norme OACI 9303) : passeports et cartes d'identité.

Le numéro et les dates portent un chiffre de contrôle. S'il est faux, la valeur est abandonnée :
mieux vaut un champ vide qu'une date inventée.
"""

import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date

from citipod_ocr.engine import Line

DIGITS = str.maketrans("OQDILZSBG", "000112586")
LETTERS = str.maketrans("01258", "OIZSB")
# Carte (3 lignes de 30) : naissance, sexe, expiration, nationalité.
CARD = re.compile(r"^(.{6})(.)([MFX<])(.{6})(.)([A-Z0-9]{3})")
# Passeport (2 lignes de 44) et ancien format (2 lignes de 36) : le numéro d'abord.
BOOK = re.compile(r"^([A-Z0-9<]{9})(.)([A-Z0-9]{3})(.{6})(.)([MFX<])(.{6})(.)")
CARD_NUMBER = re.compile(r"^[IAC][A-Z0-9<][A-Z0-9<]{3}([A-Z0-9<]{9})(.)(.*)$")
NAMES = re.compile(r"^([A-Z]+(?:<[A-Z]+)*)<<([A-Z]+(?:<[A-Z]+)*)?")


@dataclass
class Mrz:
    number: str | None = None
    birth: date | None = None
    expiry: date | None = None
    country: str | None = None
    last_name: str | None = None
    first_name: str | None = None
    # Prénoms coupés faute de place.
    truncated: bool = False
    names_score: float = field(default=0.0)


def check_digit(text: str) -> str:
    total = 0
    for index, char in enumerate(text):
        value = 0 if char == "<" else int(char) if char.isdigit() else ord(char) - 55
        total += value * (7, 3, 1)[index % 3]
    return str(total % 10)


def find_mrz(lines: Iterable[Line], today: date) -> Mrz | None:
    rows = [row for row in _rows(lines) if len(row[0]) >= 24 and "<" in row[0]]
    for index, (text, _) in enumerate(rows):
        before = rows[index - 1] if index > 0 else None
        after = rows[index + 1] if index + 1 < len(rows) else None
        found = _card(text, before, after, today) or _book(text, before, today)
        if found:
            return found
    return None


def _rows(lines: Iterable[Line]) -> list[tuple[str, float]]:
    """Une ligne de la zone peut être lue en plusieurs morceaux : ils sont recollés."""
    rows: list[list[Line]] = []
    for line in sorted(lines, key=lambda item: item.middle):
        if rows and abs(line.middle - rows[-1][0].middle) < 0.5 * rows[-1][0].height:
            rows[-1].append(line)
        else:
            rows.append([line])
    return [
        (
            "".join(_clean(part.text) for part in sorted(row, key=lambda item: item.left)),
            min(part.score for part in row),
        )
        for row in rows
    ]


def _clean(text: str) -> str:
    text = re.sub(r"\s", "", text.upper()).replace("«", "<<").replace("‹", "<")
    return re.sub(r"[^A-Z0-9<]", "<", text)


def _card(
    text: str, before: tuple[str, float] | None, after: tuple[str, float] | None, today: date
) -> Mrz | None:
    match = CARD.match(text)
    if not match:
        return None
    birth, birth_check, _, expiry, expiry_check, country = match.groups()
    found = Mrz(
        birth=_birth(birth, birth_check, today),
        expiry=_expiry(expiry, expiry_check),
        country=country.translate(LETTERS),
    )
    if not found.birth and not found.expiry:
        return None
    if before and (first := CARD_NUMBER.match(before[0])):
        found.number = _number(first[1], first[2], first[3])
    if after:
        _names(found, after, 30)
    return found


def _book(text: str, before: tuple[str, float] | None, today: date) -> Mrz | None:
    match = BOOK.match(text)
    if not match:
        return None
    number, number_check, country, birth, birth_check, _, expiry, expiry_check = match.groups()
    found = Mrz(
        number=_number(number, number_check),
        birth=_birth(birth, birth_check, today),
        expiry=_expiry(expiry, expiry_check),
        country=country.translate(LETTERS),
    )
    if not found.birth and not found.expiry:
        return None
    if before and re.match(r"^[PIAC]", before[0]):
        _names(found, (before[0][5:], before[1]), 39 if before[0].startswith("P") else 31)
    return found


def _number(text: str, check: str, rest: str = "") -> str | None:
    if check == "<" and (more := re.match(r"^([A-Z0-9]+)([0-9OQDILZSBG])(?:<|$)", rest)):
        # Numéro de plus de neuf caractères : la suite et son contrôle sont plus loin.
        text, check = text + more[1], more[2]
    check = check.translate(DIGITS)
    for candidate in dict.fromkeys((text, text.replace("O", "0"), text[:1] + _digits(text[1:]))):
        if check_digit(candidate) == check and (number := candidate.strip("<")):
            return number.replace("<", "")
    return None


def _digits(text: str) -> str:
    return text.translate(DIGITS)


def _day(text: str, check: str) -> tuple[int, int, int] | None:
    text, check = _digits(text), _digits(check)
    if not text.isdigit() or check_digit(text) != check:
        return None
    return int(text[:2]), int(text[2:4]), int(text[4:])


def _birth(text: str, check: str, today: date) -> date | None:
    parts = _day(text, check)
    if not parts:
        return None
    recent = _date(2000 + parts[0], parts[1], parts[2])
    return recent if recent and recent <= today else _date(1900 + parts[0], parts[1], parts[2])


def _expiry(text: str, check: str) -> date | None:
    parts = _day(text, check)
    return _date(2000 + parts[0], parts[1], parts[2]) if parts else None


def _date(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _names(found: Mrz, row: tuple[str, float], size: int) -> None:
    text, score = row
    match = NAMES.match(re.sub(r"[0-9]", lambda item: item[0].translate(LETTERS), text))
    if not match:
        return
    found.last_name = match[1].replace("<", " ")
    found.first_name = match[2].replace("<", " ") if match[2] else None
    found.truncated = match.end() >= size - 1
    found.names_score = score
