"""Lecture de documents simulée : fixe le contrat attendu par l'API, sans traiter l'image.

Un vrai moteur se branche en respectant ce contrat. Il lit et structure ; l'API associe ensuite les
informations aux champs, les contrôle et les fait confirmer par une personne.
"""

from enum import StrEnum
from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, Field

MAX_BYTES = 10 * 1024 * 1024
SIGNATURES = (b"%PDF-", b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")


class DocumentType(StrEnum):
    NATIONAL_ID = "NATIONAL_ID"
    ECOWAS_ID = "ECOWAS_ID"
    PASSPORT = "PASSPORT"
    DRIVING_LICENCE = "DRIVING_LICENCE"
    OTHER = "OTHER"


class Reading(BaseModel):
    """Information lue. Les dates sont au format AAAA-MM-JJ, les adresses « voie, ville »."""

    name: str
    value: str
    confidence: float = Field(ge=0, le=1)


class ReadResponse(BaseModel):
    simulated: Literal[True] = True
    readings: list[Reading]


# Personne fictive ; la confiance basse permet de tester le signalement d'incertitude.
IDENTITY = [
    Reading(name="lastName", value="EXEMPLE", confidence=0.98),
    Reading(name="firstName", value="Personne", confidence=0.95),
    Reading(name="birthDate", value="2000-01-01", confidence=0.52),
    Reading(name="birthPlace", value="Dakar", confidence=0.91),
    Reading(name="nationality", value="Sénégalaise", confidence=0.97),
    Reading(name="documentNumber", value="X00000000", confidence=0.93),
    Reading(name="issueDate", value="2020-01-01", confidence=0.9),
    Reading(name="expiryDate", value="2030-01-01", confidence=0.9),
]
OTHER = [
    Reading(name="documentNumber", value="X00000000", confidence=0.88),
    Reading(name="issueDate", value="2020-01-01", confidence=0.84),
]

app = FastAPI(title="CitiPod Identity Reader", docs_url=None, redoc_url=None)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/v1/documents/read")
async def read(documentType: DocumentType, request: Request) -> ReadResponse:
    """Le fichier est le corps de la requête. Il reste en mémoire et n'est jamais enregistré."""
    content = bytearray()
    async for chunk in request.stream():
        content += chunk
        if len(content) > MAX_BYTES:
            raise HTTPException(413, "fichier trop lourd")
    if not content.startswith(SIGNATURES):
        raise HTTPException(422, "document illisible")
    return ReadResponse(readings=OTHER if documentType is DocumentType.OTHER else IDENTITY)
