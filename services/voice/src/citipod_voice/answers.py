"""Du texte entendu à la valeur d'un champ, par des règles écrites : aucun modèle n'interprète.

Ce qui n'est pas compris n'est pas deviné : la réponse est alors vide, et la personne recommence.
"""

import re
from collections.abc import Callable
from datetime import date
from difflib import SequenceMatcher

from .hints import CITIES
from .numbers import fold, numbers, spell_digits

MONTHS = [
    {"janvier", "samwiye", "samwie", "january"},
    {"fevrier", "fewriye", "fewrie", "february"},
    {"mars", "march"},
    {"avril", "awril", "april"},
    {"mai", "mee", "me", "may"},
    {"juin", "suwe", "suwen", "june"},
    {"juillet", "sulet", "suliye", "july"},
    {"aout", "ut", "uut", "august"},
    {"septembre", "sattumbar", "satumbar", "september"},
    {"octobre", "oktoobar", "oktobar", "october"},
    {"novembre", "nowambar", "nowembar", "november"},
    {"decembre", "desambar", "desembar", "december"},
]
MONTH = {name: number for number, names in enumerate(MONTHS, 1) for name in names}
_NAMES = "|".join(sorted(MONTH, key=len, reverse=True))
DATES = [
    re.compile(
        rf"\b(?P<d>\d{{1,2}}|premier) (?:(?:de|du|bu|ci|of) )?(?P<m>{_NAMES}) "
        r"(?:(?:de|bu|ci|at|atum) )*(?P<y>\d{4}|\d\d)\b"
    ),
    re.compile(rf"\b(?P<m>{_NAMES}) (?P<d>\d{{1,2}})(?: (?:st|nd|rd|th))? (?P<y>\d{{4}})\b"),
    re.compile(r"\b(?P<d>\d{1,2}) (?P<m>\d{1,2}) (?P<y>\d{4})\b"),
]

YES = {"oui", "ouais", "yes", "waaw", "waaaw", "waw", "waawaw", "wawaw"}
NO = {"non", "no", "deedeet", "dedeet", "deedet", "dedet", "deet"}
AGREE = {"accord", "accepte", "certifie", "confirme", "agree", "confirm", "nangu", "ok"}
NOT = {"pas", "not", "refuse", "bugguma", "nanguwuma"}

# Ce qui précède la réponse, et n'en fait pas partie.
LEADS = re.compile(
    r"^(?:(?:alors|euh|bonjour|donc|oui)[ ,]+)*"
    r"(?:je m[' ]appelle|moi c[' ]est|c[' ]est|je suis née? (?:à|a)|je viens de|"
    r"j[' ]habite(?: (?:à|a|au|aux))?|j[' ]ai|"
    r"(?:mon|mes|ma|le|la) (?:nom de famille|noms?|prénoms?|adresse|numéro)"
    r"(?: de \w+)? (?:est|sont|c[' ]est)(?: le)?|"
    r"maa ?ng(?:i|ee) (?:tudd?u?|dëkk ci|dekk ci)|"
    r"sama (?:tur|sant|adrees)(?: wi)?(?: (?:mooy|moo di|moy))?|dama sant|"
    r"my (?:last |first )?name is|i live in|it[' ]s)\s+",
    re.IGNORECASE,
)


def clean(text: str) -> str:
    return re.sub(r"\s+", " ", text.replace("’", "'")).strip(' .,;:!?…«»"')


def free_text(text: str) -> str | None:
    """Réponse libre, sans sa formule d'introduction. Un mot épelé est recollé."""
    answer = clean(LEADS.sub("", clean(text)))
    letters = re.findall(r"\w+", answer)
    single = sum(len(part) == 1 and part.isalpha() for part in letters)
    if single >= 3 and all(len(part) <= 2 for part in letters):
        return "".join(letters).upper()
    return answer[:1].upper() + answer[1:] or None


def number(text: str) -> str | None:
    found = numbers(text)
    return str(found[0]) if len(found) == 1 else None


def day(text: str) -> str | None:
    words = re.sub(r" [.]", "", spell_digits(text))
    for pattern in DATES:
        if not (found := pattern.search(words)):
            continue
        year = int(found["y"])
        # « quatre-vingt-dix » : 1990. « Dix » pourrait être 1910 ou 2010, on ne devine pas.
        if year < 100:
            if year <= 30:
                return None
            year += 1900
        month = MONTH.get(found["m"]) or int(found["m"])
        try:
            return date(year, month, 1 if found["d"] == "premier" else int(found["d"])).isoformat()
        except ValueError:
            return None
    return None


def phone(text: str) -> str | None:
    words = spell_digits(text)
    digits = "".join(re.findall(r"\d+", words))
    digits = re.sub(r"^(?:00)?221(?=\d{9}$)", "", digits)
    if re.fullmatch(r"(?:7[05678]|3[03])\d{7}", digits):
        return digits
    # Numéro étranger : seulement s'il est dit en entier, avec son indicatif.
    return digits if re.fullmatch(r"00\d{9,13}", digits) else None


