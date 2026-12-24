import pytest
from fastapi.testclient import TestClient

from citipod_device_agent.main import app
from citipod_device_agent.peripherals import CommandStatus, simulated_peripherals

client = TestClient(app)


def test_health() -> None:
    assert client.get("/health").json() == {"status": "ok"}


def test_lists_scanner_printer_and_camera() -> None:
    types = {item["type"] for item in client.get("/v1/peripherals").json()}
    assert types == {"SCANNER", "PRINTER", "CAMERA"}


@pytest.mark.parametrize("operation", ["rm -rf /", "print", ""])
def test_scanner_refuses_anything_outside_its_allow_list(operation: str) -> None:
    scanner = simulated_peripherals()[0]
    assert scanner.execute(operation) is CommandStatus.REFUSED
    assert scanner.execute("scan") is CommandStatus.COMPLETED


def test_unavailable_device_is_reported() -> None:
    camera = simulated_peripherals()[2]
    camera.available = False
    assert camera.execute("capture") is CommandStatus.DEVICE_UNAVAILABLE
