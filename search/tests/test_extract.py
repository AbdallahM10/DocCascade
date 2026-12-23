import docx
import pytest

from app.ingest import extract as extract_module
from app.ingest.extract import extract
from app.ingest.models import ExtractionError
from tests.files import docx_bytes, make_pdf


def test_pdf_keeps_page_numbers_and_skips_empty_pages() -> None:
    result = extract(make_pdf(["First page", "", "Third page"]))
    assert result.page_count == 3
    assert [(s.page, s.text.strip()) for s in result.sections] == [
        (1, "First page"),
        (3, "Third page"),
    ]


@pytest.mark.parametrize(
    ("data", "message"),
    [
        (make_pdf(["", ""]), "no text"),
        (make_pdf(["Secret"], password="pw"), "password"),
        (b"%PDF-1.7 broken", "damaged"),
        (b"PK\x03\x04 broken", "damaged"),
        (b"plain text", "not a valid"),
        (docx_bytes(docx.Document()), "no text"),
    ],
)
def test_unusable_files_get_a_clear_message(data: bytes, message: str) -> None:
    with pytest.raises(ExtractionError, match=message):
        extract(data)


def test_docx_splits_on_headings_and_reads_tables_in_order() -> None:
    document = docx.Document()
    document.add_paragraph("Intro text.")
    document.add_heading("Allergies", level=1)
    document.add_heading("Penicillin", level=2)
    document.add_paragraph("Stop the drug.")
    table = document.add_table(rows=1, cols=3)
    table.cell(0, 0).merge(table.cell(0, 1)).text = "Dose"
    table.cell(0, 2).text = "5 mg"

    result = extract(docx_bytes(document))
    assert result.page_count is None
    assert [(s.heading, s.text[s.start : s.end].strip()) for s in result.sections] == [
        (None, "Intro text."),
        ("Penicillin", "Allergies\nPenicillin\nStop the drug.\nDose | 5 mg"),
    ]


def test_docx_that_unpacks_too_large_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(extract_module, "MAX_DOCX_UNPACKED_BYTES", 10)
    document = docx.Document()
    document.add_paragraph("Hello")
    with pytest.raises(ExtractionError, match="too large"):
        extract(docx_bytes(document))
