"""Imprimante réseau, par IPP (RFC 8010 et 8011), sans pilote du fabricant.

Le PDF part tel quel si l'imprimante sait le lire. Sinon, ses pages sont converties en images dans
un format qu'elle annonce.
"""

import logging
import struct
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field

import httpx

from citipod_device_agent import raster
from citipod_device_agent.lan import PROBE, http_address, lan_client
from citipod_device_agent.peripherals import (
    DeviceError,
    DeviceMissing,
    PeripheralStatus,
    Printer,
    PrintParameters,
)

logger = logging.getLogger(__name__)

PRINT_JOB, CANCEL_JOB, GET_JOB, GET_PRINTER = 0x0002, 0x0008, 0x0009, 0x000B
OPERATION_GROUP, JOB_GROUP, END = 0x01, 0x02, 0x03
INTEGER, ENUM, RESOLUTION, RANGE = 0x21, 0x23, 0x32, 0x33
NAME, KEYWORD, URI, CHARSET, LANGUAGE, MIME = 0x42, 0x44, 0x45, 0x47, 0x48, 0x49

NOT_FOUND = 0x0406
JOB_CANCELED, JOB_ABORTED, JOB_COMPLETED = 7, 8, 9
PRINTER_STOPPED = 5
A4 = "iso_a4_210x297mm"

# Une commande vaut deux minutes : il faut conclure, et le dire, avant qu'elle expire.
PRINT_SECONDS = 80
POLL_SECONDS = 1.0

# Du mot employé par l'imprimante au code affiché à l'opérateur.
REASONS = {
    "media-empty": "PAPER_EMPTY",
    "media-needed": "PAPER_EMPTY",
    "input-tray-missing": "PAPER_EMPTY",
    "media-jam": "PAPER_JAM",
    "cover-open": "COVER_OPEN",
    "door-open": "COVER_OPEN",
    "interlock-open": "COVER_OPEN",
    "marker-supply-empty": "INK_EMPTY",
    "toner-empty": "INK_EMPTY",
}

type Value = int | str | bytes | tuple[int, ...]
type Attributes = dict[str, list[Value]]


def attribute(tag: int, name: str, value: str | int) -> bytes:
    data = struct.pack(">i", value) if isinstance(value, int) else value.encode()
    key = name.encode()
    return struct.pack(">BH", tag, len(key)) + key + struct.pack(">H", len(data)) + data


def decode(content: bytes) -> tuple[int, Attributes]:
    """Statut et attributs d'une réponse, tous groupes confondus."""
    try:
        status = struct.unpack_from(">H", content, 2)[0]
        attributes: Attributes = {}
        values: list[Value] = []
        position = 8
        while (tag := content[position]) != END:
            position += 1
            if tag < 0x10:
                continue
            size = struct.unpack_from(">H", content, position)[0]
            name = content[position + 2 : position + 2 + size].decode()
            position += 2 + size
            size = struct.unpack_from(">H", content, position)[0]
            data = content[position + 2 : position + 2 + size]
            position += 2 + size
            if name:
                values = attributes.setdefault(name, [])
            values.append(_value(tag, data))
    except (IndexError, struct.error, UnicodeDecodeError):
        raise DeviceError("INVALID_ANSWER") from None
    return status, attributes


def _value(tag: int, data: bytes) -> Value:
    if tag in (INTEGER, ENUM):
        return int(struct.unpack(">i", data)[0])
    if tag == RANGE:
        return struct.unpack(">ii", data)
    if tag == RESOLUTION:
        return struct.unpack(">iib", data)
    return data.decode(errors="replace") if tag >= 0x40 else data


def texts(attributes: Attributes, name: str) -> list[str]:
    return [item for item in attributes.get(name, []) if isinstance(item, str)]


def number(attributes: Attributes, name: str) -> int | None:
    return next((item for item in attributes.get(name, []) if isinstance(item, int)), None)


def reason_of(attributes: Attributes, name: str) -> str | None:
    """Ce qui bloque l'imprimante. Un simple avertissement, comme « encre faible », est ignoré."""
    for item in texts(attributes, name):
        word = item.removesuffix("-error").removesuffix("-report")
        if not item.endswith("-warning") and word in REASONS:
            return REASONS[word]
    return None


