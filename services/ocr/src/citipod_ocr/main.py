"""Lecture des pièces d'identité. Le service lit et structure ; l'API associe ensuite les
informations aux champs, les contrôle et les fait confirmer par une personne.
"""

from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from citipod_ocr.contract import DocumentType, ReadResponse
from citipod_ocr.pages import Unreadable
from citipod_ocr.reader import read_document

MAX_BYTES = 10 * 1024 * 1024
SIGNATURES = (b"%PDF-", b"\xff\xd8\xff", b"\x89PNG\r\n\x1a\n")

app = FastAPI(title="CitiPod Identity Reader", docs_url=None, redoc_url=None)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/v1/documents/read")
async def read(documentType: DocumentType, request: Request) -> ReadResponse:
    """Le fichier est le corps de la requête. Il reste en mémoire et n'est jamais enregistré."""
    content = bytearray()
    async for chunk in request.stream():
        content += chunk
        if len(content) > MAX_BYTES:
            raise HTTPException(413, "fichier trop lourd")
    if not content.startswith(SIGNATURES):
        raise HTTPException(422, "document illisible")
    try:
        readings = await run_in_threadpool(read_document, bytes(content), documentType)
    except Unreadable:
        raise HTTPException(422, "document illisible") from None
    return ReadResponse(readings=readings)
