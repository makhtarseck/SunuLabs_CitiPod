import base64
import io
import wave
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient

from citipod_voice import engine, recordings
from citipod_voice.main import app

client = TestClient(app)
VOICES = Path(__file__).parent / "voices"


def understand(audio: bytes, language: str = "fr", **extra: object) -> dict[str, object]:
    response = client.post(
        "/v1/understand",
        json={
            "language": language,
            "contentType": "audio/ogg",
            "audio": base64.b64encode(audio).decode(),
            **extra,
        },
    )
    return {"status": response.status_code, **response.json()}


def wav(samples: "np.ndarray[tuple[int], np.dtype[np.float64]]") -> bytes:
    output = io.BytesIO()
    with wave.open(output, "wb") as file:
        file.setnchannels(1)
        file.setsampwidth(2)
        file.setframerate(16_000)
        file.writeframes((samples * 32_767).astype(np.int16).tobytes())
    return output.getvalue()


def test_health() -> None:
    assert client.get("/health").json() == {"status": "ok"}


@pytest.mark.parametrize(
    ("language", "voice", "expected", "word"),
    [("fr", "fr-cent.ogg", "100", "digue"), ("wo", "wo-quatre.ogg", "4", "mattali")],
)
def test_real_voice(language: str, voice: str, expected: str, word: str) -> None:
    body = understand((VOICES / voice).read_bytes(), language, question={"type": "number"})
    assert body["status"] == 200
    assert body["simulated"] is False
    [reading] = body["readings"]  # type: ignore[misc]
    assert (reading["name"], reading["value"]) == ("answer", expected)  # type: ignore[has-type]
    # Le wolof reste toujours « à vérifier ».
    assert reading["confidence"] < 0.8 or language == "fr"  # type: ignore[has-type]


def test_what_is_not_an_answer_is_refused() -> None:
    voice = (VOICES / "fr-cent.ogg").read_bytes()
    assert understand(voice, question={"type": "date"})["status"] == 422
    assert understand(voice)["status"] == 422


@pytest.mark.parametrize("language", ["fr", "wo", "en"])
def test_nothing_is_invented_without_speech(language: str) -> None:
    noise = np.random.default_rng(0).normal(0, 0.05, 48_000)
    assert understand(wav(noise), language)["status"] == 422
    assert understand(wav(np.zeros(32_000)), language)["status"] == 422


@pytest.mark.parametrize(
    ("audio", "extra"),
    [
        (b"OggS", {"language": "xx"}),
        (b"", {}),
        (b"OggS pas un son", {}),
        (b"OggS", {"question": {"type": "photo"}}),
        (b"OggS", {"question": {"type": "select"}}),
        (b"0" * 2**22, {}),
    ],
)
def test_invalid_request_is_rejected(audio: bytes, extra: dict[str, str]) -> None:
    assert understand(audio, **extra)["status"] == 422


def test_a_busy_engine_says_so(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(engine, "PATIENCE", 0.01)
    with engine._turn:
        assert understand((VOICES / "fr-cent.ogg").read_bytes())["status"] == 503


def test_long_recording_is_cut() -> None:
    assert len(engine.decode(wav(np.full(60 * 16_000, 0.1)))) == engine.LONGEST


def test_recorded_question(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(recordings, "FOLDER", tmp_path)
    ask = {"language": "wo", "text": "Naka nga tudd ?"}
    # Sans enregistrement, pas de fausse lecture.
    assert client.post("/v1/speech", json=ask).status_code == 422
    (tmp_path / "wo").mkdir()
    (tmp_path / "wo" / "naka-nga-tudd.ogg").write_bytes((VOICES / "wo-quatre.ogg").read_bytes())
    response = client.post("/v1/speech", json=ask)
    assert response.headers["content-type"] == "audio/wav"
    assert response.content.startswith(b"RIFF")
    assert client.post("/v1/speech", json={**ask, "language": "fr"}).status_code == 422


def test_recording_name_never_leaves_its_folder() -> None:
    assert recordings.file_name("Quel est votre prénom ?") == "quel-est-votre-prenom"
    assert recordings.file_name("../../etc/passwd") == "etc-passwd"