def email(text: str) -> str | None:
    address = fold(clean(text))
    address = re.sub(r"\s*\b(?:arobase|arobas|at)\b\s*", "@", address)
    address = re.sub(r"\s*\b(?:point|dot)\b\s*", ".", address)
    address = re.sub(r"\s*\btiret\b\s*", "-", address).replace(" ", "")
    return address if re.fullmatch(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+", address, re.ASCII) else None


def reference(text: str) -> str | None:
    """Numéro de pièce : des chiffres, avec parfois une lettre dite à part.

    Un mot en trop est sans doute un chiffre mal entendu : le numéro serait amputé, donc refusé.
    """
    parts = spell_digits(LEADS.sub("", clean(text))).split()
    if any(len(part) > 1 and not part.isdigit() for part in parts):
        return None
    value = "".join(part for part in parts if part.isalnum()).upper()
    return value if sum(char.isdigit() for char in value) >= 5 else None


def yes_or_no(text: str) -> str | None:
    words = set(re.findall(r"[a-z]+", fold(text)))
    refuses = bool(words & (NO | NOT))
    agrees = bool(words & YES) or bool(words & AGREE) and not refuses
    return None if agrees == refuses else "true" if agrees else "false"


def address(text: str) -> str | None:
    """« voie, ville ». Sans ville connue, le texte est rendu sans virgule : l'API le refuse."""
    parts = [part.strip() for part in (free_text(text) or "").split(",") if part.strip()]
    cities = {fold(city): city for city in CITIES}
    for index, part in enumerate(parts):
        city = cities.get(fold(re.sub(r"^(?:à|a) ", "", part, flags=re.IGNORECASE)))
        if city and len(parts) > 1:
            return f"{' '.join(parts[:index] + parts[index + 1 :])}, {city}"
    return " ".join(parts) or None


def choice(text: str, options: list[tuple[str, str]]) -> str | None:
    """L'option citée, à une petite faute près. Deux options possibles : aucune."""
    heard = re.findall(r"\w+", fold(text))
    scores: list[tuple[float, str]] = []
    for value, label in options:
        wanted = re.findall(r"\w+", fold(label))
        size = len(wanted)
        windows = [" ".join(heard[i : i + size]) for i in range(max(1, len(heard) - size + 1))]
        goal = " ".join(wanted)
        best = max(SequenceMatcher(None, goal, window).ratio() for window in windows)
        # Un mot propre à cette option suffit : « scolaire » pour « Inscription scolaire ».
        others = {
            word
            for other, name in options
            if other != value
            for word in re.findall(r"\w+", fold(name))
        }
        own = {word for word in wanted if len(word) >= 5} - others
        scores.append((max(best, 0.9 if own & set(heard) else 0.0), value))
    scores.sort(reverse=True)
    if not scores or scores[0][0] < 0.75:
        return None
    return None if len(scores) > 1 and scores[0][0] - scores[1][0] < 0.1 else scores[0][1]


ANSWERS: dict[str, Callable[[str], str | None]] = {
    "text": free_text,
    "number": number,
    "date": day,
    "address": address,
    "phone": phone,
    "email": email,
    "checkbox": yes_or_no,
    "idReference": reference,
}

_WORD = r"[^\W\d_][\w'-]*"
_STOP = r"(?!(?:et|je|j|né|née|le|la|mon|ma|ak|sama|juddu|maa|and|i|my|born)\b)"
_PERSON = rf"((?:{_STOP}{_WORD})(?: {_STOP}{_WORD}){{0,3}})"
FULL_NAME = re.compile(
    rf"(?:je m[' ]appelle|maa ?ng(?:i|ee) tudd?u?|my name is) {_PERSON}", re.IGNORECASE
)
LAST_NAME = re.compile(
    rf"(?:mon nom(?: de famille)?(?: est| c[' ]est)|sama sant(?: wi)?(?: mooy| moo di)?|dama sant|"
    rf"my last name is) {_PERSON}",
    re.IGNORECASE,
)
FIRST_NAME = re.compile(
    rf"(?:mes prénoms sont|mon prénom(?: est| c[' ]est)|my first name is) {_PERSON}", re.IGNORECASE
)
BORN = re.compile(r"\b(?:née?|juddoo?|juddu|born)\b(.*)", re.IGNORECASE)
PLACE = re.compile(rf"(?:\bà|\bci|\bin) ({_WORD}(?:[ -]{_WORD})?)", re.IGNORECASE)


def conversation(text: str) -> dict[str, str]:
    """Plusieurs informations dites d'un coup. Seules les tournures connues sont retenues."""
    said = re.sub(r"\s+", " ", text.replace("’", "'")).strip()
    found: dict[str, str] = {}
    if (match := FULL_NAME.search(said)) and len(names := match[1].split()) > 1:
        # Usage courant : le nom de famille en dernier.
        found["firstName"], found["lastName"] = " ".join(names[:-1]), names[-1]
    if match := LAST_NAME.search(said):
        found["lastName"] = match[1]
    if match := FIRST_NAME.search(said):
        found["firstName"] = match[1]
    if match := BORN.search(said):
        if born := day(match[1]):
            found["birthDate"] = born
        cities = {fold(city): city for city in CITIES}
        for place in PLACE.findall(match[1]):
            whole, first = fold(place), fold(place.split()[0])
            if city := cities.get(whole) or cities.get(first):
                found["birthPlace"] = city
                break
    return found
