"""Device Agent simulé.

L'API HTTP est locale à la borne : état des périphériques et jeton de l'interface citoyen.
Aucune commande n'y est acceptée. Elles arriveront par une connexion sortante vers l'API.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, Header, HTTPException, Response
from pydantic import BaseModel

from citipod_device_agent.identity import IdentityUnavailable, Settings, TerminalIdentity
from citipod_device_agent.peripherals import PeripheralType, simulated_peripherals


class PeripheralView(BaseModel):
    type: PeripheralType
    label: str
    status: str
    operations: list[str]


class TokenView(BaseModel):
    accessToken: str
    expiresAt: int


def create_app(settings: Settings, client: httpx.AsyncClient | None = None) -> FastAPI:
    http_client = client or httpx.AsyncClient()
    identity = TerminalIdentity(settings, http_client)
    peripherals = simulated_peripherals()

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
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
                status="READY" if item.available else "UNAVAILABLE",
                operations=sorted(item.operations),
            )
            for item in peripherals
        ]

    @app.get("/v1/token", dependencies=[Depends(require_kiosk)])
    async def token(response: Response) -> TokenView:
        response.headers["Access-Control-Allow-Origin"] = settings.kiosk_origin
        response.headers["Vary"] = "Origin"
        response.headers["Cache-Control"] = "no-store"
        try:
            current = await identity.token()
        except IdentityUnavailable:
            raise HTTPException(503, "Identité de la borne indisponible") from None
        return TokenView(accessToken=current.value, expiresAt=int(current.expires_at * 1000))

    return app


def app_from_env() -> FastAPI:
    """Fabrique appelée par uvicorn (--factory)."""
    return create_app(Settings.from_env())
