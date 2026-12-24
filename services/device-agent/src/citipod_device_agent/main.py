"""Device Agent simulé. Lecture seule en HTTP : aucune commande n'est acceptée ici.

Les commandes arriveront par une connexion sortante vers l'API, une fois la borne authentifiée.
"""

from fastapi import FastAPI
from pydantic import BaseModel

from citipod_device_agent.peripherals import PeripheralType, simulated_peripherals


class PeripheralView(BaseModel):
    type: PeripheralType
    label: str
    status: str
    operations: list[str]


app = FastAPI(title="CitiPod Device Agent", docs_url=None, redoc_url=None)
peripherals = simulated_peripherals()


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
