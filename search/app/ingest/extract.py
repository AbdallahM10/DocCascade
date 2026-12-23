"""Turns a PDF or Word file into text sections."""

import io
import threading
import zipfile

import docx
import pymupdf
from docx.document import Document as DocxDocument
from docx.table import Table

from app.ingest.models import ExtractedDocument, ExtractionError, Section

# Split ligatures ("ﬁ" -> "fi") and join words hyphenated across lines, so search finds them.
PDF_TEXT_FLAGS = (
    pymupdf.TEXTFLAGS_TEXT & ~pymupdf.TEXT_PRESERVE_LIGATURES
) | pymupdf.TEXT_DEHYPHENATE

# A small .docx (a zip file) can unpack to gigabytes. Refuse those before opening them.
MAX_DOCX_UNPACKED_BYTES = 200 * 1024 * 1024

# PyMuPDF is not thread-safe, and FastAPI runs our endpoints in several threads.
_pdf_lock = threading.Lock()


def extract(data: bytes) -> ExtractedDocument:
    """Picks the reader from the file's content, not from its name."""
    if b"%PDF-" in data[:1024]:
        return extract_pdf(data)
    if data.startswith(b"PK"):
        return extract_docx(data)
    raise ExtractionError("This file is not a valid PDF or Word (.docx) document.")


def extract_pdf(data: bytes) -> ExtractedDocument:
    with _pdf_lock:
        try:
            with pymupdf.open(stream=data, filetype="pdf") as pdf:
                if pdf.needs_pass:
                    raise ExtractionError("This PDF is protected by a password.")
                pages = [page.get_text("text", flags=PDF_TEXT_FLAGS) for page in pdf]
        except ExtractionError:
            raise
        except Exception as exc:
            raise ExtractionError("This PDF is damaged and could not be read.") from exc

    sections = [
        Section(text=text, start=0, end=len(text), page=number)
        for number, text in enumerate(pages, start=1)
        if text.strip()
    ]
    if not sections:
        raise ExtractionError("This PDF has no text. It may be a scan, which is not supported yet.")
    return ExtractedDocument(sections=sections, page_count=len(pages))


def extract_docx(data: bytes) -> ExtractedDocument:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            unpacked = sum(item.file_size for item in archive.infolist())
        if unpacked > MAX_DOCX_UNPACKED_BYTES:
            raise ExtractionError("This Word document is too large to process.")
        blocks = _docx_blocks(docx.Document(io.BytesIO(data)))
    except ExtractionError:
        raise
    except Exception as exc:
        raise ExtractionError("This Word document is damaged and could not be read.") from exc

    full_text = "\n".join(text for text, _ in blocks)
    sections: list[Section] = []
    heading: str | None = None
    paragraphs: list[tuple[int, int]] = []
    has_body = False
    offset = 0

    def close_section(end: int) -> None:
        if paragraphs:
            start = paragraphs[0][0]
            sections.append(
                Section(full_text, start, end, heading=heading, paragraphs=tuple(paragraphs))
            )

    for index, (text, is_heading) in enumerate(blocks):
        # A heading starts a new section. Headings in a row stay together with the text below.
        if is_heading and has_body:
            close_section(offset)
            paragraphs, has_body = [], False
        if is_heading:
            heading = text.strip()
        else:
            has_body = True
        paragraphs.append((offset, index))
        offset += len(text) + 1
    close_section(len(full_text))

    if not sections:
        raise ExtractionError("This Word document has no text.")
    return ExtractedDocument(sections=sections, page_count=None)


def _docx_blocks(document: DocxDocument) -> list[tuple[str, bool]]:
    """Non-empty paragraphs and table rows in reading order, as (text, is_heading)."""
    blocks: list[tuple[str, bool]] = []
    for item in document.iter_inner_content():
        if isinstance(item, Table):
            blocks.extend((row, False) for row in _table_rows(item))
        elif item.text.strip():
            style = (item.style.name or "") if item.style else ""
            blocks.append((item.text, style.startswith(("Heading", "Title"))))
    return blocks


def _table_rows(table: Table) -> list[str]:
    rows = []
    for row in table.rows:
        cells: list[str] = []
        previous = None
        for cell in row.cells:
            # python-docx repeats a merged cell once per column it covers.
            if cell._tc is not previous and cell.text.strip():
                cells.append(" ".join(cell.text.split()))
            previous = cell._tc
        if cells:
            rows.append(" | ".join(cells))
    return rows
