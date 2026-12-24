# DRAFT, NOT DEPLOYED, NOT BUILT, NOT RUN ON A HOST. Image is built by the host or CI (ADR-0052: no Docker on the laptop).
# Atlas AI service (Python 3.12, FastAPI). Build context: the ai/ folder.   docker build -f ai/Dockerfile ai
# Runtime deps come from requirements-service.txt with the test-only pgserver line removed.
# No secret is baked in. Settings arrive as env vars (see deploy/ENVIRONMENT.md).

FROM python:3.12-slim AS build
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /w
COPY requirements-service.txt .
# pgserver is a scratch-Postgres helper for tests only; drop it (and any pytest line) from the image.
RUN grep -viE '^(pgserver|pytest)' requirements-service.txt > req-runtime.txt \
 && python -m venv /opt/venv \
 && /opt/venv/bin/pip install -r req-runtime.txt
# Fetch the embedding model into the image so the first request does not download it (bge-small, about 130 MB).
ENV FASTEMBED_CACHE_PATH=/opt/models
RUN /opt/venv/bin/python -c "from fastembed import TextEmbedding; TextEmbedding(model_name='BAAI/bge-small-en-v1.5')"

FROM python:3.12-slim AS runtime
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 \
    PATH=/opt/venv/bin:$PATH \
    FASTEMBED_CACHE_PATH=/opt/models \
    PORT=8000
WORKDIR /app
# Reads scanned PDF pages when ATLAS_OCR=1 (service/ocr.py). About 100 MB of image; no memory is used while it is off.
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils tesseract-ocr tesseract-ocr-eng \
 && rm -rf /var/lib/apt/lists/*
RUN useradd --system --uid 10001 --no-create-home atlas
COPY --from=build /opt/venv /opt/venv
COPY --from=build /opt/models /opt/models
# The atlas_ai package (service imports agent, llm too). vector_lab, tests and requirements extras are not copied.
COPY atlas_ai/ /app/atlas_ai/
RUN chown -R atlas /opt/models
USER atlas
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
  CMD ["python", "-c", "import os,urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:%s/health/live' % os.environ.get('PORT','8000'), timeout=4).status == 200 else 1)"]
CMD ["sh", "-c", "exec uvicorn --factory atlas_ai.service.main:create_app_from_env --host 0.0.0.0 --port ${PORT:-8000}"]
