# syntax=docker/dockerfile:1
# Contexte de build : ce dossier. Cibles : development, production.
FROM ghcr.io/astral-sh/uv:0.13.17 AS uv

FROM python:3.13.18-slim-trixie AS base
# Deux réserves de mémoire au lieu d'une par cœur : le pic passe de 1,3 à 0,9 Go.
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 MALLOC_ARENA_MAX=2 PATH=/app/.venv/bin:$PATH
RUN useradd --uid 1000 --create-home app && mkdir /app && chown app:app /app
WORKDIR /app
EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=4s --start-period=15s --retries=3 \
  CMD ["python", "-c", "import urllib.request as r; r.urlopen('http://127.0.0.1:8000/health', timeout=3)"]

FROM base AS installer
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never UV_COMPILE_BYTECODE=1 UV_CACHE_DIR=/uv-cache
USER app
COPY --chown=app:app pyproject.toml uv.lock ./
RUN --mount=type=cache,id=citipod-uv,target=/uv-cache,uid=1000,gid=1000 \
  uv sync --frozen --no-dev --no-install-project

# Modèles : version et empreinte fixées. L'image les contient, le service n'a pas besoin d'Internet.
# Français et anglais : Whisper « small » (OpenAI, licence MIT), déjà converti.
FROM scratch AS model-fr
WORKDIR /models/fr
ADD --checksum=sha256:b55496ac7940a7ae47d2c01eab40edfd8701feec1229d9cce3b40014383fb828 --chmod=644 \
  https://huggingface.co/Systran/faster-whisper-small/resolve/536b0662742c02347bc0e980a01041f333bce120/config.json ./
ADD --checksum=sha256:3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671 --chmod=644 \
  https://huggingface.co/Systran/faster-whisper-small/resolve/536b0662742c02347bc0e980a01041f333bce120/model.bin ./
ADD --checksum=sha256:fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab --chmod=644 \
  https://huggingface.co/Systran/faster-whisper-small/resolve/536b0662742c02347bc0e980a01041f333bce120/tokenizer.json ./
ADD --checksum=sha256:34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913 --chmod=644 \
  https://huggingface.co/Systran/faster-whisper-small/resolve/536b0662742c02347bc0e980a01041f333bce120/vocabulary.txt ./

# Wolof : le même, entraîné par ngia sur des voix sénégalaises (licence Apache 2.0).
FROM scratch AS model-wo-source
WORKDIR /source
ADD --checksum=sha256:9715fd2243b6f06a5858b5e32950d2853f73dd5bc201aafcf76f5082a2d8acd1 --chmod=644 \
  https://huggingface.co/ngia/whisper-small-wolof/resolve/af6d76559b90911952ef78261d3c26e107a3afc8/added_tokens.json ./
ADD --checksum=sha256:fb4c6d6b832dfade658faae7e6cfb48329b77e934702cc771e5e8ec675bc8482 --chmod=644 \
  https://huggingface.co/ngia/whisper-small-wolof/resolve/af6d76559b90911952ef78261d3c26e107a3afc8/config.json ./
ADD --checksum=sha256:ddbb1ca681a3fc6a19fa14c305c419f5569a8322772292aa416ae86c4521da4d --chmod=644 \
  https://huggingface.co/ngia/whisper-small-wolof/resolve/af6d76559b90911952ef78261d3c26e107a3afc8/generation_config.json ./
ADD --checksum=sha256:2df2990a395e35e8dfbc7511e08c12d56018d8d04691e0133e5d63b21e154dc6 --chmod=644 \
  https://huggingface.co/ngia/whisper-small-wolof/resolve/af6d76559b90911952ef78261d3c26e107a3afc8/merges.txt ./
ADD --checksum=sha256:4ca87c278cccf7f76deb291404555b23970d237e8f5efe0f3953a4394f5c42f4 --chmod=644 \
  https://huggingface.co/ngia/whisper-small-wolof/resolve/af6d76559b90911952ef78261d3c26e107a3afc8/model.safetensors ./
ADD --checksum=sha256:bf1c507dc8724ca9cf9903640dacfb69dae2f00edee4f21ceba106a7392f26dd --chmod=644 \
  https://huggingface.co/ngia/whisper-small-wolof/resolve/af6d76559b90911952ef78261d3c26e107a3afc8/normalizer.json ./
ADD --checksum=sha256:a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d --chmod=644 \
  https://huggingface.co/ngia/whisper-small-wolof/resolve/af6d76559b90911952ef78261d3c26e107a3afc8/preprocessor_config.json ./
ADD --checksum=sha256:e67ae3a0aaa99abcd9f187138e12db1f65c16a14761c50ef10eef2c174a7a691 --chmod=644 \
  https://huggingface.co/ngia/whisper-small-wolof/resolve/af6d76559b90911952ef78261d3c26e107a3afc8/special_tokens_map.json ./
ADD --checksum=sha256:2a4c4281cf9f51ac6ccc406fdc711a087afe6530f671fa7b80953edc498275ce --chmod=644 \
  https://huggingface.co/ngia/whisper-small-wolof/resolve/af6d76559b90911952ef78261d3c26e107a3afc8/tokenizer_config.json ./
ADD --checksum=sha256:50d6a919f0a0601d56a04eb583c780d18553aa388254ba3158eb6a00f13e2c1a --chmod=644 \
  https://huggingface.co/ngia/whisper-small-wolof/resolve/af6d76559b90911952ef78261d3c26e107a3afc8/vocab.json ./

FROM installer AS model-wo
RUN --mount=type=cache,id=citipod-uv,target=/uv-cache,uid=1000,gid=1000 \
  uv sync --frozen --no-dev --group convert --no-install-project
COPY --from=model-wo-source /source /source
RUN ct2-transformers-converter --model /source --output_dir /tmp/wo --quantization int8 \
  --low_cpu_mem_usage
# Même vocabulaire que le modèle français, dont le fichier est déjà au bon format.
COPY --from=model-fr /models/fr/tokenizer.json /tmp/wo/

FROM installer AS development
RUN --mount=type=cache,id=citipod-uv,target=/uv-cache,uid=1000,gid=1000 \
  uv sync --frozen --no-install-project
ENV PYTHONPATH=/app/src
COPY --from=model-fr /models/fr /models/fr
COPY --from=model-wo /tmp/wo /models/wo
COPY --chown=app:app . .
CMD ["uvicorn", "citipod_voice.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--reload", "--reload-dir", "src"]

FROM installer AS builder
COPY --chown=app:app src ./src
RUN --mount=type=cache,id=citipod-uv,target=/uv-cache,uid=1000,gid=1000 \
  uv sync --frozen --no-dev --no-editable

FROM base AS production
COPY --from=model-fr /models/fr /models/fr
COPY --from=model-wo /tmp/wo /models/wo
COPY --from=builder /app/.venv /app/.venv
COPY recordings /app/recordings
USER app
CMD ["uvicorn", "citipod_voice.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
