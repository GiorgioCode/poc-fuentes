FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8001 CAPAS_CACHE_DIR=/state/cache CAPAS_TRANSLATION_MODELS=/state/models
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 ca-certificates && rm -rf /var/lib/apt/lists/* \
    && useradd -m atlas && mkdir /state && chown atlas /state
COPY requirements*.txt .
RUN pip install --no-cache-dir -r requirements-local.txt
COPY backend/ backend/
COPY scripts/ scripts/
COPY data/ data/
USER atlas
CMD ["sh","-c","exec python -m uvicorn backend.app:app --host 0.0.0.0 --port \"$PORT\""]
