"""Questions enregistrées par une personne, retrouvées à partir de leur texte.

Le fichier porte le texte de la question : si la question change, l'ancien enregistrement ne sert
plus, et la borne ne lit jamais une question qui n'est pas celle de l'écran.
"""

import io
import os
import re
import wave
from pathlib import Path

import numpy as np

from .engine import RATE, Unheard, decode
from .numbers import fold

FOLDER = Path(os.environ.get("VOICE_RECORDINGS", "/app/recordings"))
FORMATS = ("wav", "mp3", "m4a", "ogg", "opus", "webm")


def file_name(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", fold(text)).strip("-")[:120]


def find(language: str, text: str) -> bytes | None:
    """La question en WAV, ou None sans enregistrement lisible."""
    name = file_name(text)
    for extension in FORMATS:
        path = FOLDER / language / f"{name}.{extension}"
        if name and path.is_file():
            try:
                sound = decode(path.read_bytes())
            except Unheard:
                return None
            output = io.BytesIO()
            with wave.open(output, "wb") as file:
                file.setnchannels(1)
                file.setsampwidth(2)
                file.setframerate(RATE)
                file.writeframes((sound * 32_767).astype(np.int16).tobytes())
            return output.getvalue()
    return None
