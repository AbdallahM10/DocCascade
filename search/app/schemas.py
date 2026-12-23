"""Request and response shapes of the HTTP API (camelCase in JSON)."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints
from pydantic.alias_generators import to_camel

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
