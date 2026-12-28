"""Informations imprimées en clair, retrouvées par leur libellé et non par leur place.

La présentation exacte des pièces varie d'une version à l'autre : on cherche « Lieu de naissance »,
puis la valeur écrite à sa suite, en dessous, ou à sa droite.
"""

import re
import unicodedata
from dataclasses import dataclass
from datetime import date
from difflib import SequenceMatcher

from citipod_ocr.engine import Line

# Les plus longs d'abord, pour que « Nom » ne prenne pas la place de « Nom de famille ».
LABELS: dict[str, tuple[str, ...]] = {
    "lastName": ("NOM DE FAMILLE", "SURNAME", "NOM"),
    "firstName": ("GIVEN NAMES", "PRENOMS", "PRENOM"),
    "birth": ("DATE ET LIEU DE NAISSANCE",),
    "birthDate": ("DATE DE NAISSANCE", "DATE OF BIRTH", "NEE LE", "NE LE"),
    "birthPlace": ("LIEU DE NAISSANCE", "PLACE OF BIRTH"),
    "nationality": ("NATIONALITE", "NATIONALITY"),
    "documentNumber": (
        "NUMERO DE LA CARTE D IDENTITE",
        "N DE LA CARTE D IDENTITE",
        "NUMERO DE LA CARTE",
        "N DE LA CARTE",
        "NUMERO DU DOCUMENT",
        "NUMERO DU PERMIS",
        "PASSEPORT N",
        "PASSPORT NO",
        "N DU PERMIS",
        "PERMIS N",
        "CARTE N",
    ),
    "issueDate": ("DATE DE DELIVRANCE", "DATE OF ISSUE", "DELIVREE LE", "DELIVRE LE"),
    "expiryDate": ("DATE D EXPIRATION", "DATE OF EXPIRY", "EXPIRE LE", "VALABLE JUSQU AU"),
    # Libellés à reconnaître pour ne jamais les prendre pour une valeur.
    "": (
        "ADRESSE DU DOMICILE",
        "CENTRE D ENREGISTREMENT",
        "INFORMATIONS ELECTORALES",
        "REPUBLIQUE DU SENEGAL",
        "CARTE D IDENTITE CEDEAO",
        "CARTE D IDENTITE",
        "NUMERO D ELECTEUR",
        "BUREAU DE VOTE",
        "LIEU DE VOTE",
        "DEPARTEMENT",
        "PROFESSION",
        "SIGNATURE",
        "AUTORITE",
        "COMMUNE",
        "ADRESSE",
        "TAILLE",
        "REGION",
        "SEXE",
        "SEX",
        "NIN",
    ),
}
ORDERED = sorted(
    ((label, name) for name, labels in LABELS.items() for label in labels),
    key=lambda item: -len(item[0]),
)
DAY = re.compile(r"(?<!\d)(\d{2})\s?[/.\- ]\s?(\d{2})\s?[/.\- ]\s?(\d{4})(?!\d)")
NAME = re.compile(r"^[^\W\d_]+(?:[ '’.-]+[^\W\d_]+)*\.?$")


@dataclass(frozen=True)
class Printed:
    value: str
    score: float


@dataclass(frozen=True)
class Tagged:
    line: Line
    name: str | None
    rest: str


def simplify(text: str) -> str:
    """Majuscules sans accent ni ponctuation, pour comparer deux écritures du même mot."""
    plain = unicodedata.normalize("NFKD", text.upper().replace("º", " ").replace("°", " "))
    plain = "".join(char for char in plain if not unicodedata.combining(char))
    return " ".join(re.sub(r"[^A-Z0-9]", " ", plain).split())


def _tag(line: Line) -> Tagged:
    # « Nom / Surname » : le premier libellé suffit.
    head, _, tail = line.text.partition("/")
    text = line.text
    if tail and _exact(simplify(head)) is not None and _exact(simplify(tail)) is not None:
        text = head
    words = simplify(text)
    if (name := _exact(words)) is not None:
        return Tagged(line, name, "")
    for label, name in ORDERED:
        if words.startswith(f"{label} "):
            rest = _after(text, label)
            # « Nom EXEMPLE » se lit, mais un mot court sans deux-points doit rester prudent.
            if rest is not None:
                return Tagged(line, name, rest)
    return Tagged(line, None, "")


