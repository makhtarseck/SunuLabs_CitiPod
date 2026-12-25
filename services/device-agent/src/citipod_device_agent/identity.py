"""Identité de la borne auprès de Keycloak.

Le secret ne quitte jamais l'agent. L'interface citoyen, qui tourne dans un navigateur,
ne reçoit qu'un jeton de quelques minutes.
"""

import asyncio
import os
import time
from collections.abc import Callable
from dataclasses import dataclass, field

import httpx

# Un jeton remis au navigateur doit rester utilisable un moment.
MIN_REMAINING_SECONDS = 60


class IdentityUnavailable(Exception):
    """Keycloak est injoignable ou refuse la borne."""


@dataclass(frozen=True)
class Settings:
    token_url: str
    client_id: str
    client_secret: str = field(repr=False)
    kiosk_origin: str

    @classmethod
    def from_env(cls) -> "Settings":
        names = (
            "KEYCLOAK_TOKEN_URL",
            "TERMINAL_CLIENT_ID",
            "TERMINAL_CLIENT_SECRET",
            "KIOSK_ORIGIN",
        )
        missing = [name for name in names if not os.environ.get(name)]
        if missing:
            raise SystemExit(f"Configuration invalide, variables manquantes : {', '.join(missing)}")
        token_url, client_id, client_secret, kiosk_origin = (os.environ[name] for name in names)
        return cls(token_url, client_id, client_secret, kiosk_origin)


@dataclass(frozen=True)
class AccessToken:
    value: str = field(repr=False)
    expires_at: float


class TerminalIdentity:
    def __init__(
        self,
        settings: Settings,
        client: httpx.AsyncClient,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self._settings = settings
        self._client = client
        self._clock = clock
        self._token: AccessToken | None = None
        self._lock = asyncio.Lock()

    async def token(self) -> AccessToken:
        async with self._lock:
            if self._token and self._token.expires_at - self._clock() > MIN_REMAINING_SECONDS:
                return self._token
            self._token = await self._request()
            return self._token

    async def _request(self) -> AccessToken:
        try:
            response = await self._client.post(
                self._settings.token_url,
                data={"grant_type": "client_credentials"},
                auth=(self._settings.client_id, self._settings.client_secret),
                timeout=5,
            )
            response.raise_for_status()
            body = response.json()
            return AccessToken(str(body["access_token"]), self._clock() + int(body["expires_in"]))
        except (httpx.HTTPError, KeyError, ValueError) as error:
            # « from None » : l'exception d'origine peut contenir la requête et son secret.
            raise IdentityUnavailable(type(error).__name__) from None
