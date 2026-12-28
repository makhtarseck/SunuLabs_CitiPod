"""Scanner réseau, par eSCL (Mopria, AirScan), sans pilote du fabricant."""

import logging
import time
import xml.etree.ElementTree as ET  # noqa: S405
from collections.abc import Callable
from dataclasses import dataclass, field
from urllib.parse import urljoin, urlsplit

import httpx

from citipod_device_agent.lan import PROBE, http_address, lan_client
from citipod_device_agent.peripherals import (
    DeviceError,
    DeviceMissing,
    PeripheralStatus,
    Scanner,
    ScanParameters,
)
from citipod_device_agent.raster import pdf_from_jpeg

logger = logging.getLogger(__name__)

# Une commande vaut deux minutes : il faut conclure, et le dire, avant qu'elle expire.
SCAN_SECONDS = 80
POLL_SECONDS = 1.0
MAX_XML = 1_000_000
# Feuille A4, en trois-centièmes de pouce.
A4 = (2480, 3508)

SETTINGS = """<?xml version="1.0" encoding="UTF-8"?>
<scan:ScanSettings xmlns:pwg="http://www.pwg.org/schemas/2010/12/sm" \
xmlns:scan="http://schemas.hp.com/imaging/escl/2011/05/03">
<pwg:Version>{version}</pwg:Version>
<pwg:ScanRegions><pwg:ScanRegion>
<pwg:Height>{height}</pwg:Height>
<pwg:ContentRegionUnits>escl:ThreeHundredthsOfInches</pwg:ContentRegionUnits>
<pwg:Width>{width}</pwg:Width><pwg:XOffset>0</pwg:XOffset><pwg:YOffset>0</pwg:YOffset>
</pwg:ScanRegion></pwg:ScanRegions>
<pwg:InputSource>{source}</pwg:InputSource>
<scan:ColorMode>{color}</scan:ColorMode>
<scan:XResolution>{dpi}</scan:XResolution><scan:YResolution>{dpi}</scan:YResolution>
<pwg:DocumentFormat>{mime}</pwg:DocumentFormat>
<scan:DocumentFormatExt>{mime}</scan:DocumentFormatExt>
</scan:ScanSettings>"""


@dataclass(frozen=True)
class Capabilities:
    version: str
    source: str
    width: int
    height: int
    formats: frozenset[str]
    resolutions: frozenset[int]


