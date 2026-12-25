"""La connexion elle-même, contre un vrai serveur Socket.IO local."""

import asyncio
import contextlib
import socket

import httpx
import pytest
import socketio
import uvicorn

from citipod_device_agent.api import ApiClient
from citipod_device_agent.commands import Executor
from citipod_device_agent.identity import Settings, TerminalIdentity
from citipod_device_agent.link import Link
from citipod_device_agent.peripherals import simulated_peripherals


@pytest.fixture(autouse=True)
def fast_retry(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("citipod_device_agent.link.RETRY_SECONDS", 0.05)


async def until(condition: "asyncio.Event") -> None:
    await asyncio.wait_for(condition.wait(), 10)


def test_link_reports_wakes_up_and_comes_back() -> None:
    async def scenario() -> None:
        reports = 0
        claims = 0
        progress = asyncio.Event()

        def handler(request: httpx.Request) -> httpx.Response:
            nonlocal reports, claims
            if request.url.path.endswith("/peripherals"):
                reports += 1
                return httpx.Response(204)
            if request.url.path.endswith("/claim"):
                claims += 1
                progress.set()
                return httpx.Response(200, json=[])
            return httpx.Response(200, json={"access_token": "agent", "expires_in": 300})

        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        url = f"http://127.0.0.1:{port}"
        server = socketio.AsyncServer(async_mode="asgi")
        tokens: list[str] = []
        sids: list[str] = []

        @server.event  # type: ignore[untyped-decorator]
        async def connect(sid: str, _: object, auth: dict[str, str]) -> None:
            sids.append(sid)
            tokens.append(auth["token"])

        web = uvicorn.Server(
            uvicorn.Config(socketio.ASGIApp(server), host="127.0.0.1", port=port, log_level="error")
        )
        settings = Settings(url, "http://keycloak.test/token", "t", "secret", "http://k.test")
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            identity = TerminalIdentity(settings, client)
            api = ApiClient(url, identity, client)
            peripherals = simulated_peripherals()
            link = Link(url, identity, api, Executor(api, peripherals), peripherals)
            # L'agent démarre avant l'API : il doit la retrouver.
            running = asyncio.create_task(link.run())
            await asyncio.sleep(0.2)
            serving = asyncio.create_task(web.serve())
            await until(progress)
            assert (reports, claims, tokens) == (1, 1, ["agent"])

            progress.clear()
            await server.emit("command.available", {}, to=sids[-1])
            await until(progress)
            assert claims == 2

            # Coupure, comme à l'expiration du jeton.
            progress.clear()
            await server.disconnect(sids[-1])
            await until(progress)
            assert len(sids) == 2

            running.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await running
            web.should_exit = True
            await serving

    asyncio.run(scenario())
