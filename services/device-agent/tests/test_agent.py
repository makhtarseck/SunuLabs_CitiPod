import asyncio
import time
import tomllib
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from citipod_device_agent import __version__
from citipod_device_agent.identity import Settings, TerminalIdentity
from citipod_device_agent.main import create_app

ORIGIN = "http://citoyen.test"
SECRET = "secret-de-la-borne"
settings = Settings("http://api.test", "http://keycloak.test/token", "terminal-1", SECRET, ORIGIN)


def services(token_status: int = 200, api_status: int = 200) -> httpx.AsyncClient:
    """Keycloak et l'API, simulés."""

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "keycloak.test":
            return httpx.Response(token_status, json={"access_token": "agent", "expires_in": 300})
        assert request.url.path == "/v1/agent/kiosk-token"
        assert request.headers["authorization"] == "Bearer agent"
        expires_at = int((time.time() + 300) * 1000)
        return httpx.Response(api_status, json={"accessToken": "ecran", "expiresAt": expires_at})

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def keycloak(status: int = 200, calls: list[httpx.Request] | None = None) -> httpx.AsyncClient:
    def handler(request: httpx.Request) -> httpx.Response:
        if calls is not None:
            calls.append(request)
        number = len(calls or [])
        return httpx.Response(status, json={"access_token": f"jeton-{number}", "expires_in": 300})

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


client = TestClient(create_app(settings, services(), linked=False))


def test_health() -> None:
    assert client.get("/health").json() == {"status": "ok"}


def test_lists_scanner_printer_and_camera() -> None:
    types = {item["type"] for item in client.get("/v1/peripherals").json()}
    assert types == {"SCANNER", "PRINTER", "CAMERA"}


def test_kiosk_receives_its_own_token_never_the_agent_one() -> None:
    response = client.get("/v1/token", headers={"Origin": ORIGIN})
    assert response.status_code == 200
    assert response.json()["accessToken"] == "ecran"
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert response.headers["cache-control"] == "no-store"
    assert SECRET not in response.text
    assert SECRET not in repr(settings)


@pytest.mark.parametrize("headers", [{}, {"Origin": "http://pirate.test"}])
def test_token_is_refused_to_other_origins(headers: dict[str, str]) -> None:
    response = client.get("/v1/token", headers=headers)
    assert response.status_code == 403
    assert "access-control-allow-origin" not in response.headers


@pytest.mark.parametrize(("token_status", "api_status"), [(401, 200), (200, 403), (200, 500)])
def test_a_refusal_does_not_leak_details(token_status: int, api_status: int) -> None:
    refused = TestClient(create_app(settings, services(token_status, api_status), linked=False))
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


def test_version_matches_the_package() -> None:
    project = tomllib.loads((Path(__file__).parents[1] / "pyproject.toml").read_text())
    assert project["project"]["version"] == __version__
