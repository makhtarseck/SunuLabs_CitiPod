"""Reconnaissance vocale locale : Whisper « small », et sa version entraînée sur le wolof.

L'audio et le texte restent en mémoire le temps de la requête ; rien n'est journalisé.
"""

import io
import math
import os
import threading
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import av
import numpy as np
from faster_whisper import WhisperModel

RATE = 16_000
# La borne coupe à trente secondes : la marge couvre un envoi un peu tardif.
LONGEST = 35 * RATE
MODELS = Path(os.environ.get("VOICE_MODELS", "/models"))
THREADS = 2

type Sound = np.ndarray[tuple[int], np.dtype[np.float32]]


class Unheard(Exception):
    """Aucune parole exploitable."""


class Busy(Exception):
    """D'autres réponses attendent déjà : autant écrire que patienter."""


@dataclass(frozen=True)
class Heard:
    text: str
    confidence: float


def decode(content: bytes) -> Sound:
    """Son en mono, 16 kHz, volume égalisé. Une personne qui parle bas est entendue aussi."""
    parts: list[Sound] = []
    size = 0
    try:
        with av.open(io.BytesIO(content), mode="r") as container:
            resampler = av.AudioResampler("flt", "mono", RATE)
            for frame in container.decode(audio=0):
                for part in resampler.resample(frame):
                    parts.append(part.to_ndarray()[0])
                    size += len(parts[-1])
                if size > LONGEST:
                    break
            parts += [part.to_ndarray()[0] for part in resampler.resample(None)]
    except (av.FFmpegError, IndexError, ValueError) as error:
        raise Unheard from error
    if not parts:
        raise Unheard
    sound = np.concatenate(parts)[:LONGEST]
    peak = float(np.abs(sound).max(initial=0.0))
    if peak < 1e-3:
        raise Unheard
    return sound * np.float32(0.9 / peak)


@lru_cache
def model(name: str) -> WhisperModel:
    return WhisperModel(
        str(MODELS / name),
        device="cpu",
        compute_type="int8",
        cpu_threads=THREADS,
        local_files_only=True,
    )


# Une transcription à la fois : deux en parallèle doubleraient l'attente et la mémoire.
_turn = threading.Lock()
# L'API abandonne au bout de vingt secondes.
PATIENCE = 10.0


def load() -> None:
    with _turn:
        model("fr")
        model("wo")


def transcribe(content: bytes, language: str, hints: str | None) -> Heard:
    sound = decode(content)
    if not _turn.acquire(timeout=PATIENCE):
        raise Busy
    try:
        # Le modèle wolof a été entraîné sous une autre étiquette : Whisper ignore « wo ».
        segments, _ = model("wo" if language == "wo" else "fr").transcribe(
            sound,
            language="en" if language == "en" else "fr",
            beam_size=5,
            temperature=0.0,
            condition_on_previous_text=False,
            without_timestamps=True,
            # Un modèle qui se répète s'arrête vite : huit fragments de mot par seconde suffisent.
            max_new_tokens=min(200, 20 + 8 * len(sound) // RATE),
            repetition_penalty=1.1,
            hotwords=hints,
            # Sur un silence, Whisper invente des phrases : seule la parole lui est donnée.
            vad_filter=True,
        )
        spoken = [(part.text.strip(), part.avg_logprob) for part in segments]
    finally:
        _turn.release()
    text = " ".join(part for part, _ in spoken).strip()
    if not text:
        raise Unheard
    return Heard(text, min(1.0, math.exp(sum(score for _, score in spoken) / len(spoken))))
