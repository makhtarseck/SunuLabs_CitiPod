"""Pilotes réseau, contre une imprimante et un scanner en mémoire."""

import io
import struct
from collections.abc import Callable

import httpx
import pytest
from PIL import Image

from citipod_device_agent import ipp, raster
from citipod_device_agent.escl import NetworkScanner
from citipod_device_agent.identity import Settings
from citipod_device_agent.ipp import NetworkPrinter
from citipod_device_agent.lan import InvalidAddress, http_address
from citipod_device_agent.main import configured_peripherals
from citipod_device_agent.peripherals import (
    DeviceError,
    DeviceMissing,
    PeripheralStatus,
    PeripheralType,
    PrintParameters,
    ScanParameters,
    Target,
    simple_pdf,
)

COPY = PrintParameters(document="receipt", copies=1)
SCAN = ScanParameters(target=Target(kind="SUPPORTING", code="cni"), color=True, resolution=200)
PDF = simple_pdf("Recepisse")


class Clock:
    now = 0.0

    def __call__(self) -> float:
        return self.now

    def sleep(self, delay: float) -> None:
        self.now += delay


class FakePrinter:
    def __init__(self, *formats: str, state: int = 3, reasons: str = "none") -> None:
        self.formats = formats
        self.state, self.reasons = state, reasons
        self.job_states = [5, 9]
        self.job_status = 0
        self.copies = 1
        self.jobs: list[tuple[str, bytes]] = []
        self.requests: list[bytes] = []
        self.cancelled = 0

    def handle(self, request: httpx.Request) -> httpx.Response:
        assert str(request.url) == "http://imprimante.test:631/ipp/print"
        assert request.headers["content-type"] == "application/ipp"
        self.requests.append(request.content)
        operation = struct.unpack_from(">H", request.content, 2)[0]
        status, body = 0, b""
        if operation == ipp.GET_PRINTER:
            body = ipp.attribute(ipp.ENUM, "printer-state", self.state)
            body += ipp.attribute(ipp.KEYWORD, "printer-state-reasons", self.reasons)
            for index, item in enumerate(self.formats):
                name = "" if index else "document-format-supported"
                body += ipp.attribute(ipp.MIME, name, item)
            body += struct.pack(">BH16sHii", ipp.RANGE, 16, b"copies-supported", 8, 1, self.copies)
        elif operation == ipp.PRINT_JOB:
            mime = next(item for item in self.formats if item.encode() in request.content)
            self.jobs.append((mime, request.content))
            body = ipp.attribute(ipp.INTEGER, "job-id", len(self.jobs))
        elif operation == ipp.GET_JOB:
            status = self.job_status
            state = self.job_states.pop(0) if len(self.job_states) > 1 else self.job_states[0]
            body = ipp.attribute(ipp.ENUM, "job-state", state)
        elif operation == ipp.CANCEL_JOB:
            self.cancelled += 1
        head = struct.pack(">BBHI", 1, 1, status, 1)
        return httpx.Response(200, content=head + b"\x04" + body + b"\x03")

    def printer(self) -> NetworkPrinter:
        clock = Clock()
        return NetworkPrinter(
            PeripheralType.PRINTER,
            "Imprimante",
            url="ipp://imprimante.test/ipp/print",
            client=httpx.Client(transport=httpx.MockTransport(self.handle)),
            clock=clock,
            sleep=clock.sleep,
        )


def test_the_pdf_is_sent_untouched_to_a_printer_that_reads_it() -> None:
    fake = FakePrinter("image/jpeg", "application/pdf")
    printer = fake.printer()
    printer.print(COPY, PDF)
    [(mime, content)] = fake.jobs
    assert mime == "application/pdf"
    assert content.endswith(b"\x03" + PDF)
    assert printer.printed == [1]
    assert fake.cancelled == 0


@pytest.mark.parametrize(
    ("mime", "start"),
    [
        ("image/pwg-raster", b"RaS2PwgRaster\0"),
        ("image/urf", b"UNIRAST\0\0\0\0\x01"),
        ("image/jpeg", b"\xff\xd8\xff"),
    ],
)
def test_the_page_is_converted_otherwise(mime: str, start: bytes) -> None:
    fake = FakePrinter(mime)
    fake.printer().print(COPY, PDF)
    assert start in fake.jobs[0][1]


