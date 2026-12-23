"""DocMind search service: extraction, chunking, indexing and cascaded search."""

from fastapi import Depends, FastAPI

from app.security import require_internal_key

app = FastAPI(title="DocMind search service", version="0.1.0")


@app.get("/health", dependencies=[Depends(require_internal_key)])
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/livez")
def livez() -> dict[str, str]:
    """Unauthenticated liveness probe, used only by the Docker health check."""
    return {"status": "ok"}
