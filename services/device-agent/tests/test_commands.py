import asyncio
import json
from typing import Any

import httpx
import pytest

from citipod_device_agent.api import ApiClient
from citipod_device_agent.commands import Executor
from citipod_device_agent.identity import Settings, TerminalIdentity
from citipod_device_agent.peripherals import (
    Peripheral,
    PeripheralStatus,
    Printer,
    simulated_peripherals,
)

settings = Settings("http://api.test", "http://keycloak.test/token", "t", "secret", "http://k.test")
TARGET = {"kind": "SUPPORTING", "code": "cni"}
SCAN = {"target": TARGET, "color": True, "resolution": 200}
PRINT = {"document": "receipt", "copies": 2}


class FakeApi:
    """API en mémoire : note ce que l'agent envoie, et peut tomber en panne."""

    def __init__(self, *commands: dict[str, Any]) -> None:
        self.commands = list(commands)
        self.statuses: list[tuple[str, str | None]] = []
        self.results: list[tuple[str, bytes]] = []
        self.outages: dict[str, int] = {}
        self.refuse_result = False

    def handle(self, request: httpx.Request) -> httpx.Response:
        if request.url.host == "keycloak.test":
            return httpx.Response(200, json={"access_token": "agent", "expires_in": 300})
        action = request.url.path.rsplit("/", 1)[-1]
        if self.outages.get(action, 0) > 0:
            self.outages[action] -= 1
            return httpx.Response(503)
        match action:
            case "claim":
                return httpx.Response(200, json=self.commands)
            case "status":
                body = json.loads(request.content)
                self.statuses.append((body["status"], body.get("errorCode")))
            case "result":
                if self.refuse_result:
                    return httpx.Response(409)
                self.results.append((request.headers["content-type"], request.content))
            case "document":
                return httpx.Response(200, content=b"%PDF-1.7 recepisse")
        return httpx.Response(204)


def command(operation: str, label: str, parameters: dict[str, Any], **extra: Any) -> dict[str, Any]:
    return {
        "id": "c1",
        "terminalId": "t1",
        "sessionId": "s1",
        "operatorId": "o1",
        "peripheral": {"type": "SCANNER", "label": label},
        "operation": operation,
        "parameters": parameters,
        "expiresAt": "2026-12-28T10:00:00.000Z",
        "validForSeconds": 120,
        **extra,
    }


def run(api: FakeApi, peripherals: list[Peripheral] | None = None, times: int = 1) -> None:
    async def scenario() -> None:
        now = 0.0

        async def sleep(delay: float) -> None:
            nonlocal now
            now += delay

        async with httpx.AsyncClient(transport=httpx.MockTransport(api.handle)) as client:
            identity = TerminalIdentity(settings, client)
            executor = Executor(
                ApiClient(settings.api_url, identity, client),
                peripherals or simulated_peripherals(),
                clock=lambda: now,
                sleep=sleep,
            )
            for _ in range(times):
                await executor.run_pending()

    asyncio.run(scenario())


def test_scan_goes_through_every_step_and_sends_a_pdf() -> None:
    api = FakeApi(command("scan", "Scanner simulé", SCAN))
    run(api)
    assert api.statuses == [("ACCEPTED", None), ("RUNNING", None)]
    [(content_type, content)] = api.results
    assert content_type == "application/pdf"
    assert content.startswith(b"%PDF-")


def test_capture_sends_a_jpeg() -> None:
    api = FakeApi(command("capture", "Caméra simulée", {"target": TARGET}))
    run(api)
    assert api.results[0][1].startswith(b"\xff\xd8\xff")


@pytest.mark.parametrize(
    "parameters", [PRINT, {"document": "delivered", "attachmentId": "a1", "copies": 2}]
)
def test_print_reports_its_completion(parameters: dict[str, Any]) -> None:
    peripherals = simulated_peripherals()
    api = FakeApi(command("print", "Imprimante simulée", parameters))
    run(api, peripherals)
    assert api.statuses[-1] == ("COMPLETED", None)
    printer = peripherals[1]
    assert isinstance(printer, Printer)
    assert printer.printed == [2]


@pytest.mark.parametrize(
    ("operation", "label", "parameters"),
    [
        ("rm -rf /", "Scanner simulé", {}),
        ("print", "Scanner simulé", PRINT),
        ("scan", "Scanner simulé", {**SCAN, "resolution": 9999}),
        ("scan", "Scanner simulé", {**SCAN, "path": "/etc/passwd"}),
        ("print", "Imprimante simulée", {**PRINT, "copies": 100}),
        ("print", "Imprimante simulée", {**PRINT, "document": "/etc/passwd"}),
    ],
)
def test_anything_outside_the_allow_list_is_refused(
    operation: str, label: str, parameters: dict[str, Any]
) -> None:
    api = FakeApi(command(operation, label, parameters))
    run(api)
    assert api.statuses == [("REFUSED", None)]
    assert api.results == []


def test_the_same_command_never_runs_twice() -> None:
    peripherals = simulated_peripherals()
    run(FakeApi(command("print", "Imprimante simulée", PRINT)), peripherals, times=3)
    printer = peripherals[1]
    assert isinstance(printer, Printer)
    assert printer.printed == [2]


def test_missing_and_broken_devices_are_reported() -> None:
    peripherals = simulated_peripherals()
    peripherals[0].status = PeripheralStatus.UNAVAILABLE
    api = FakeApi(command("scan", "Scanner simulé", SCAN))
    run(api, peripherals)
    assert api.statuses[-1] == ("DEVICE_UNAVAILABLE", None)

    peripherals[1].failure = "PAPER_JAM"
    api = FakeApi(command("print", "Imprimante simulée", PRINT))
    run(api, peripherals)
    assert api.statuses[-1] == ("FAILED", "PAPER_JAM")

    api = FakeApi(command("scan", "Scanner débranché", SCAN))
    run(api, peripherals)
    assert api.statuses == [("DEVICE_UNAVAILABLE", None)]


def test_a_short_outage_does_not_lose_the_document() -> None:
    api = FakeApi(command("scan", "Scanner simulé", SCAN))
    api.outages = {"status": 1, "result": 3}
    run(api)
    assert len(api.results) == 1


def test_a_refused_document_ends_the_command() -> None:
    api = FakeApi(command("scan", "Scanner simulé", SCAN))
    api.refuse_result = True
    run(api)
    assert api.statuses[-1] == ("FAILED", "API_REFUSED")


def test_nothing_runs_after_the_deadline() -> None:
    peripherals = simulated_peripherals()
    api = FakeApi(command("print", "Imprimante simulée", PRINT, validForSeconds=0))
    run(api, peripherals)
    printer = peripherals[1]
    assert isinstance(printer, Printer)
    assert printer.printed == []
