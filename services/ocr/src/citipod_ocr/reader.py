"""Croise le texte imprimé et la MRZ, et donne à chaque valeur une confiance honnête.

Sous 0,8, l'API la signale « à vérifier ». Dans tous les cas, une personne confirme.
"""

import time
from datetime import date

from citipod_ocr.contract import DocumentType, Reading
from citipod_ocr.engine import Line, upright_readings
from citipod_ocr.mrz import Mrz, find_mrz
from citipod_ocr.pages import Unreadable, load_pages
from citipod_ocr.printed import Printed, find_printed, labels_found, simplify

# L'API abandonne à 20 s : on rend ce qui est déjà lu.
SECONDS = 12.0
AGREED, CONTROLLED, ALONE, DOUBTFUL = 0.99, 0.97, 0.9, 0.5
NATIONALITIES = {
    "BEN": "Béninoise",
    "BFA": "Burkinabè",
    "CIV": "Ivoirienne",
    "CPV": "Cap-verdienne",
    "GHA": "Ghanéenne",
    "GIN": "Guinéenne",
    "GMB": "Gambienne",
    "GNB": "Bissau-guinéenne",
    "LBR": "Libérienne",
    "MLI": "Malienne",
    "MRT": "Mauritanienne",
    "NER": "Nigérienne",
    "NGA": "Nigériane",
    "SEN": "Sénégalaise",
    "SLE": "Sierra-léonaise",
    "TGO": "Togolaise",
}


def read_document(
    content: bytes, document_type: DocumentType, today: date | None = None
) -> list[Reading]:
    today = today or date.today()
    end = time.monotonic() + SECONDS

    def expired() -> bool:
        return time.monotonic() > end

    def useful(lines: list[Line]) -> int:
        return labels_found(lines) + (3 if find_mrz(lines, today) else 0)

    printed: dict[str, Printed] = {}
    mrz: Mrz | None = None
    empty = True
    for page in load_pages(content):
        if expired():
            break
        lines = upright_readings(page, useful, expired)
        empty = empty and not lines
        for name, value in find_printed(lines, today).items():
            printed.setdefault(name, value)
        mrz = mrz or find_mrz(lines, today)
    if empty:
        raise Unreadable
    if document_type is DocumentType.OTHER:
        kept = ("documentNumber", "issueDate")
        return [_alone(name, printed[name]) for name in kept if name in printed]
    return combine(printed, mrz, document_type, today)


def combine(
    printed: dict[str, Printed], mrz: Mrz | None, document_type: DocumentType, today: date
) -> list[Reading]:
    zone = mrz or Mrz()
    readings = [
        _name("lastName", printed.get("lastName"), zone.last_name, False, zone.names_score),
        _name(
            "firstName",
            printed.get("firstName"),
            zone.first_name,
            zone.truncated,
            zone.names_score,
        ),
        _checked(
            "birthDate", printed.get("birthDate"), zone.birth.isoformat() if zone.birth else None
        ),
        _plain("birthPlace", printed),
        _nationality(printed, zone.country),
        _number(printed.get("documentNumber"), zone.number, document_type),
        _plain("issueDate", printed),
        _checked(
            "expiryDate",
            printed.get("expiryDate"),
            zone.expiry.isoformat() if zone.expiry else None,
        ),
    ]
    found = {item.name: item for item in readings if item}
    if "birthDate" not in found:
        return list(found.values())
    # Deux dates qui se contredisent : l'une des deux est mal lue, on ne sait pas laquelle.
    birth = found["birthDate"].value
    for name in ("issueDate", "expiryDate"):
        if name in found and found[name].value <= birth:
            _doubt(found[name])
            _doubt(found["birthDate"])
    # L'année n'a que deux chiffres dans la MRZ : un enfant peut être un centenaire.
    if "birthDate" not in printed and today.year - int(birth[:4]) < 15:
        _doubt(found["birthDate"])
    return list(found.values())


def _doubt(reading: Reading) -> None:
    reading.confidence = min(reading.confidence, DOUBTFUL)


def _alone(name: str, item: Printed) -> Reading:
    """Rien ne confirme un texte imprimé seul : un chiffre pris pour un autre reste possible."""
    return Reading(name=name, value=item.value, confidence=round(ALONE * item.score, 2))


def _plain(name: str, printed: dict[str, Printed]) -> Reading | None:
    return _alone(name, printed[name]) if name in printed else None


def _checked(name: str, item: Printed | None, controlled: str | None) -> Reading | None:
    if controlled is None:
        return _alone(name, item) if item else None
    if item is None:
        return Reading(name=name, value=controlled, confidence=CONTROLLED)
    if item.value == controlled:
        return Reading(name=name, value=controlled, confidence=AGREED)
    # Même jour, autre siècle : le texte imprimé donne l'année entière.
    century = name.endswith("Date") and item.value[2:] == controlled[2:]
    value = item.value if century else controlled
    return Reading(name=name, value=value, confidence=DOUBTFUL)


def _name(
    name: str, item: Printed | None, zone: str | None, truncated: bool, score: float
) -> Reading | None:
    """La MRZ n'a ni accent ni chiffre de contrôle pour les noms : le texte imprimé prime."""
    if item is None:
        if zone is None:
            return None
        confidence = DOUBTFUL if truncated else round(ALONE * score, 2)
        return Reading(name=name, value=zone, confidence=confidence)
    if zone is None:
        return _alone(name, item)
    visible = simplify(item.value)
    same = visible == zone or (truncated and visible.startswith(zone))
    return Reading(name=name, value=item.value, confidence=CONTROLLED if same else DOUBTFUL)


def _nationality(printed: dict[str, Printed], country: str | None) -> Reading | None:
    if country in NATIONALITIES:
        return Reading(name="nationality", value=NATIONALITIES[country], confidence=ALONE)
    return _plain("nationality", printed)


def _number(item: Printed | None, zone: str | None, kind: DocumentType) -> Reading | None:
    # Une carte peut porter deux numéros différents : celui qui est nommé au recto est le bon.
    if kind is DocumentType.PASSPORT or item is None or item.value == zone:
        return _checked("documentNumber", item, zone)
    return _alone("documentNumber", item)
