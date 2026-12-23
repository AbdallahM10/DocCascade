"""DocMind search service: extraction, chunking, indexing and cascaded search."""

from typing import Annotated

from fastapi import APIRouter, Depends, FastAPI, File, Form, HTTPException, UploadFile

from app.config import Settings, get_settings
from app.ingest.chunk import chunk_sections
from app.ingest.extract import extract
from app.ingest.models import ExtractionError
from app.retrieval.store import ChunkStore
from app.schemas import ChunkOut, IndexResponse, ObjectId
from app.security import require_internal_key

app = FastAPI(title="DocMind search service", version="0.1.0")

# Every route on this router needs the X-Internal-Key header.
internal = APIRouter(dependencies=[Depends(require_internal_key)])


def get_store(settings: Annotated[Settings, Depends(get_settings)]) -> ChunkStore:
    return ChunkStore(settings.data_dir)


Store = Annotated[ChunkStore, Depends(get_store)]


@internal.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# Plain `def`, not `async def`: extraction is CPU work, so FastAPI runs it in a
# worker thread and health checks keep answering in the meantime.
@internal.post("/index")
def index_document(
    store: Store,
    workspace_id: Annotated[ObjectId, Form(alias="workspaceId")],
    document_id: Annotated[ObjectId, Form(alias="documentId")],
    file_name: Annotated[str, Form(alias="fileName", max_length=255)],
    file: Annotated[UploadFile, File()],
) -> IndexResponse:
    """Extracts, chunks and stores a document. Sending it again replaces it."""
    try:
        document = extract(file.file.read())
    except ExtractionError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    chunks = chunk_sections(document_id, document.sections)
    store.save(workspace_id, document_id, file_name, chunks)
    return IndexResponse(
        page_count=document.page_count, chunks=[ChunkOut.model_validate(c) for c in chunks]
    )


@internal.delete("/index/{workspace_id}/{document_id}", status_code=204)
def delete_document(store: Store, workspace_id: ObjectId, document_id: ObjectId) -> None:
    store.delete(workspace_id, document_id)


app.include_router(internal)


@app.get("/livez")
def livez() -> dict[str, str]:
    """Unauthenticated liveness probe, used only by the Docker health check."""
    return {"status": "ok"}
