FROM python:3.12-slim

WORKDIR /app

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST=0.0.0.0 \
    PORT=8090 \
    CHANDRA_DB_PATH=/app/data/chandra.db

RUN apt-get update && apt-get install -y --no-install-recommends \
        curl \
        libgomp1 \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY ocr_app.py db.py models.json ./
COPY backend ./backend

RUN mkdir -p /app/data

EXPOSE 8090

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD curl -sf "http://127.0.0.1:${PORT}/api/models" >/dev/null || exit 1

CMD ["sh", "-c", "exec uvicorn ocr_app:app --host ${HOST:-0.0.0.0} --port ${PORT:-8090}"]