def test_an_unknown_format_is_not_printed_as_garbage() -> None:
    fake = FakePrinter("application/octet-stream")
    with pytest.raises(DeviceError, match="UNSUPPORTED_FORMAT"):
        fake.printer().print(COPY, PDF)
    assert fake.jobs == []


@pytest.mark.parametrize(("supported", "jobs"), [(1, 3), (99, 1)])
def test_copies_do_not_depend_on_the_printer(supported: int, jobs: int) -> None:
    fake = FakePrinter("application/pdf")
    fake.copies = supported
    fake.printer().print(PrintParameters(document="receipt", copies=3), PDF)
    assert len(fake.jobs) == jobs


def test_a_blocked_printer_says_why_and_receives_nothing() -> None:
    fake = FakePrinter("application/pdf", state=5, reasons="media-empty-error")
    printer = fake.printer()
    printer.refresh()
    assert (printer.status, printer.failure) == (PeripheralStatus.ERROR, "PAPER_EMPTY")
    with pytest.raises(DeviceError, match="PAPER_EMPTY"):
        printer.print(COPY, PDF)
    assert fake.jobs == []
    # Papier remis : l'imprimante revient seule.
    fake.state, fake.reasons = 3, "toner-low-warning"
    printer.refresh()
    assert (printer.status, printer.failure) == (PeripheralStatus.READY, None)


@pytest.mark.parametrize(
    ("states", "reasons", "code"),
    [([5], "none", "PRINT_TIMEOUT"), ([8], "none", "PRINT_ABORTED")],
)
def test_a_failed_print_is_cancelled(states: list[int], reasons: str, code: str) -> None:
    fake = FakePrinter("application/pdf", reasons=reasons)
    fake.job_states = states
    printer = fake.printer()
    with pytest.raises(DeviceError, match=code):
        printer.print(COPY, PDF)
    assert fake.cancelled == 1
    assert printer.printed == []


def test_a_forgotten_job_is_finished() -> None:
    fake = FakePrinter("application/pdf")
    fake.job_status = ipp.NOT_FOUND
    fake.printer().print(COPY, PDF)
    assert fake.cancelled == 0


