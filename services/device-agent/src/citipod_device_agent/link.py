"""Connexion temps réel sortante vers l'API.

Elle signale la présence de l'agent et le prévient qu'une commande l'attend. Le signal ne contient
rien : la commande se retire par une requête authentifiée. Un faux signal est donc sans effet.
"""

import asyncio
import logging

import aiohttp
import socketio

from citipod_device_agent.api import ApiClient, ApiRefused, ApiUnavailable
from citipod_device_agent.commands import Executor
from citipod_device_agent.identity import TerminalIdentity
from citipod_device_agent.peripherals import Peripheral

logger = logging.getLogger(__name__)

RETRY_SECONDS = 3
# Rattrape un signal perdu et met à jour l'état des périphériques.
ROUND_SECONDS = 20


class Link:
    def __init__(
        self,
        url: str,
        identity: TerminalIdentity,
        api: ApiClient,
        executor: Executor,
        peripherals: list[Peripheral],
    ) -> None:
        self._url = url
        self._identity = identity
        self._api = api
        self._executor = executor
        self._peripherals = peripherals

    async def run(self) -> None:
        """Reste connecté. L'API coupe à l'expiration du jeton : on revient avec un jeton neuf."""
        failing = False
        while True:
            try:
                await self._session()
                failing = False
            except Exception as error:
                # Rien ne doit arrêter l'agent. Une panne qui dure n'est signalée qu'une fois.
                if not failing:
                    logger.warning("API injoignable (%s), nouvel essai", type(error).__name__)
                failing = True
                await asyncio.sleep(RETRY_SECONDS)

    async def _session(self) -> None:
        # Session fermée dans tous les cas : la bibliothèque la laisse ouverte après un échec.
        async with aiohttp.ClientSession() as http:
            await self._converse(http)

    async def _converse(self, http: aiohttp.ClientSession) -> None:
        wake = asyncio.Event()
        closed = asyncio.Event()
        client = socketio.AsyncClient(
            reconnection=False, logger=False, engineio_logger=False, http_session=http
        )

        async def on_available(_: object = None) -> None:
            wake.set()

        async def on_disconnect(*_: object) -> None:
            closed.set()
            wake.set()

        client.on("command.available", on_available)
        client.on("disconnect", on_disconnect)
        token = await self._identity.token()
        await client.connect(self._url, auth={"token": token.value}, transports=["websocket"])
        logger.info("Connecté à l'API")
        try:
            while not closed.is_set():
                wake.clear()
                await self._round()
                try:
                    await asyncio.wait_for(wake.wait(), ROUND_SECONDS)
                except TimeoutError:
                    continue
        finally:
            await client.disconnect()

    async def _round(self) -> None:
        try:
            await asyncio.gather(*(asyncio.to_thread(item.refresh) for item in self._peripherals))
            await self._api.report(self._peripherals)
            await self._executor.run_pending()
        except (ApiUnavailable, ApiRefused) as error:
            logger.warning("Tour interrompu (%s)", type(error).__name__)
