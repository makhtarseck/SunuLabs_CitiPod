"""Périphériques simulés.

Chaque périphérique déclare une liste fermée d'opérations. Toute autre demande est refusée :
l'agent n'exécutera jamais une commande système venue de la console opérateur (§4.11).
"""

from dataclasses import dataclass, field
from enum import StrEnum


class PeripheralType(StrEnum):
    SCANNER = "SCANNER"
    PRINTER = "PRINTER"
    CAMERA = "CAMERA"


class CommandStatus(StrEnum):
    COMPLETED = "COMPLETED"
    REFUSED = "REFUSED"
    DEVICE_UNAVAILABLE = "DEVICE_UNAVAILABLE"


@dataclass
class SimulatedPeripheral:
    type: PeripheralType
    label: str
    operations: frozenset[str]
    available: bool = field(default=True)

    def execute(self, operation: str) -> CommandStatus:
        if operation not in self.operations:
            return CommandStatus.REFUSED
        if not self.available:
            return CommandStatus.DEVICE_UNAVAILABLE
        return CommandStatus.COMPLETED


def simulated_peripherals() -> list[SimulatedPeripheral]:
    return [
        SimulatedPeripheral(PeripheralType.SCANNER, "Scanner simulé", frozenset({"scan"})),
        SimulatedPeripheral(PeripheralType.PRINTER, "Imprimante simulée", frozenset({"print"})),
        SimulatedPeripheral(PeripheralType.CAMERA, "Caméra simulée", frozenset({"capture"})),
    ]
