"""Voix simulée : fixe le contrat attendu par l'API, sans modèle ni traitement audio.

Un vrai moteur se branche en respectant ce contrat. L'audio reste en mémoire le temps de la requête
et n'est jamais enregistré, ni journalisé.
"""

import io
import wave
from enum import StrEnum
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Response
from pydantic import Base64Bytes, BaseModel, ConfigDict, Field


class Language(StrEnum):
    FR = "fr"
    WO = "wo"
    EN = "en"


class Option(BaseModel):
    model_config = ConfigDict(extra="forbid")

    value: str
    label: str


class Question(BaseModel):
    """Champ auquel la personne répond, en mode dirigé."""

    model_config = ConfigDict(extra="forbid")

    type: Literal[
        "text", "number", "date", "address", "phone", "email", "select", "checkbox", "idReference"
    ]
    options: list[Option] = []


class UnderstandRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: Language
    contentType: Literal["audio/webm", "audio/ogg", "audio/wav"]
    # Deux mégaoctets, une fois décodés.
    audio: Annotated[Base64Bytes, Field(max_length=2 * 1024 * 1024)]
    question: Question | None = None


class Reading(BaseModel):
    """Information entendue. Dates : AAAA-MM-JJ ; cases : true ou false ; listes : la valeur."""

    name: str
    value: str
    confidence: float = Field(ge=0, le=1)


class UnderstandResponse(BaseModel):
    simulated: Literal[True] = True
    text: str
    # Mode dirigé : une seule information, nommée « answer ».
    readings: list[Reading]


class SpeechRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: Language
    text: str = Field(min_length=1, max_length=1000)


ANSWERS = {
    "text": "Réponse",
    "number": "2",
    "date": "2000-01-01",
    "address": "1 rue Exemple, Dakar",
    "phone": "770000000",
    "email": "personne@example.sn",
    "checkbox": "true",
    "idReference": "X00000000",
}
# Personne fictive ; la confiance basse permet de tester le signalement d'incertitude.
CONVERSATION = [
    Reading(name="lastName", value="EXEMPLE", confidence=0.92),
    Reading(name="firstName", value="Personne", confidence=0.88),
    Reading(name="birthDate", value="2000-01-01", confidence=0.61),
    Reading(name="birthPlace", value="Dakar", confidence=0.85),
]

app = FastAPI(title="CitiPod Voice AI", docs_url=None, redoc_url=None)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/v1/understand")
async def understand(request: UnderstandRequest) -> UnderstandResponse:
    if not request.audio:
        raise HTTPException(422, "aucune parole reconnue")
    text = f"[transcription simulée : {request.language}]"
    question = request.question
    if question is None:
        return UnderstandResponse(text=text, readings=CONVERSATION)
    if question.type == "select":
        if not question.options:
            raise HTTPException(422, "liste sans option")
        value = question.options[0].value
    else:
        value = ANSWERS[question.type]
    return UnderstandResponse(
        text=text, readings=[Reading(name="answer", value=value, confidence=0.9)]
    )


@app.post("/v1/speech")
async def speech(_: SpeechRequest) -> Response:
    """Lit un texte. Simulé par un court silence, au format WAV."""
    output = io.BytesIO()
    with wave.open(output, "wb") as sound:
        sound.setnchannels(1)
        sound.setsampwidth(2)
        sound.setframerate(16_000)
        sound.writeframes(bytes(2 * 16_000 // 4))
    return Response(output.getvalue(), media_type="audio/wav")
