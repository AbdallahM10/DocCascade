"""Request and response shapes of the HTTP API (camelCase in JSON)."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from pydantic.alias_generators import to_camel

from app.retrieval.engine import Mode
from app.retrieval.router import Route

# MongoDB ids. The strict pattern also makes them safe to use in file paths.
ObjectId = Annotated[str, StringConstraints(pattern=r"^[0-9a-f]{24}$")]


class ApiModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, from_attributes=True)


class ChunkOut(ApiModel):
    chunk_id: str
    order: int
    text: str
    page: int | None
    paragraph: int | None
    char_start: int
    char_end: int
    heading: str | None


class IndexResponse(ApiModel):
    page_count: int | None
    chunks: list[ChunkOut]


class SearchRequest(ApiModel):
    workspace_id: ObjectId
    query: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
    top_k: Annotated[int, Field(ge=1, le=50)] = 5
    mode: Mode = "auto"


class TelemetryOut(ApiModel):
    s1: float
    s2: float
    gap: float
    max_idf: float
    coverage: float
    decision: str


class TimingsOut(ApiModel):
    load_ms: float
    bm25_ms: float
    dense_ms: float | None
    splade_ms: float | None
    fusion_ms: float | None
    total_search_ms: float


class ResultOut(ApiModel):
    chunk_id: str
    document_id: str
    score: float
    rank: int


class SearchResponse(ApiModel):
    route: Route
    telemetry: TelemetryOut | None
    timings: TimingsOut
    results: list[ResultOut]
