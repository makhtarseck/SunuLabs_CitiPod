"""Identity Reader simulé : fixe le contrat d'interface, sans aucun traitement d'image."""

from datetime import UTC, datetime
from enum import StrEnum
from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field


class DocumentType(StrEnum):
    NATIONAL_ID = "NATIONAL_ID"
    ECOWAS_ID = "ECOWAS_ID"
    PASSPORT = "PASSPORT"
    DRIVING_LICENCE = "DRIVING_LICENCE"


class ExtractionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    documentType: DocumentType


class ExtractedField(BaseModel):
    """Format commun de donnée extraite (cahier des charges, §4.10)."""

    fieldKey: str
    value: str
    type: Literal["text", "date"]
    source: Literal["IDENTITY_DOCUMENT"] = "IDENTITY_DOCUMENT"
    confidence: float = Field(ge=0, le=1)
    acquiredAt: datetime
    # Une valeur extraite doit toujours être confirmée par une personne.
    validationStatus: Literal["PENDING"] = "PENDING"


class ExtractionResponse(BaseModel):
    simulated: Literal[True] = True
    documentType: DocumentType
    fields: list[ExtractedField]


app = FastAPI(title="CitiPod Identity Reader", docs_url=None, redoc_url=None)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/v1/identity/extract")
async def extract(request: ExtractionRequest) -> ExtractionResponse:
    now = datetime.now(UTC)
    # Personne fictive ; la confiance basse permet de tester le signalement d'incertitude.
    return ExtractionResponse(
        documentType=request.documentType,
        fields=[
            ExtractedField(
                fieldKey="lastName", value="EXEMPLE", type="text", confidence=0.98, acquiredAt=now
            ),
            ExtractedField(
                fieldKey="firstName", value="Personne", type="text", confidence=0.95, acquiredAt=now
            ),
            ExtractedField(
                fieldKey="birthDate",
                value="2000-01-01",
                type="date",
                confidence=0.52,
                acquiredAt=now,
            ),
        ],
    )