@dataclass
class NetworkScanner(Scanner):
    url: str = ""
    client: httpx.Client = field(default_factory=lan_client, repr=False)
    clock: Callable[[], float] = field(default=time.monotonic, repr=False)
    sleep: Callable[[float], None] = field(default=time.sleep, repr=False)

    def refresh(self) -> None:
        self.failure = None
        try:
            state = _texts(self._xml("ScannerStatus"), "State")
            stopped = "Stopped" in state[:1]
            self.status = PeripheralStatus.ERROR if stopped else PeripheralStatus.READY
            self.failure = "SCANNER_STOPPED" if stopped else None
        except DeviceMissing:
            self.status = PeripheralStatus.UNAVAILABLE
        except DeviceError as error:
            self.status, self.failure = PeripheralStatus.ERROR, error.code

    def capabilities(self) -> Capabilities:
        root = self._xml("ScannerCapabilities")
        platen = next(_find(root, "Platen"), None)
        # La vitre d'abord : une pièce d'identité ne passe pas dans un chargeur.
        source = root if platen is None else platen
        return Capabilities(
            version=next(iter(_texts(root, "Version")), "2.0"),
            source="Feeder" if platen is None else "Platen",
            width=min([A4[0], *_numbers(source, "MaxWidth")]),
            height=min([A4[1], *_numbers(source, "MaxHeight")]),
            formats=frozenset(
                _texts(source, "DocumentFormat") + _texts(source, "DocumentFormatExt")
            ),
            resolutions=frozenset(_numbers(source, "XResolution")),
        )

    def scan(self, parameters: ScanParameters) -> bytes:
        able = self.capabilities()
        dpi = min(
            able.resolutions,
            key=lambda item: abs(item - parameters.resolution),
            default=parameters.resolution,
        )
        settings = SETTINGS.format(
            version=able.version,
            width=able.width,
            height=able.height,
            source=able.source,
            color="RGB24" if parameters.color else "Grayscale8",
            dpi=dpi,
            mime="application/pdf" if "application/pdf" in able.formats else "image/jpeg",
        )
        deadline = self.clock() + SCAN_SECONDS
        job = self._start(settings, deadline)
        try:
            content = self._page(job, deadline)
        finally:
            # Sinon, certains scanners restent occupés, et la page y resterait lisible.
            self._close(job)
        if content.startswith(b"%PDF-"):
            return content
        if content.startswith(b"\xff\xd8\xff"):
            return pdf_from_jpeg(content, dpi)
        raise DeviceError("INVALID_DOCUMENT")

    def _start(self, settings: str, deadline: float) -> str:
        while True:
            response = self._request(
                "POST",
                f"{http_address(self.url)}/ScanJobs",
                content=settings.encode(),
                headers={"Content-Type": "text/xml"},
            )
            if response.status_code == 201 and (location := response.headers.get("location")):
                # Seul le chemin compte : l'appareil peut annoncer un autre nom que son adresse.
                return urljoin(http_address(self.url), urlsplit(location).path).rstrip("/")
            if response.status_code != 503:
                raise refusal(response)
            self._pause(deadline, "SCANNER_BUSY")

    def _page(self, job: str, deadline: float) -> bytes:
        while True:
            response = self._request("GET", f"{job}/NextDocument")
            if response.status_code == 200:
                return response.content
            if response.status_code != 503:
                if response.status_code in (404, 409, 410):
                    raise DeviceError("SCANNER_EMPTY")
                raise refusal(response)
            self._pause(deadline, "SCAN_TIMEOUT")

    def _close(self, job: str) -> None:
        try:
            self._request("DELETE", job, timeout=PROBE)
        except DeviceMissing:
            return

    def _pause(self, deadline: float, code: str) -> None:
        if self.clock() >= deadline:
            raise DeviceError(code)
        self.sleep(POLL_SECONDS)

    def _xml(self, name: str) -> ET.Element:
        response = self._request("GET", f"{http_address(self.url)}/{name}", timeout=PROBE)
        if response.status_code != 200:
            raise refusal(response)
        if len(response.content) > MAX_XML:
            raise DeviceError("INVALID_ANSWER")
        try:
            # L'analyseur de Python ne charge aucune ressource externe et borne les expansions.
            return ET.fromstring(response.content)  # noqa: S314
        except ET.ParseError:
            raise DeviceError("INVALID_ANSWER") from None

    def _request(
        self,
        method: str,
        url: str,
        content: bytes | None = None,
        headers: dict[str, str] | None = None,
        timeout: httpx.Timeout | None = None,
    ) -> httpx.Response:
        try:
            return self.client.request(
                method,
                url,
                content=content,
                headers=headers,
                timeout=timeout or self.client.timeout,
            )
        except httpx.TransportError:
            raise DeviceMissing from None


def refusal(response: httpx.Response) -> DeviceError:
    logger.warning("Scanner : réponse HTTP %s", response.status_code)
    return DeviceError("SCANNER_REFUSED")


def _find(root: ET.Element, name: str) -> "filter[ET.Element]":
    # Les préfixes XML varient selon les fabricants : seul le nom compte.
    return filter(lambda item: item.tag.rsplit("}", 1)[-1] == name, root.iter())


def _texts(root: ET.Element, name: str) -> list[str]:
    return [item.text.strip() for item in _find(root, name) if item.text]


def _numbers(root: ET.Element, name: str) -> list[int]:
    return [int(item) for item in _texts(root, name) if item.isdigit()]
