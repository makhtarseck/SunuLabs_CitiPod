"""Périphériques de la borne, et leur version simulée.

Chaque périphérique déclare une liste fermée d'opérations. Toute autre demande est refusée :
l'agent n'exécute jamais une commande système venue de la console opérateur (§4.11).
Un vrai périphérique remplace sa classe simulée sans changer le reste de l'agent : voir ipp.py et
escl.py.
"""

import base64
from collections.abc import Callable
from dataclasses import dataclass, field
from enum import StrEnum
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field


class PeripheralType(StrEnum):
    SCANNER = "SCANNER"
    PRINTER = "PRINTER"
    CAMERA = "CAMERA"


class PeripheralStatus(StrEnum):
    READY = "READY"
    UNAVAILABLE = "UNAVAILABLE"
    ERROR = "ERROR"


class DeviceError(Exception):
    """Panne du périphérique. Le code est technique et ne contient aucune donnée."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


class DeviceMissing(Exception):
    """Périphérique débranché ou éteint."""


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Target(Strict):
    kind: Literal["FIELD", "SUPPORTING"]
    code: str


class ScanParameters(Strict):
    target: Target
    color: bool
    resolution: Literal[150, 200, 300]


class CaptureParameters(Strict):
    target: Target


class PrintParameters(Strict):
    # Le document vient toujours de l'API, jamais d'un chemin ou d'une adresse.
    document: Literal["receipt", "delivered"]
    attachmentId: str | None = None
    copies: Annotated[int, Field(ge=1, le=3)]


@dataclass
class Peripheral:
    """Un périphérique et son état. Les tests s'en servent aussi pour simuler une panne."""

    type: PeripheralType
    label: str
    status: PeripheralStatus = field(default=PeripheralStatus.READY)
    failure: str | None = field(default=None)

    def refresh(self) -> None:
        """Relit l'état de l'appareil. Une simulation n'en change pas seule."""

    def check(self) -> None:
        if self.status is PeripheralStatus.UNAVAILABLE:
            raise DeviceMissing
        if self.failure:
            raise DeviceError(self.failure)


class Scanner(Peripheral):
    def scan(self, parameters: ScanParameters) -> bytes:
        self.check()
        mode = "couleur" if parameters.color else "gris"
        return simple_pdf(f"Numerisation simulee, {mode}, {parameters.resolution} ppp", *SPECIMEN)


class Camera(Peripheral):
    def capture(self, _: CaptureParameters) -> bytes:
        self.check()
        return SIMULATED_PHOTO


@dataclass
class Printer(Peripheral):
    printed: list[int] = field(default_factory=list)

    def print(self, parameters: PrintParameters, document: bytes) -> None:
        self.check()
        if not document.startswith(b"%PDF-"):
            raise DeviceError("INVALID_DOCUMENT")
        # Le document n'est pas gardé : seulement le nombre de copies.
        self.printed.append(parameters.copies)


def simulated_peripherals() -> list[Peripheral]:
    return [
        Scanner(PeripheralType.SCANNER, "Scanner simulé"),
        Printer(PeripheralType.PRINTER, "Imprimante simulée"),
        Camera(PeripheralType.CAMERA, "Caméra simulée"),
    ]


Detection = Callable[[], list[Peripheral]]


# Pièce fictive : le vrai lecteur de pièces la lit, sans donnée d'une vraie personne.
SPECIMEN = (
    "SPECIMEN SANS VALEUR",
    "Nom : EXEMPLE",
    "Prenoms : Personne",
    "Date de naissance : 01/01/2000",
    "Lieu de naissance : DAKAR",
)


def simple_pdf(*lines: str) -> bytes:
    """PDF d'une page, valide, avec des lignes de texte ASCII sans parenthèses."""
    shown = " ".join(f"({line}) Tj T*" for line in lines)
    stream = f"BT /F1 14 Tf 28 TL 60 780 Td {shown} ET".encode("ascii")
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R"
        b" /Resources << /Font << /F1 5 0 R >> >> >>",
        b"<< /Length %d >>\nstream\n%s\nendstream" % (len(stream), stream),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    content = b"%PDF-1.4\n"
    offsets = []
    for number, item in enumerate(objects, start=1):
        offsets.append(len(content))
        content += b"%d 0 obj\n%s\nendobj\n" % (number, item)
    table = b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
    return content + (
        b"xref\n0 6\n0000000000 65535 f \n%strailer\n<< /Size 6 /Root 1 0 R >>\n"
        b"startxref\n%d\n%%%%EOF\n" % (table, len(content))
    )


# Silhouette dessinée, et non le portrait d'une personne.
SIMULATED_PHOTO = base64.b64decode(
    "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVt"
    "VkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/wAALCABgAGABAREA/8QAGgABAAMBAQEAAAAAAAAAAAAAAAQFBgMBAv/E"
    "ADAQAAIBAwIEAwcEAwAAAAAAAAABAgMEEQUhEjFBYVFxoRMUIlKBkeEjMjPRQsHw/9oACAEBAAA/ANCAAAAAAAAc"
    "K15b0HirVinnGOb+yPKV9bVpcNOtHOcYe2fLPMkAAAAFNquozVR29CTjwv4pp758EVALHTdRnRqRpVpOVKTSTb/Z"
    "+C/AAAOV1W93tqlXbMY7Z8enqZQAGl0ut7axp8swXA8dvxglgAAiaqnLT6ySbeE9vNGaABf6GmrKTaaTqNrvsixA"
    "AB8zhGpCUJLMZLDXYytejO3rSpVMcUXvg5g9hCVScYRWZSeEu5qrWj7vbU6W2Yx3x49fU6gAAES+sKd5FZfBUXKa"
    "WdvApa2mXVF/xuazjMN/TmeUtOuqssKjKKzu5rhx9y4sNNhaPjm1OrjnjaPl/ZOAAABwubujaxzVmk8bRW7f0IFT"
    "XIKX6dCUljnKWP7PIa5FyXHQaj1allk62v6F1tTnifyS2f5JIAABVapqXs80LeXx8pTX+PZdylbcpOUm228tvqeA"
    "FtpuqOMlSuptxb+Gcny8+xdAAEHVrp29twwbVSo8Jrour/7xM6AAC80W6dSnKhNtygsxz8vh9P8AZaAAzWqVvbX1"
    "TniD4Fnt+ckQAAHW1re73NOrviMt8eHX0NWADINuUnKTbbeW31PAAADV2rcrSjKTbbpxbb67HU//2Q=="
)
