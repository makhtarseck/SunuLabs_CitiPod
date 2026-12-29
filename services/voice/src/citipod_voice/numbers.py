"""Nombres dits en toutes lettres, en français, en wolof ou en anglais, réécrits en chiffres.

Une phrase wolofe contient souvent des nombres français : les trois langues se lisent ensemble.
"""

import re
import unicodedata

UNITS = {
    **{"zero": 0, "un": 1, "une": 1, "deux": 2, "trois": 3, "quatre": 4, "cinq": 5, "six": 6},
    **{"sept": 7, "huit": 8, "neuf": 9, "dix": 10, "onze": 11, "douze": 12, "treize": 13},
    **{"quatorze": 14, "quinze": 15, "seize": 16, "vingt": 20, "vingts": 20, "trente": 30},
    **{"quarante": 40, "cinquante": 50, "soixante": 60},
    **{"benn": 1, "naar": 2, "naari": 2, "nett": 3, "netti": 3, "neent": 4, "neenti": 4},
    **{"juroom": 5, "juroomi": 5, "fanweer": 30},
    **{"one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "seven": 7, "eight": 8, "nine": 9},
    **{"ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15},
    **{"sixteen": 16, "seventeen": 17, "eighteen": 18, "nineteen": 19, "twenty": 20},
    **{"thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80},
    **{"ninety": 90},
}
HUNDREDS = {"cent", "cents", "teemeer", "teemeeri", "hundred"}
THOUSANDS = {"mille", "junni", "thousand"}
LINKS = {"et", "ak", "and"}
# « un certificat », « benn kayit » : un article, sauf s'il est seul.
ARTICLES = {"un", "une", "benn"}


def fold(text: str) -> str:
    """Sans accent ni majuscule. « ñ » et « ŋ » deviennent « n », « ë » devient « e »."""
    plain = unicodedata.normalize("NFD", text.lower().replace("ŋ", "n").replace("’", "'"))
    return "".join(char for char in plain if not unicodedata.combining(char))


class _Number:
    """Nombre en cours de lecture. `add` refuse le mot qui commence un autre nombre."""

    def __init__(self) -> None:
        self.thousands = 0
        self.rest: int | None = None
        self.last = ""
        self.linked = False

    @property
    def value(self) -> int:
        return self.thousands + (self.rest or 0)

    def add(self, word: str) -> bool:
        accepted = self._add(word)
        if accepted:
            self.last, self.linked = word, False
        return accepted

    def _add(self, word: str) -> bool:
        rest = self.rest
        if word in THOUSANDS:
            if self.thousands:
                return False
            self.thousands, self.rest = (rest or 1) * 1000, None
            return True
        if word in HUNDREDS:
            if rest is not None and not 1 <= rest <= 9:
                return False
            self.rest = (rest or 1) * 100
            return True
        if word == "fukk":
            unit = (rest or 0) % 10
            if rest is None or (self.linked and rest % 100 == 0):
                self.rest = (rest or 0) + 10
            elif 2 <= unit and rest % 100 < 10:
                self.rest = rest + unit * 9
            else:
                return False
            return True
        number = UNITS[word]
        if rest is None:
            self.rest = number
            return True
        if not self._follows(rest, number):
            return False
        # « quatre-vingts » multiplie, tout le reste s'ajoute.
        self.rest = rest + (76 if number == 20 and rest % 100 == 4 else number)
        return True

    def _follows(self, rest: int, number: int) -> bool:
        tens = rest % 100
        if number == 0 or rest == 0:
            return False
        if self.last.startswith("juroom") and number <= 4:
            return True
        if tens == 0:
            return True
        if number == 20:
            return self.last == "quatre"
        if number < 10:
            return (
                (tens in (10, 70, 90) and 7 <= number)
                or (tens % 10 == 0 and tens != 10)
                or (tens == 10 and self.linked)
            )
        return number <= 16 and tens in (60, 80)


def spell_digits(text: str) -> str:
    """Le texte, sans accent ni ponctuation, où chaque nombre est écrit en chiffres."""
    words = re.findall(r"\d+|[a-z@]+|[.+]", fold(text).replace("1er", "1"))
    output: list[str] = []
    current: _Number | None = None
    link = ""

    def close() -> None:
        nonlocal current, link
        if current:
            output.append(
                current.last
                if current.last in ARTICLES and current.value == 1
                else str(current.value)
            )
        if link:
            output.append(link)
        current, link = None, ""

    for word in words:
        if word in UNITS or word in HUNDREDS or word in THOUSANDS or word == "fukk":
            if current:
                current.linked = bool(link)
                if current.add(word):
                    link = ""
                    continue
            close()
            current = _Number()
            current.add(word)
        elif word in LINKS and current and not link:
            link = word
        else:
            close()
            output.append(word)
    close()
    # Dans une suite de chiffres, « un » en est un : le perdre fausserait un numéro sans que rien ne
    # le signale.
    for index, word in enumerate(output):
        around = output[max(0, index - 1) : index + 2]
        if word in ARTICLES and any(other.isdigit() for other in around):
            output[index] = "1"
    return " ".join(output)


def numbers(text: str) -> list[int]:
    words = spell_digits(text).split()
    found = [int(word) for word in words if word.isdigit()]
    return found or [1 for word in words if word in ARTICLES][:1]