@dataclass
class NetworkPrinter(Printer):
    url: str = ""
    client: httpx.Client = field(default_factory=lan_client, repr=False)
    clock: Callable[[], float] = field(default=time.monotonic, repr=False)
    sleep: Callable[[float], None] = field(default=time.sleep, repr=False)

    def refresh(self) -> None:
        try:
            self._apply(self.describe())
        except DeviceMissing:
            self.status, self.failure = PeripheralStatus.UNAVAILABLE, None
        except DeviceError as error:
            self.status, self.failure = PeripheralStatus.ERROR, error.code

    def describe(self) -> Attributes:
        status, attributes = self._send(GET_PRINTER, timeout=PROBE)
        if status >= 0x0400:
            raise DeviceError("PRINTER_REFUSED")
        return attributes

    def print(self, parameters: PrintParameters, document: bytes) -> None:
        if not document.startswith(b"%PDF-"):
            raise DeviceError("INVALID_DOCUMENT")
        attributes = self.describe()
        self._apply(attributes)
        self.check()
        deadline = self.clock() + PRINT_SECONDS
        limits = [item for item in attributes.get("copies-supported", []) if type(item) is tuple]
        together = any(item[1] >= parameters.copies for item in limits)
        options = attribute(INTEGER, "copies", parameters.copies) if together else b""
        if A4 in texts(attributes, "media-supported"):
            options += attribute(KEYWORD, "media", A4)
        # Les pages d'un même exemplaire restent ensemble.
        for _ in range(1 if together else parameters.copies):
            for mime, content in printable(attributes, document):
                self._job(mime, content, options, deadline)
        self.printed.append(parameters.copies)

    def _apply(self, attributes: Attributes) -> None:
        reason = reason_of(attributes, "printer-state-reasons")
        stopped = number(attributes, "printer-state") == PRINTER_STOPPED
        self.failure = reason or ("PRINTER_STOPPED" if stopped else None)
        self.status = PeripheralStatus.ERROR if self.failure else PeripheralStatus.READY

    def _job(self, mime: str, content: bytes, options: bytes, deadline: float) -> None:
        status, attributes = self._send(
            PRINT_JOB,
            # Aucun numéro de dossier : le nom du travail s'affiche sur l'imprimante.
            attribute(NAME, "job-name", "CitiPod") + attribute(MIME, "document-format", mime),
            options,
            content,
        )
        job = number(attributes, "job-id")
        if status >= 0x0400 or job is None:
            logger.warning("Imprimante : travail refusé, statut IPP %#06x", status)
            raise DeviceError("PRINTER_REFUSED")
        try:
            self._wait(job, deadline)
        except (DeviceError, DeviceMissing):
            # Sans cela, la feuille sortirait plus tard, devant une autre personne.
            self._cancel(job)
            raise

    def _wait(self, job: int, deadline: float) -> None:
        reason = None
        while self.clock() < deadline:
            status, attributes = self._send(GET_JOB, attribute(INTEGER, "job-id", job))
            state = number(attributes, "job-state")
            # Beaucoup d'imprimantes oublient un travail dès qu'il est terminé.
            if status == NOT_FOUND or state == JOB_COMPLETED:
                return
            reason = reason_of(attributes, "job-printer-state-reasons") or reason_of(
                self.describe(), "printer-state-reasons"
            )
            if state in (JOB_CANCELED, JOB_ABORTED):
                raise DeviceError(reason or "PRINT_ABORTED")
            if reason:
                raise DeviceError(reason)
            self.sleep(POLL_SECONDS)
        raise DeviceError("PRINT_TIMEOUT")

    def _cancel(self, job: int) -> None:
        try:
            self._send(CANCEL_JOB, attribute(INTEGER, "job-id", job), timeout=PROBE)
        except (DeviceError, DeviceMissing):
            return

    def _send(
        self,
        operation: int,
        extra: bytes = b"",
        job: bytes = b"",
        document: bytes = b"",
        timeout: httpx.Timeout | None = None,
    ) -> tuple[int, Attributes]:
        # L'ordre des trois premiers attributs, puis de l'identifiant, est imposé par la norme.
        head = (
            struct.pack(">BBHIB", 1, 1, operation, 1, OPERATION_GROUP)
            + attribute(CHARSET, "attributes-charset", "utf-8")
            + attribute(LANGUAGE, "attributes-natural-language", "fr")
            + attribute(URI, "printer-uri", self.url)
        )
        user = attribute(NAME, "requesting-user-name", "CitiPod")
        if operation in (GET_JOB, CANCEL_JOB):
            body = head + extra + user
        else:
            body = head + user + extra
        body += bytes([JOB_GROUP]) + job if job else b""
        try:
            response = self.client.post(
                http_address(self.url),
                content=body + bytes([END]) + document,
                headers={"Content-Type": "application/ipp"},
                timeout=timeout or self.client.timeout,
            )
        except httpx.TransportError:
            # « from None » : l'exception d'origine peut contenir le document.
            raise DeviceMissing from None
        if response.status_code == 426:
            raise DeviceError("TLS_REQUIRED")
        if response.status_code != 200:
            logger.warning("Imprimante : réponse HTTP %s", response.status_code)
            raise DeviceError("PRINTER_REFUSED")
        return decode(response.content)


def printable(attributes: Attributes, document: bytes) -> Iterator[tuple[str, bytes]]:
    """Le document dans le meilleur format accepté : un seul envoi, ou un par page en JPEG."""
    formats = texts(attributes, "document-format-supported")
    if "application/pdf" in formats:
        yield "application/pdf", document
    elif "image/pwg-raster" in formats:
        found = attributes.get("pwg-raster-document-resolution-supported", [])
        dpi = raster.best_resolution([item[0] for item in found if type(item) is tuple])
        yield "image/pwg-raster", raster.pwg(raster.pages(document, dpi), dpi)
    elif "image/urf" in formats:
        words = [item[2:] for item in texts(attributes, "urf-supported") if item.startswith("RS")]
        found_dpi = [int(item) for word in words for item in word.split("-") if item.isdigit()]
        dpi = raster.best_resolution(found_dpi)
        yield "image/urf", raster.urf(raster.pages(document, dpi), dpi)
    elif "image/jpeg" in formats:
        for page in raster.pages(document, raster.DPI):
            yield "image/jpeg", raster.jpeg(page)
    else:
        raise DeviceError("UNSUPPORTED_FORMAT")
