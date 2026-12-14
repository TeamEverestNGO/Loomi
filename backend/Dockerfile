# syntax=docker/dockerfile:1

FROM python:3.12-slim AS build
WORKDIR /src

RUN python -m venv /opt/venv
ENV PATH="/opt/venv/bin:$PATH"

RUN --mount=type=bind,source=requirements.txt,target=requirements.txt \
    --mount=type=cache,target=/root/.cache/pip \
    pip install -r requirements.txt

FROM python:3.12-slim AS runtime
WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/opt/venv/bin:$PATH" \
    HOST=0.0.0.0 \
    PORT=8091 \
    CHANDRA_DB_PATH=/app/data/chandra.db \
    HF_HOME=/app/hf-cache \
    XDG_CACHE_HOME=/app/hf-cache

RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    apt-get update && apt-get install -y --no-install-recommends \
        libgomp1 \
        ca-certificates

RUN groupadd --system --gid 1001 appgroup && \
    useradd --system --uid 1001 --gid appgroup --no-create-home appuser && \
    mkdir -p /app/data /app/hf-cache && \
    chown -R 1001:1001 /app/data /app/hf-cache

COPY --from=build --chown=1001:1001 /opt/venv /opt/venv
COPY --chown=1001:1001 ocr_app.py db.py models.json certificate_templates*.json ./
COPY --chown=1001:1001 backend ./backend

USER 1001:1001
EXPOSE 8091

LABEL org.opencontainers.image.source="https://github.com/TeamEverestNGO/Loomi"

CMD ["sh", "-c", "exec uvicorn ocr_app:app --host ${HOST:-0.0.0.0} --port ${PORT:-8091} --proxy-headers --forwarded-allow-ips='*' --timeout-graceful-shutdown 25"]
