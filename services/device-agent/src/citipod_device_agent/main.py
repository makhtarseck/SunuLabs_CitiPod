"""Device Agent simulé.

L'API HTTP est locale à la borne : état des périphériques et jeton de l'interface citoyen.
Aucune commande n'y est acceptée. L'agent va les chercher auprès de l'API (voir link.py).
"""

import asyncio
import logging
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Response
from pydantic import BaseModel

from citipod_device_agent.api import ApiClient, ApiRefused, ApiUnavailable
from citipod_device_agent.commands import Executor
from citipod_device_agent.identity import (
    MIN_REMAINING_SECONDS,
    AccessToken,
    Settings,
    TerminalIdentity,
)
from citipod_device_agent.link import Link
from citipod_device_agent.peripherals import PeripheralType, simulated_peripherals


class PeripheralView(BaseModel):
    type: PeripheralType
    label: str
    status: str


class TokenView(BaseModel):
    accessToken: str
    expiresAt: int


def create_app(
    settings: Settings, client: httpx.AsyncClient | None = None, linked: bool = True
) -> FastAPI:
    http_client = client or httpx.AsyncClient()
    identity = TerminalIdentity(settings, http_client)
    peripherals = simulated_peripherals()
    api = ApiClient(settings.api_url, identity, http_client)
    link = Link(settings.api_url, identity, api, Executor(api, peripherals), peripherals)
    kiosk: AccessToken | None = None

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        task = asyncio.create_task(link.run()) if linked else None
        yield
        if task:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        await http_client.aclose()

    app = FastAPI(title="CitiPod Device Agent", docs_url=None, redoc_url=None, lifespan=lifespan)

    def require_kiosk(origin: Annotated[str | None, Header()] = None) -> None:
        """CORS n'empêche que la lecture de la réponse : l'origine est aussi contrôlée ici."""
        if origin != settings.kiosk_origin:
            raise HTTPException(403, "Origine refusée")

    @app.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.get("/v1/peripherals")
    async def list_peripherals() -> list[PeripheralView]:
        return [
            PeripheralView(
                type=item.type,
                label=item.label,
                status=item.status,
            )
            for item in peripherals
        ]

    @app.get("/v1/token", dependencies=[Depends(require_kiosk)])
    async def token(response: Response) -> TokenView:
        response.headers["Access-Control-Allow-Origin"] = settings.kiosk_origin
        response.headers["Vary"] = "Origin"
        response.headers["Cache-Control"] = "no-store"
        nonlocal kiosk
        if kiosk is None or kiosk.expires_at - time.time() <= MIN_REMAINING_SECONDS:
            try:
                kiosk = await api.kiosk_token()
            except (ApiUnavailable, ApiRefused):
                raise HTTPException(503, "Identité de la borne indisponible") from None
        return TokenView(accessToken=kiosk.value, expiresAt=int(kiosk.expires_at * 1000))

    return app


def app_from_env() -> FastAPI:
    """Fabrique appelée par uvicorn (--factory)."""
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s %(message)s")
    # httpx journalise chaque adresse appelée : inutile ici.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    return create_app(Settings.from_env())
