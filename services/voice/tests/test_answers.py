import pytest

from citipod_voice.answers import ANSWERS, choice, conversation
from citipod_voice.numbers import numbers


@pytest.mark.parametrize(
    ("said", "expected"),
    [
        ("vingt et un", [21]),
        ("soixante-dix-sept", [77]),
        ("quatre-vingt-dix-neuf", [99]),
        ("cent quatre-vingts", [180]),
        ("mille neuf cent quatre-vingt-dix", [1990]),
        ("deux mille un", [2001]),
        ("un deux trois", [1, 2, 3]),
        ("un certificat en trois exemplaires", [3]),
        ("juróom ñaar", [7]),
        ("fukk ak juróom benn", [16]),
        ("ñaar fukk ak ñett", [23]),
        ("fanweer", [30]),
        ("juróom ñett fukk", [80]),
        ("ñaari téeméer ak fukk", [210]),
        ("twenty one", [21]),
    ],
)
def test_numbers(said: str, expected: list[int]) -> None:
    assert numbers(said) == expected


@pytest.mark.parametrize(
    ("kind", "said", "expected"),
    [
        ("number", "Deux.", "2"),
        ("number", "Une seule, s'il vous plaît", "1"),
        ("number", "ñaari kayit", "2"),
        ("number", "deux ou trois", None),
        ("number", "D.", None),
        ("date", "Le 3 mars 1990.", "1990-03-03"),
        ("date", "le 1er janvier 2000", "2000-01-01"),
        ("date", "le premier août deux mille un", "2001-08-01"),
        ("date", "le 3 mars mille neuf cent quatre vingt dix", "1990-03-03"),
        ("date", "Ñaari fan ci sàttumbar 1985", None),
        ("date", "fukk ak ñaar ci oktoobar 1985", "1985-10-12"),
        ("date", "03/03/1990", "1990-03-03"),
        ("date", "3 mars quatre-vingt-dix", "1990-03-03"),
        ("date", "3 mars dix", None),
        ("date", "31 février 1990", None),
        ("date", "March 3rd, 1990", "1990-03-03"),
        ("phone", "77 123 45 67", "771234567"),
        ("phone", "7-7-1-2-3-4-5-6-7", "771234567"),
        (
            "phone",
            "soixante-dix-sept cent vingt-trois quarante-cinq soixante-sept",
            "771234567",
        ),
        ("phone", "+221 77 123 45 67", "771234567"),
        ("phone", "7 7 en 2 3 4 6 7", None),
        ("email", "awa.ndiaye arobase gmail point com", "awa.ndiaye@gmail.com"),
        ("email", "A.diayarobasjimil.com", None),
        ("checkbox", "Oui, je certifie.", "true"),
        ("checkbox", "Non, je ne suis pas d'accord.", "false"),
        ("checkbox", "Waaw", "true"),
        ("checkbox", "Déedéet", "false"),
        ("checkbox", "oui et non", None),
        ("checkbox", "peut-être", None),
        ("text", "Je m'appelle Aïssatou Diop.", "Aïssatou Diop"),
        ("text", "Mon nom de famille est Gueye.", "Gueye"),
        ("text", "Maa ngi tudd Awa Ndiaye", "Awa Ndiaye"),
        ("text", "nd i a y e", "NDIAYE"),
        ("text", "C'est pour un mariage.", "Pour un mariage"),
        ("text", "...", None),
        ("address", "J'habite à Pikine, rue 10, villa 24", "rue 10 villa 24, Pikine"),
        ("address", "Rue 10, villa 24", "Rue 10 villa 24"),
        ("idReference", "1 234 1990 00123", "1234199000123"),
        ("idReference", "A un deux trois quatre cinq six sept huit", "A12345678"),
        ("idReference", "Mon numéro est le 1 234 1990 00123", "1234199000123"),
        ("idReference", "en 2, 3, 4, 5, 6, 7, 8.", None),
        ("idReference", "je ne sais pas", None),
    ],
)
def test_answers(kind: str, said: str, expected: str | None) -> None:
    assert ANSWERS[kind](said) == expected


REASONS = [
    ("administratif", "Démarche administrative"),
    ("scolaire", "Inscription scolaire"),
    ("autre", "Autre"),
]


@pytest.mark.parametrize(
    ("said", "expected"),
    [
        ("Inscription scolaire.", "scolaire"),
        ("c'est pour une inscription scolère", "scolaire"),
        ("scolaire", "scolaire"),
        ("un autre motif", "autre"),
        ("démarche administrative ou inscription scolaire", None),
        ("je ne sais pas", None),
    ],
)
def test_choice(said: str, expected: str | None) -> None:
    assert choice(said, REASONS) == expected


@pytest.mark.parametrize(
    "said",
    [
        "Je m'appelle Awa Ndiaye, je suis née le 3 mars 1990 à Kaolack",
        "Mon nom est Ndiaye, mon prénom est Awa. Née à Kaolack le 3 mars 1990",
        "Maa ngi tudd Awa Ndiaye. Juddu naa ci Kaolack, 3 mars 1990",
    ],
)
def test_conversation(said: str) -> None:
    assert conversation(said) == {
        "lastName": "Ndiaye",
        "firstName": "Awa",
        "birthDate": "1990-03-03",
        "birthPlace": "Kaolack",
    }


def test_conversation_keeps_only_what_is_said() -> None:
    assert conversation("Bonjour, je voudrais un certificat") == {}
