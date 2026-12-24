"""Voice AI simulé : fixe le contrat d'interface, sans modèle ni traitement audio."""

from enum import StrEnum
from typing import Literal

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field


class Language(StrEnum):
    FR = "fr"
    WO = "wo"
    EN = "en"


class TranscriptionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: Language


class TranscriptionResponse(BaseModel):
    simulated: Literal[True] = True
    language: Language
    text: str
    confidence: float = Field(ge=0, le=1)


app = FastAPI(title="CitiPod Voice AI", docs_url=None, redoc_url=None)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/v1/transcriptions")
async def transcribe(request: TranscriptionRequest) -> TranscriptionResponse:
    return TranscriptionResponse(
        language=request.language,
        text=f"[transcription simulée : {request.language}]",
        confidence=0.9,
    )
