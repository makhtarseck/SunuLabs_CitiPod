"""Ouvre le fichier reçu et en tire des images, sans rien écrire sur le disque."""

import io

import numpy as np
import numpy.typing as npt
import pypdfium2 as pdfium
from PIL import Image, ImageOps

Pixels = npt.NDArray[np.uint8]

# Recto, verso, et une page de marge : au-delà, ce n'est plus une pièce d'identité.
MAX_PAGES = 3
# Une feuille A4 à 600 ppp fait 35 millions de points.
MAX_PIXELS = 40_000_000
# Grand côté d'une page A4 à 300 ppp.
LONG_SIDE = 3_508


class Unreadable(Exception):
    """Fichier abîmé, trop grand ou sans texte."""


def load_pages(content: bytes) -> list[Pixels]:
    try:
        images = _pdf(content) if content.startswith(b"%PDF-") else [_picture(content)]
    except (pdfium.PdfiumError, OSError, ValueError, SyntaxError) as error:
        raise Unreadable from error
    except Image.DecompressionBombError as error:
        raise Unreadable from error
    return [np.asarray(image.convert("RGB"))[:, :, ::-1].copy() for image in images]


def _picture(content: bytes) -> Image.Image:
    with Image.open(io.BytesIO(content), formats=("JPEG", "PNG")) as image:
        if image.width * image.height > MAX_PIXELS:
            raise Unreadable
        # Un téléphone note l'orientation à côté de l'image.
        upright = ImageOps.exif_transpose(image).convert("RGB")
    upright.thumbnail((LONG_SIDE, LONG_SIDE))
    return upright


def _pdf(content: bytes) -> list[Image.Image]:
    document = pdfium.PdfDocument(content)  # type: ignore[no-untyped-call]
    try:
        images = []
        for index in range(min(len(document), MAX_PAGES)):
            page = document[index]
            scale = min(LONG_SIDE / max(page.get_size()), 300 / 72 * 2)
            images.append(page.render(scale=scale).to_pil().convert("RGB"))
        return images
    finally:
        document.close()  # type: ignore[no-untyped-call]
