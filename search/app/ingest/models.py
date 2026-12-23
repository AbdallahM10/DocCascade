"""Data types shared by extraction, chunking and storage."""

from dataclasses import dataclass


class ExtractionError(Exception):
    """The file cannot be used. The message is shown to the user, so keep it plain."""


@dataclass(frozen=True)
class Section:
    """A piece of a document that chunks never cross: one PDF page or one Word section.

    `text[start:end]` is the section. For a PDF, `text` is the page's text; for Word,
    it is the whole document's text. Chunk offsets always refer to `text`.
    """

    text: str
    start: int
    end: int
    page: int | None = None
    heading: str | None = None
    # Word only: (start offset, paragraph index) for each paragraph in the section.
    paragraphs: tuple[tuple[int, int], ...] = ()


@dataclass(frozen=True)
class ExtractedDocument:
    sections: list[Section]
    page_count: int | None


@dataclass(frozen=True)
class Chunk:
    chunk_id: str
    order: int
    text: str
    page: int | None
    paragraph: int | None
    char_start: int
    char_end: int
    heading: str | None
