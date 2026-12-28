"""Conversion des pages d'un PDF pour les imprimantes qui ne lisent pas ce format.

PWG Raster (PWG 5102.4) et URF (AirPrint) partagent la même compression : chaque ligne porte son
nombre de répétitions, puis des suites de pixels identiques. En niveaux de gris, acceptés partout.
"""

import io
import re
import struct
from itertools import groupby

import pypdfium2
from PIL import Image

DPI = 300
A4_INCHES = (210 / 25.4, 297 / 25.4)
SAME_PIXELS = re.compile(rb"(.)\1{0,127}", re.DOTALL)


def best_resolution(supported: list[int]) -> int:
    """300 points par pouce si possible, sinon la plus proche."""
    return min(supported, key=lambda item: abs(item - DPI), default=DPI)


def pages(document: bytes, dpi: int) -> list[Image.Image]:
    """Pages en gris, chacune centrée sur une feuille A4."""
    size = (round(A4_INCHES[0] * dpi), round(A4_INCHES[1] * dpi))
    sheets = []
    with pypdfium2.PdfDocument(document) as pdf:
        for page in pdf:
            width, height = page.get_size()
            scale = min(dpi / 72, size[0] / width, size[1] / height)
            image = page.render(scale=scale, grayscale=True).to_pil().convert("L")
            sheet = Image.new("L", size, 255)
            sheet.paste(image, ((size[0] - image.width) // 2, (size[1] - image.height) // 2))
            sheets.append(sheet)
    return sheets


def compress(image: Image.Image) -> bytes:
    data, width = image.tobytes(), image.width
    lines = (data[start : start + width] for start in range(0, len(data), width))
    output = bytearray()
    for line, same in groupby(lines):
        packed = b"".join(
            bytes([len(found[0]) - 1]) + found[1] for found in SAME_PIXELS.finditer(line)
        )
        count = len(list(same))
        while count > 0:
            repeated = min(count, 256)
            output += bytes([repeated - 1]) + packed
            count -= repeated
    return bytes(output)


def pwg(sheets: list[Image.Image], dpi: int) -> bytes:
    output = bytearray(b"RaS2")
    for sheet in sheets:
        header = bytearray(1796)
        header[0:9] = b"PwgRaster"
        numbers = {
            276: dpi,
            280: dpi,
            340: 1,  # un exemplaire : leur nombre est dans la demande
            352: 595,
            356: 842,
            372: sheet.width,
            376: sheet.height,
            384: 8,
            388: 8,
            392: sheet.width,
            400: 18,  # sGray
            420: 1,
            452: len(sheets),
            456: 1,
            460: 1,
        }
        for offset, value in numbers.items():
            struct.pack_into(">I", header, offset, value)
        header[1732:1748] = b"iso_a4_210x297mm"
        output += header + compress(sheet)
    return bytes(output)


def urf(sheets: list[Image.Image], dpi: int) -> bytes:
    output = bytearray(b"UNIRAST\0" + struct.pack(">I", len(sheets)))
    for sheet in sheets:
        # 8 bits, gris, recto, qualité normale.
        output += struct.pack(
            ">BBBB8xIII8x", 8, 0, 1, 4, sheet.width, sheet.height, dpi
        ) + compress(sheet)
    return bytes(output)


def jpeg(sheet: Image.Image) -> bytes:
    output = io.BytesIO()
    sheet.save(output, "JPEG", quality=90, dpi=(DPI, DPI))
    return output.getvalue()


def pdf_from_jpeg(content: bytes, dpi: int) -> bytes:
    """Page numérisée par un scanner qui ne produit pas de PDF."""
    output = io.BytesIO()
    with Image.open(io.BytesIO(content)) as image:
        image.save(output, "PDF", resolution=float(dpi))
    return output.getvalue()
