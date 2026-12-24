"""DocCascade search service: extraction, chunking, indexing and cascaded search."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import lru_cache
from typing import Annotated

from fastapi import APIRouter, Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse

from app.config import get_settings
from app.eval.compare import RESULTS_PATH
from app.ingest.chunk import chunk_sections
from app.ingest.extract import extract
from app.ingest.models import ExtractionError
from app.retrieval.dense import MiniLMEncoder
from app.retrieval.engine import SearchEngine
from app.retrieval.store import ChunkStore
from app.schemas import ChunkOut, IndexResponse, ObjectId, SearchRequest, SearchResponse
from app.security import require_internal_key


@lru_cache
def get_engine() -> SearchEngine:
    """The one search engine of this process. Tests replace it with a small one."""
    settings = get_settings()
    encoder = MiniLMEncoder()
    encoder.encode(["warm up"])  # The first call is slow; do not let a user pay for it.
    return SearchEngine(ChunkStore(settings.data_dir), encoder, settings.thresholds)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    get_engine()  # Load the model before accepting requests.
    yield


app = FastAPI(title="DocCascade search service", version="0.1.0", lifespan=lifespan)

# Every route on this router needs the X-Internal-Key header.
internal = APIRouter(dependencies=[Depends(require_internal_key)])

Engine = Annotated[SearchEngine, Depends(get_engine)]


@internal.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# Plain `def`, not `async def`: this is CPU work, so FastAPI runs it in a
# worker thread and health checks keep answering in the meantime.
@internal.post("/index")
def index_document(
    engine: Engine,
    workspace_id: Annotated[ObjectId, Form(alias="workspaceId")],
    document_id: Annotated[ObjectId, Form(alias="documentId")],
    file_name: Annotated[str, Form(alias="fileName", max_length=255)],
    file: Annotated[UploadFile, File()],
) -> IndexResponse:
    """Extracts, chunks and indexes a document. Sending it again replaces it."""
    try:
        document = extract(file.file.read())
    except ExtractionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    chunks = chunk_sections(document_id, document.sections)
    engine.add_document(workspace_id, document_id, file_name, chunks)
    return IndexResponse(
        page_count=document.page_count, chunks=[ChunkOut.model_validate(c) for c in chunks]
    )


@internal.delete("/index/{workspace_id}/{document_id}", status_code=204)
def delete_document(engine: Engine, workspace_id: ObjectId, document_id: ObjectId) -> None:
    engine.delete_document(workspace_id, document_id)


@internal.get("/evaluation")
def evaluation() -> FileResponse:
    """The last comparison of the search methods, made by `python -m app.eval.compare`."""
    return FileResponse(RESULTS_PATH, media_type="application/json")


@internal.post("/search")
def search(engine: Engine, request: SearchRequest) -> SearchResponse:
    """`auto` lets the router choose. `fast` and `full` force a route, for comparisons."""
    outcome = engine.search(request.workspace_id, request.query, request.top_k, request.mode)
    return SearchResponse.model_validate(outcome)


app.include_router(internal)


@app.get("/livez")
def livez() -> dict[str, str]:
    """Unauthenticated liveness probe, used only by the Docker health check."""
    return {"status": "ok"}
