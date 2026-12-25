import asyncio

import httpx
import pytest
from fastapi.testclient import TestClient

from citipod_device_agent.identity import Settings, TerminalIdentity
from citipod_device_agent.main import create_app
from citipod_device_agent.peripherals import CommandStatus, simulated_peripherals

ORIGIN = "http://citoyen.test"
SECRET = "secret-de-la-borne"
settings = Settings("http://keycloak.test/token", "terminal-1", SECRET, ORIGIN)


def keycloak(status: int = 200, calls: list[httpx.Request] | None = None) -> httpx.AsyncClient:
    def handler(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request)
        number = len(calls or [])
        return httpx.Response(status, json={"access_token": f"jeton-{number}", "expires_in": 300})

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


client = TestClient(create_app(settings, keycloak()))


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


def test_kiosk_receives_a_short_token_but_never_the_secret() -> None:
    response = client.get("/v1/token", headers={"Origin": ORIGIN})
    assert response.status_code == 200
    assert response.json()["accessToken"] == "jeton-0"
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert response.headers["cache-control"] == "no-store"
    assert SECRET not in response.text
    assert SECRET not in repr(settings)


@pytest.mark.parametrize("headers", [{}, {"Origin": "http://pirate.test"}])
def test_token_is_refused_to_other_origins(headers: dict[str, str]) -> None:
    response = client.get("/v1/token", headers=headers)
    assert response.status_code == 403
    assert "access-control-allow-origin" not in response.headers


def test_keycloak_refusal_does_not_leak_details() -> None:
    refused = TestClient(create_app(settings, keycloak(status=401)))
    response = refused.get("/v1/token", headers={"Origin": ORIGIN})
    assert response.status_code == 503
    assert SECRET not in response.text


def test_token_is_reused_then_renewed_before_expiry() -> None:
    async def scenario() -> None:
        calls: list[httpx.Request] = []
        now = 1000.0
        identity = TerminalIdentity(settings, keycloak(calls=calls), clock=lambda: now)
        first = await identity.token()
        now += 200
        assert await identity.token() is first
        now += 60
        assert (await identity.token()).value != first.value
        assert len(calls) == 2

    asyncio.run(scenario())
