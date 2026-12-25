"""Appels de l'agent vers l'API. Toutes les connexions sont sortantes."""

from datetime import datetime
from typing import Any

import httpx
from pydantic import BaseModel, ValidationError

from citipod_device_agent import __version__
from citipod_device_agent.identity import AccessToken, IdentityUnavailable, TerminalIdentity
from citipod_device_agent.peripherals import Peripheral, PeripheralType

TIMEOUT = httpx.Timeout(10, read=60, write=60)


class ApiUnavailable(Exception):
    """API injoignable, ou en panne : réessayer peut suffire."""


class ApiRefused(Exception):
    """L'API a compris la demande et l'a refusée : inutile de la répéter."""


class CommandPeripheral(BaseModel):
    type: PeripheralType | str
    label: str


class Command(BaseModel):
    id: str
    terminalId: str
    sessionId: str
    operatorId: str
    peripheral: CommandPeripheral
    operation: str
    parameters: dict[str, Any]
    expiresAt: datetime
    validForSeconds: float


class ApiClient:
    def __init__(self, url: str, identity: TerminalIdentity, client: httpx.AsyncClient) -> None:
        self._url = url
        self._identity = identity
        self._client = client

    async def kiosk_token(self) -> AccessToken:
        try:
            body = (await self._send("POST", "/v1/agent/kiosk-token")).json()
            return AccessToken(str(body["accessToken"]), int(body["expiresAt"]) / 1000)
        except (KeyError, ValueError):
            raise ApiUnavailable from None

    async def report(self, peripherals: list[Peripheral]) -> None:
        items = [
            {"type": item.type, "label": item.label, "status": item.status} for item in peripherals
        ]
        await self._send(
            "PUT", "/v1/agent/peripherals", json={"version": __version__, "peripherals": items}
        )

    async def claim(self) -> list[Command]:
        response = await self._send("POST", "/v1/agent/commands/claim")
        try:
            return [Command.model_validate(item) for item in response.json()]
        except (ValidationError, ValueError):
            raise ApiUnavailable from None

    async def progress(self, command_id: str, status: str, error: str | None = None) -> None:
        body = {"status": status, **({"errorCode": error} if error else {})}
        await self._send("PUT", f"/v1/agent/commands/{command_id}/status", json=body)

    async def send_result(self, command_id: str, content: bytes, content_type: str) -> None:
        await self._send(
            "PUT",
            f"/v1/agent/commands/{command_id}/result",
            content=content,
            headers={"Content-Type": content_type},
        )

    async def document(self, command_id: str) -> bytes:
        return (await self._send("GET", f"/v1/agent/commands/{command_id}/document")).content

    async def _send(
        self, method: str, path: str, headers: dict[str, str] | None = None, **options: Any
    ) -> httpx.Response:
        try:
            token = await self._identity.token()
            response = await self._client.request(
                method,
                f"{self._url}{path}",
                headers={**(headers or {}), "Authorization": f"Bearer {token.value}"},
                timeout=TIMEOUT,
                **options,
            )
        except (httpx.HTTPError, IdentityUnavailable):
            # « from None » : l'exception d'origine peut contenir la requête et son jeton.
            raise ApiUnavailable from None
        if response.is_success:
            return response
        if response.status_code >= 500 or response.status_code == 429:
            raise ApiUnavailable
        raise ApiRefused(str(response.status_code))
