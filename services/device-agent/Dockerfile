# syntax=docker/dockerfile:1
# Contexte de build : ce dossier. Cibles : development, production.
FROM ghcr.io/astral-sh/uv:0.13.17 AS uv

FROM python:3.13.18-slim-trixie AS base
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PATH=/app/.venv/bin:$PATH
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

FROM installer AS development
RUN --mount=type=cache,id=citipod-uv,target=/uv-cache,uid=1000,gid=1000 \
  uv sync --frozen --no-install-project
ENV PYTHONPATH=/app/src
COPY --chown=app:app . .
CMD ["uvicorn", "--factory", "citipod_device_agent.main:app_from_env", "--host", "0.0.0.0", "--port", "8000", "--no-access-log", "--reload", "--reload-dir", "src"]

FROM installer AS builder
COPY --chown=app:app src ./src
RUN --mount=type=cache,id=citipod-uv,target=/uv-cache,uid=1000,gid=1000 \
  uv sync --frozen --no-dev --no-editable

FROM base AS production
COPY --from=builder /app/.venv /app/.venv
USER app
CMD ["uvicorn", "--factory", "citipod_device_agent.main:app_from_env", "--host", "0.0.0.0", "--port", "8000", "--no-access-log"]
