"""Exécution des commandes.

L'agent ne fait pas confiance à l'API les yeux fermés : il revérifie le type, l'opération et les
paramètres avec sa propre liste. Il n'exécute jamais deux fois la même commande.
"""

import asyncio
import logging
import time
from collections import deque
from collections.abc import Awaitable, Callable

from pydantic import ValidationError

from citipod_device_agent.api import ApiClient, ApiRefused, ApiUnavailable, Command
from citipod_device_agent.peripherals import (
    Camera,
    CaptureParameters,
    DeviceError,
    DeviceMissing,
    Peripheral,
    Printer,
    PrintParameters,
    Scanner,
    ScanParameters,
)

logger = logging.getLogger(__name__)

RETRY_DELAYS = (0.5, 1.0, 2.0, 4.0, 8.0)
REMEMBERED = 500

Work = Callable[[], Awaitable[None]]


class Refused(Exception):
    """Commande hors de la liste, ou mal formée."""


class Executor:
    def __init__(
        self,
        api: ApiClient,
        peripherals: list[Peripheral],
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self._api = api
        self._peripherals = peripherals
        self._clock = clock
        self._sleep = sleep
        self._lock = asyncio.Lock()
        self._seen: deque[str] = deque(maxlen=REMEMBERED)

    async def run_pending(self) -> None:
        """Retire et exécute les commandes, l'une après l'autre."""
        async with self._lock:
            started = self._clock()
            for command in await self._api.claim():
                await self.execute(command, started + command.validForSeconds)

    async def execute(self, command: Command, deadline: float) -> None:
        if command.id in self._seen:
            return
        self._seen.append(command.id)
        status, error = "FAILED", None
        try:
            work = self._prepare(command, deadline)
            await self._progress(command, "ACCEPTED", deadline)
            await self._progress(command, "RUNNING", deadline)
            await work()
            logger.info("Commande %s exécutée (%s)", command.id, command.operation)
            return
        except Refused:
            status = "REFUSED"
        except DeviceMissing:
            status = "DEVICE_UNAVAILABLE"
        except DeviceError as failure:
            error = failure.code
        except ApiRefused:
            error = "API_REFUSED"
        except ApiUnavailable:
            error = "API_UNAVAILABLE"
        except Exception as failure:
            # Une panne imprévue d'un pilote ne doit pas arrêter l'agent. Le message, qui pourrait
            # contenir des données, n'est pas journalisé.
            logger.error("Erreur imprévue (%s)", type(failure).__name__)
            error = "UNEXPECTED"
        logger.warning("Commande %s : %s %s", command.id, status, error or "")
        try:
            await self._progress(command, status, deadline, error)
        except (ApiRefused, ApiUnavailable):
            logger.warning("Commande %s : résultat non transmis, elle expirera", command.id)

    def _prepare(self, command: Command, deadline: float) -> Work:
        """Contrôle la commande avant d'agir. Seules les opérations écrites ici sont possibles."""
        device = next(
            (item for item in self._peripherals if item.label == command.peripheral.label), None
        )
        if device is None:
            raise DeviceMissing
        try:
            match device, command.operation:
                case Scanner(), "scan":
                    scan = ScanParameters.model_validate(command.parameters)
                    return lambda: self._acquire(
                        command, lambda: device.scan(scan), "application/pdf", deadline
                    )
                case Camera(), "capture":
                    capture = CaptureParameters.model_validate(command.parameters)
                    return lambda: self._acquire(
                        command, lambda: device.capture(capture), "image/jpeg", deadline
                    )
                case Printer(), "print":
                    copies = PrintParameters.model_validate(command.parameters)
                    return lambda: self._print(command, device, copies, deadline)
        except ValidationError:
            raise Refused from None
        raise Refused

    async def _acquire(
        self, command: Command, read: Callable[[], bytes], content_type: str, deadline: float
    ) -> None:
        # Un vrai pilote bloque pendant la numérisation : il ne doit pas figer l'agent.
        content = await asyncio.to_thread(read)
        # Réessayer est sans danger : l'API reconnaît un envoi déjà reçu.
        await self._retry(
            lambda: self._api.send_result(command.id, content, content_type), deadline
        )

    async def _print(
        self, command: Command, device: Printer, parameters: PrintParameters, deadline: float
    ) -> None:
        document = await self._retry(lambda: self._api.document(command.id), deadline)
        await asyncio.to_thread(device.print, parameters, document)
        await self._progress(command, "COMPLETED", deadline)

    async def _progress(
        self, command: Command, status: str, deadline: float, error: str | None = None
    ) -> None:
        await self._retry(lambda: self._api.progress(command.id, status, error), deadline)

    async def _retry[T](self, call: Callable[[], Awaitable[T]], deadline: float) -> T:
        """Réessaie pendant une coupure, tant que la commande est valable."""
        for delay in RETRY_DELAYS:
            if self._clock() >= deadline:
                raise ApiUnavailable
            try:
                return await call()
            except ApiUnavailable:
                await self._sleep(delay)
        return await call()
