"""Contrat attendu par l'API. Un autre moteur peut remplacer celui-ci en le respectant."""

from enum import StrEnum

from pydantic import BaseModel, Field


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
    simulated: bool = False
    readings: list[Reading]