def refuse(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("éteint", request=request)


def test_devices_turned_off_are_unavailable() -> None:
    client = httpx.Client(transport=httpx.MockTransport(refuse))
    printer = NetworkPrinter(PeripheralType.PRINTER, "I", url="ipp://i.test", client=client)
    scanner = NetworkScanner(PeripheralType.SCANNER, "S", url="http://s.test/eSCL", client=client)
    for device in (printer, scanner):
        device.refresh()
        assert device.status is PeripheralStatus.UNAVAILABLE
    with pytest.raises(DeviceMissing):
        printer.print(COPY, PDF)
    with pytest.raises(DeviceMissing):
        scanner.scan(SCAN)


@pytest.mark.parametrize("content", [b"", b"\x01\x01\x00\x00\x00\x00\x00\x01\x04\x47\x00"])
def test_a_truncated_answer_is_an_error(content: bytes) -> None:
    with pytest.raises(DeviceError, match="INVALID_ANSWER"):
        ipp.decode(content)


def unpack(data: bytes, width: int) -> list[bytes]:
    """Décompresse, pour vérifier qu'aucun pixel n'est perdu."""
    lines, position = [], 0
    while position < len(data):
        repeated = data[position] + 1
        position += 1
        line = b""
        while len(line) < width:
            line += data[position + 1 : position + 2] * (data[position] + 1)
            position += 2
        assert len(line) == width
        lines += [line] * repeated
    return lines


def test_compression_keeps_every_pixel() -> None:
    [sheet] = raster.pages(PDF, 100)
    assert sheet.size == (827, 1169)
    # La page n'est pas blanche : le texte a été dessiné.
    assert sheet.getextrema() == (0, 255)
    assert b"".join(unpack(raster.compress(sheet), sheet.width)) == sheet.tobytes()


CAPABILITIES = """<?xml version="1.0"?><s:ScannerCapabilities xmlns:s="urn:s" xmlns:p="urn:p">
<p:Version>2.63</p:Version><s:Platen><s:PlatenInputCaps><s:MaxWidth>2550</s:MaxWidth>
<s:MaxHeight>3300</s:MaxHeight><p:DocumentFormat>{mime}</p:DocumentFormat>
<s:XResolution>300</s:XResolution><s:XResolution>600</s:XResolution></s:PlatenInputCaps></s:Platen>
<s:Adf><s:MaxHeight>4200</s:MaxHeight></s:Adf></s:ScannerCapabilities>"""


def jpeg() -> bytes:
    output = io.BytesIO()
    Image.new("RGB", (60, 80), "white").save(output, "JPEG")
    return output.getvalue()


def scanner(
    mime: str, page: Callable[[int], httpx.Response], calls: list[str], busy: int = 0
) -> NetworkScanner:
    tries = 0

    def handle(request: httpx.Request) -> httpx.Response:
        nonlocal tries
        assert request.url.host == "scanner.test"
        calls.append(f"{request.method} {request.url.path}")
        match request.url.path.rsplit("/", 1)[-1]:
            case "ScannerCapabilities":
                return httpx.Response(200, text=CAPABILITIES.format(mime=mime))
            case "ScanJobs":
                tries += 1
                if tries <= busy:
                    return httpx.Response(503)
                body = request.content.decode()
                assert "<pwg:Height>3300<" in body
                assert "<scan:XResolution>300<" in body
                assert f"<pwg:DocumentFormat>{mime}<" in body
                # Beaucoup de scanners annoncent ici leur nom, pas leur adresse.
                location = "http://HP123.local/eSCL/ScanJobs/7"
                return httpx.Response(201, headers={"Location": location})
            case "NextDocument":
                tries += 1
                return page(tries)
        return httpx.Response(200)

    clock = Clock()
    return NetworkScanner(
        PeripheralType.SCANNER,
        "Scanner",
        url="http://scanner.test/eSCL",
        client=httpx.Client(transport=httpx.MockTransport(handle)),
        clock=clock,
        sleep=clock.sleep,
    )


@pytest.mark.parametrize(("mime", "content"), [("application/pdf", PDF), ("image/jpeg", jpeg())])
def test_a_page_is_scanned_as_a_pdf(mime: str, content: bytes) -> None:
    calls: list[str] = []
    device = scanner(
        mime,
        lambda n: httpx.Response(200, content=content) if n > 3 else httpx.Response(503),
        calls,
    )
    assert device.scan(SCAN).startswith(b"%PDF-")
    assert calls[-1] == "DELETE /eSCL/ScanJobs/7"


@pytest.mark.parametrize(
    ("answer", "busy", "code"),
    [
        (404, 0, "SCANNER_EMPTY"),
        (500, 0, "SCANNER_REFUSED"),
        (503, 0, "SCAN_TIMEOUT"),
        (200, 999, "SCANNER_BUSY"),
    ],
)
def test_a_scan_that_fails_says_why(answer: int, busy: int, code: str) -> None:
    calls: list[str] = []
    device = scanner("application/pdf", lambda _: httpx.Response(answer), calls, busy)
    with pytest.raises(DeviceError, match=code):
        device.scan(SCAN)
    assert (calls[-1] == "DELETE /eSCL/ScanJobs/7") is (busy == 0)


def test_addresses() -> None:
    assert http_address("ipp://10.0.0.5/ipp/print") == "http://10.0.0.5:631/ipp/print"
    assert http_address("ipps://10.0.0.5:443/") == "https://10.0.0.5:443"
    assert http_address("http://10.0.0.5/eSCL") == "http://10.0.0.5/eSCL"
    for wrong in ("192.168.1.50", "file:///etc/passwd", "ipp://", "ipp://a:port/"):
        with pytest.raises(InvalidAddress):
            http_address(wrong)


def test_only_configured_devices_are_real(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("API_URL", "KEYCLOAK_TOKEN_URL", "TERMINAL_CLIENT_ID", "KIOSK_ORIGIN"):
        monkeypatch.setenv(name, "http://x.test")
    monkeypatch.setenv("TERMINAL_CLIENT_SECRET", "secret")
    monkeypatch.setenv("PRINTER_URL", "")
    labels = [item.label for item in configured_peripherals(Settings.from_env())]
    assert labels == ["Scanner simulé", "Imprimante simulée", "Caméra simulée"]
    monkeypatch.setenv("PRINTER_URL", "ipp://10.0.0.5/ipp/print")
    monkeypatch.setenv("SCANNER_URL", "http://10.0.0.5/eSCL")
    labels = [item.label for item in configured_peripherals(Settings.from_env())]
    assert labels == ["Scanner réseau", "Imprimante réseau", "Caméra simulée"]
    monkeypatch.setenv("PRINTER_URL", "192.168.1.50")
    with pytest.raises(SystemExit, match="PRINTER_URL"):
        Settings.from_env()
