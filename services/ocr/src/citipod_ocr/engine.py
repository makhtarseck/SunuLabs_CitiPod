"""Reconnaissance du texte, en local : les modèles sont dans le paquet, rien ne sort du service."""

import threading
from collections.abc import Callable
from dataclasses import dataclass
from functools import cache
from typing import Any

import cv2
import numpy as np
from rapidocr import RapidOCR

from citipod_ocr.pages import Pixels

THREADS = 4
# Grand côté des images de travail : au-delà, plus de mémoire sans meilleure lecture.
WORK_SIDE = 1_600
_one_at_a_time = threading.Lock()


@dataclass(frozen=True)
class Line:
    """Texte lu et sa place : gauche, haut, droite, bas, en points de l'image."""

    text: str
    score: float
    left: float
    top: float
    right: float
    bottom: float
    # Inclinaison en degrés, et texte écrit à la verticale.
    angle: float = 0.0
    vertical: bool = False

    @property
    def height(self) -> float:
        return self.bottom - self.top

    @property
    def middle(self) -> float:
        return (self.top + self.bottom) / 2


@cache
def _engine() -> Any:
    return RapidOCR(
        params={
            "Global.log_level": "error",
            "Global.max_side_len": WORK_SIDE,
            # L'orientation se décide pour la page : ligne par ligne, les « < » la trompent.
            "Global.use_cls": False,
            "EngineConfig.onnxruntime.intra_op_num_threads": THREADS,
        }
    )


def recognize(image: Pixels) -> list[Line]:
    with _one_at_a_time:
        result = _engine()(image)
    if result.boxes is None:
        return []
    return [
        _line(np.asarray(box), text, float(score))
        for box, text, score in zip(result.boxes, result.txts, result.scores, strict=True)
    ]


def _line(box: Any, text: str, score: float) -> Line:
    (left, top), (right, bottom) = box.min(axis=0), box.max(axis=0)
    across, down = box[1] - box[0], box[3] - box[0]
    width, height = float(np.hypot(*across)), float(np.hypot(*down))
    return Line(
        text=text.strip(),
        score=score,
        left=float(left),
        top=float(top),
        right=float(right),
        bottom=float(bottom),
        angle=float(np.degrees(np.arctan2(across[1], across[0]))),
        vertical=height > 1.5 * width,
    )


def upright_readings(
    image: Pixels, useful: Callable[[list[Line]], int], expired: Callable[[], bool]
) -> list[Line]:
    """Lit une page où la pièce est posée n'importe comment : petite, de travers ou à l'envers."""
    lines = recognize(image)
    if not lines:
        return []
    letters = sum(len(line.text) for line in lines)
    if sum(len(line.text) for line in lines if line.vertical) * 2 > letters:
        image = np.rot90(image).copy()
        lines = recognize(image)
    # À l'envers, le moteur lit quelques mots au hasard, avec une confiance nettement plus basse.
    if _clarity(lines) < 0.9 and not expired():
        turned = np.rot90(image, 2).copy()
        others = recognize(turned)
        if (useful(others), _clarity(others)) > (useful(lines), _clarity(lines)):
            image, lines = turned, others
    if not lines or expired():
        return lines
    closer = _closer(image, lines)
    if closer is None:
        return lines
    detailed = recognize(closer)
    return detailed if useful(detailed) >= useful(lines) else lines


def _clarity(lines: list[Line]) -> float:
    letters = sum(len(line.text) for line in lines)
    return sum(line.score * len(line.text) for line in lines) / letters if letters else 0.0


def _closer(image: Pixels, lines: list[Line]) -> Pixels | None:
    """Redresse et agrandit la partie écrite, si cela en vaut la peine."""
    height, width = image.shape[:2]
    left, right = min(item.left for item in lines), max(item.right for item in lines)
    top, bottom = min(item.top for item in lines), max(item.bottom for item in lines)
    long = [item for item in lines if len(item.text) >= 6 and not item.vertical]
    angle = float(np.median([item.angle for item in long])) if long else 0.0
    tilted = 0.5 < abs(angle) < 30
    small = max(right - left, bottom - top) < 0.7 * max(height, width)
    if not tilted and not small:
        return None

    margin = 0.06 * max(right - left, bottom - top)
    x0, y0 = int(max(left - margin, 0)), int(max(top - margin, 0))
    x1, y1 = int(min(right + margin, width)), int(min(bottom + margin, height))
    part = image[y0:y1, x0:x1]
    high, wide = part.shape[:2]
    scale = min(max(WORK_SIDE / max(high, wide), 1.0), 2.0)
    turn = cv2.getRotationMatrix2D((wide / 2, high / 2), angle if tilted else 0.0, scale)
    turn[:, 2] += (wide * (scale - 1) / 2, high * (scale - 1) / 2)
    return np.asarray(
        cv2.warpAffine(
            part,
            turn,
            (int(wide * scale), int(high * scale)),
            flags=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_REPLICATE,
        ),
        dtype=np.uint8,
    )
