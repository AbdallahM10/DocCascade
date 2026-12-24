FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app
# The cache mounts keep finished downloads on the build machine (not in the image),
# so a build that stops on a slow connection does not start again from zero.
RUN --mount=type=cache,target=/root/.cache/pip pip install --upgrade "pip>=25.1"
# CPU-only PyTorch: the default Linux package adds gigabytes of GPU libraries.
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --timeout 120 --resume-retries 20 torch --index-url https://download.pytorch.org/whl/cpu
COPY requirements.txt ./
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install --timeout 120 --resume-retries 20 -r requirements.txt

# The embedding model is part of the image, so the service starts without internet access.
# Files already in model-cache/ are reused; otherwise the model is downloaded here.
# Same model revision as in the research project. Keep in step with app/retrieval/dense.py.
ENV HF_HOME=/opt/models
COPY model-cache/ /opt/models/
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('sentence-transformers/all-MiniLM-L6-v2', revision='1110a243fdf4706b3f48f1d95db1a4f5529b4d41')"
ENV HF_HUB_OFFLINE=1

COPY app ./app
RUN useradd --create-home appuser && mkdir -p /app/data && chown -R appuser /app/data
USER appuser

EXPOSE 8000
HEALTHCHECK --interval=10s --timeout=3s --start-period=60s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/livez')" || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
