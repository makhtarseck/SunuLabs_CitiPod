"""Pièces fictives : un PDF de texte, sans image ni donnée d'une vraie personne."""

from citipod_ocr.mrz import check_digit

Text = tuple[float, float, float, str]

# Place (x, y depuis le bas), taille et texte. La carte n'occupe qu'un coin de la feuille.
FRONT: list[Text] = [
    (150, 700, 9, "RÉPUBLIQUE DU SÉNÉGAL - SPÉCIMEN"),
    (150, 685, 5, "N° de la carte d'identité"),
    (150, 676, 8, "1 01 20000201 00000 0"),
    (150, 665, 5, "Prénoms"),
    (150, 656, 8, "Aïssatou Personne"),
    (150, 645, 5, "Nom"),
    (150, 636, 8, "EXEMPLE"),
    (150, 625, 5, "Date de naissance"),
    (150, 616, 8, "01/02/2000"),
    (225, 625, 5, "Sexe"),
    (225, 616, 8, "F"),
    (150, 605, 5, "Lieu de naissance"),
    (150, 596, 8, "THIÈS"),
    (150, 585, 5, "Date de délivrance"),
    (150, 576, 8, "15/03/2020"),
    (240, 585, 5, "Date d'expiration"),
    (240, 576, 8, "14/03/2030"),
]


def card_zone(birth: str = "000201", number: str = "X00000000") -> list[str]:
    first = f"I<SEN{number}{check_digit(number)}".ljust(30, "<")
    second = f"{birth}{check_digit(birth)}F300314{check_digit('300314')}SEN".ljust(29, "<")
    checked = first[5:30] + second[:7] + second[8:15] + second[18:29]
    return [
        first,
        second + check_digit(checked),
        "EXEMPLE<<AISSATOU<PERSONNE".ljust(30, "<"),
    ]


def passport_zone() -> list[str]:
    number, birth, expiry = "A00000000", "900203", "300314"
    second = (
        f"{number}{check_digit(number)}SEN{birth}{check_digit(birth)}M{expiry}{check_digit(expiry)}"
    )
    return ["P<SENEXEMPLE<<AISSATOU<PERSONNE".ljust(44, "<"), second.ljust(43, "<") + "0"]


def zone_text(rows: list[str], x: float = 100, y: float = 420) -> list[Text]:
    return [(x, y - 14 * index, 11, row) for index, row in enumerate(rows)]


def specimen(texts: list[Text], rotate: int = 0) -> bytes:
    """Helvetica pour le texte, Courier pour la zone de lecture automatique."""
    parts = []
    for x, y, size, text in texts:
        font = "F2" if "<<" in text else "F1"
        safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        parts.append(f"BT /{font} {size} Tf {x} {y} Td ({safe}) Tj ET")
    stream = "\n".join(parts).encode("cp1252")
    fonts = b" ".join(
        b"/%s << /Type /Font /Subtype /Type1 /BaseFont /%s /Encoding /WinAnsiEncoding >>" % pair
        for pair in ((b"F1", b"Helvetica"), (b"F2", b"Courier"))
    )
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Rotate %d /Contents 4 0 R"
        b" /Resources << /Font << %s >> >> >>" % (rotate, fonts),
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
    ]
    content = b"%PDF-1.4\n"
    offsets = []
    for number, item in enumerate(objects, start=1):
        offsets.append(len(content))
        content += b"%d 0 obj\n%s\nendobj\n" % (number, item)
    table = b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    return content + (
        b"xref\n0 5\n0000000000 65535 f \n%strailer\n<< /Size 5 /Root 1 0 R >>\n"
        b"startxref\n%d\n%%%%EOF\n" % (table, len(content))
    )
