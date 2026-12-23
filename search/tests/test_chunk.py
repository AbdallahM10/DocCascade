from app.ingest.chunk import MAX_WORDS, MIN_WORDS, OVERLAP_WORDS, TARGET_WORDS, chunk_sections
from app.ingest.models import Section


def page(text: str, number: int = 1) -> Section:
    return Section(text=text, start=0, end=len(text), page=number)


def words(count: int, prefix: str = "w") -> str:
    return " ".join(f"{prefix}{i}" for i in range(count))


def test_short_page_is_one_chunk() -> None:
    [chunk] = chunk_sections("doc", [page("  Hello world.\n")])
    assert (chunk.chunk_id, chunk.text, chunk.char_start) == ("doc_0", "Hello world.", 2)


def test_long_page_overlaps_and_loses_no_words() -> None:
    text = words(1000)
    chunks = chunk_sections("doc", [page(text)])
    lists = [c.text.split() for c in chunks]
    assert all(len(w) <= MAX_WORDS for w in lists)
    assert len(lists[0]) == TARGET_WORDS
    for before, after in zip(lists, lists[1:], strict=False):
        assert before[-OVERLAP_WORDS:] == after[:OVERLAP_WORDS]
    assert {w for part in lists for w in part} == set(text.split())


def test_prefers_to_stop_at_a_sentence_end() -> None:
    parts = words(1000).split()
    parts[269] += "."
    first = chunk_sections("doc", [page(" ".join(parts))])[0]
    assert MIN_WORDS <= len(first.text.split()) == 270


def test_never_crosses_pages_and_numbers_chunks_across_them() -> None:
    chunks = chunk_sections("doc", [page(words(400, "a"), 1), page(words(20, "b"), 2)])
    assert [c.order for c in chunks] == list(range(len(chunks)))
    assert [c.page for c in chunks] == [1, 1, 2]
    assert all(w.startswith("b") for w in chunks[-1].text.split())


def test_offsets_point_at_the_chunk_text() -> None:
    text = "\n\n" + words(700).replace(" ", "  \n")
    for chunk in chunk_sections("doc", [page(text)]):
        assert text[chunk.char_start : chunk.char_end] == chunk.text


def test_word_chunks_carry_heading_and_paragraph() -> None:
    text = "Intro\nBody one"
    section = Section(text, 6, len(text), heading="Rules", paragraphs=((6, 1),))
    [chunk] = chunk_sections("doc", [section])
    assert (chunk.heading, chunk.paragraph, chunk.page) == ("Rules", 1, None)
    assert text[chunk.char_start : chunk.char_end] == "Body one"