def _exact(words: str) -> str | None:
    for label, name in ORDERED:
        if words == label:
            return name
        # Deux lettres d'écart au plus : au-delà, la ligne porte aussi une valeur.
        near = len(label) >= 7 and abs(len(words) - len(label)) <= 2
        if near and SequenceMatcher(None, words, label).ratio() >= 0.85:
            return name
    return None


def _after(text: str, label: str) -> str | None:
    """Ce qui suit le libellé, avec ses accents."""
    for end in range(1, len(text) + 1):
        if simplify(text[:end]) == label and (end == len(text) or not text[end].isalnum()):
            return text[end:].lstrip(" :.°º-") or None
    return None


def labels_found(lines: list[Line]) -> int:
    return sum(1 for line in lines if _tag(line).name)


def find_printed(lines: list[Line], today: date) -> dict[str, Printed]:
    tagged = [_tag(line) for line in lines]
    values = [item.line for item in tagged if item.name is None]
    found: dict[str, Printed] = {}
    for item in tagged:
        if not item.name or item.name in found:
            continue
        candidates = (
            [Line(item.rest, item.line.score, *_place(item.line))]
            if item.rest
            else _near(item.line, values)
        )
        for value, score in _read(item.name, candidates, values, tagged, today):
            found.setdefault(value[0], Printed(value[1], score))
    return found


def _place(line: Line) -> tuple[float, float, float, float]:
    return line.left, line.top, line.right, line.bottom


def _near(label: Line, values: list[Line]) -> list[Line]:
    """La valeur en dessous, sinon celle de droite."""
    size = label.height
    below = [
        item
        for item in values
        if label.middle < item.middle
        and item.top - label.bottom < 1.2 * size
        and abs(item.left - label.left) < 3 * size
    ]
    if below:
        return [min(below, key=lambda item: item.middle)]
    beside = [
        item
        for item in values
        if abs(item.middle - label.middle) < 0.6 * size and 0 <= item.left - label.right < 12 * size
    ]
    return [min(beside, key=lambda item: item.left)] if beside else []


def _read(
    name: str, candidates: list[Line], values: list[Line], tagged: list[Tagged], today: date
) -> list[tuple[tuple[str, str], float]]:
    if not candidates:
        return []
    line = candidates[0]
    text, score = line.text.strip(" :"), line.score
    if name in ("birthDate", "issueDate", "expiryDate"):
        day = _day(text)
        plausible = day and (name == "expiryDate" or day <= today)
        return [((name, day.isoformat()), score)] if day and plausible else []
    if name == "birth":
        day, place = _day(text), DAY.sub("", text).strip(" ,-à")
        both = [(("birthDate", day.isoformat()), score)] if day and day <= today else []
        return both + ([(("birthPlace", place), score)] if NAME.match(place) else [])
    if name == "documentNumber":
        number = re.sub(r"[^A-Z0-9]", "", text.upper())
        enough = 6 <= len(number) <= 20 and sum(char.isdigit() for char in number) >= 5
        return [((name, number), score)] if enough else []
    if not NAME.match(text) or len(text) < 2:
        return []
    if name == "firstName" and (more := _second_line(line, values, tagged)):
        # Peut-être le champ suivant, si son libellé n'a pas été lu : à vérifier par une personne.
        return [((name, f"{text} {more.text}"), min(score, more.score, 0.6))]
    return [((name, text), score)]


def _second_line(first: Line, values: list[Line], tagged: list[Tagged]) -> Line | None:
    size = first.height
    for item in sorted(values, key=lambda value: value.middle):
        if (
            first.middle + 0.6 * size < item.middle < first.middle + 1.6 * size
            and abs(item.left - first.left) < size
            and NAME.match(item.text)
        ):
            between = any(
                tag.name is not None and first.middle < tag.line.middle < item.middle
                for tag in tagged
            )
            return None if between else item
    return None


def _day(text: str) -> date | None:
    match = DAY.search(text)
    if not match:
        return None
    try:
        return date(int(match[3]), int(match[2]), int(match[1]))
    except ValueError:
        return None
