"""Voix : ce que dit la personne devient du texte, puis une valeur de champ.

Tout se passe ici, sans Internet. L'audio reste en mémoire le temps de la requête et n'est jamais
enregistré, ni journalisé ; le texte non plus.
"""

import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from enum import StrEnum
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Response
from pydantic import Base64Bytes, BaseModel, ConfigDict, Field

from . import engine, recordings
from .answers import ANSWERS, choice, conversation
from .hints import PEOPLE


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
    simulated: bool = False
    text: str
    # Mode dirigé : une seule information, nommée « answer ».
    readings: list[Reading]


class SpeechRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    language: Language
    text: str = Field(min_length=1, max_length=1000)


# Sous 0,8, l'écran signale la valeur « à vérifier ». Un texte libre l'est toujours : le modèle
# écrit un nom à l'oreille. Le wolof aussi, où un mot sur deux est mal écrit sur nos essais.
TO_CHECK = 0.75
FREE = {"text", "address", "email", "idReference"}


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    # Chargés d'avance, sans retarder le démarrage : la première réponse n'attend pas.
    threading.Thread(target=engine.load, daemon=True).start()
    yield


app = FastAPI(title="CitiPod Voice AI", docs_url=None, redoc_url=None, lifespan=lifespan)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


def hints(question: Question | None) -> str | None:
    if question is None or question.type in ("text", "address"):
        return PEOPLE
    return ", ".join(option.label for option in question.options)[:400] or None


@app.post("/v1/understand")
def understand(request: UnderstandRequest) -> UnderstandResponse:
    question = request.question
    if question and question.type == "select" and not question.options:
        raise HTTPException(422, "liste sans option")
    try:
        heard = engine.transcribe(request.audio, request.language, hints(question))
    except engine.Unheard:
        raise HTTPException(422, "aucune parole reconnue") from None
    except engine.Busy:
        raise HTTPException(503, "occupé") from None

    if question is None:
        found = conversation(heard.text)
    else:
        value = (
            choice(heard.text, [(option.value, option.label) for option in question.options])
            if question.type == "select"
            else ANSWERS[question.type](heard.text)
        )
        found = {"answer": value} if value else {}
    if not found:
        raise HTTPException(422, "réponse non comprise")

    unsure = request.language is Language.WO or question is None or question.type in FREE
    confidence = min(heard.confidence, TO_CHECK) if unsure else heard.confidence
    return UnderstandResponse(
        text=heard.text,
        readings=[
            Reading(name=name, value=value, confidence=round(confidence, 2))
            for name, value in found.items()
        ],
    )


@app.post("/v1/speech")
def speech(request: SpeechRequest) -> Response:
    """Question enregistrée par une personne. Sans enregistrement, la borne l'affiche seulement."""
    sound = recordings.find(request.language, request.text)
    if sound is None:
        raise HTTPException(422, "question sans enregistrement")
    return Response(sound, media_type="audio/wav")
