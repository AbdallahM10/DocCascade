"""Splits text sections into overlapping chunks of about 300 words."""

import re
from bisect import bisect_right

from app.ingest.models import Chunk, Section

MIN_WORDS = 250
TARGET_WORDS = 300
MAX_WORDS = 350
OVERLAP_WORDS = 50

_WORD = re.compile(r"\S+")
_SENTENCE_END = re.compile(r"[.!?؟。][\"'”’)\]]*$")


def chunk_sections(document_id: str, sections: list[Section]) -> list[Chunk]:
    chunks: list[Chunk] = []
    for section in sections:
        for start, end in _windows(section):
            order = len(chunks)
            chunks.append(
                Chunk(
                    chunk_id=f"{document_id}_{order}",
                    order=order,
                    text=section.text[start:end],
                    page=section.page,
                    paragraph=_paragraph_at(section, start),
                    char_start=start,
                    char_end=end,
                    heading=section.heading,
                )
            )
    return chunks


def _windows(section: Section) -> list[tuple[int, int]]:
    """Character ranges of the chunks in one section."""
    words = [m.span() for m in _WORD.finditer(section.text, section.start, section.end)]
    windows = []
    first = 0
    while first < len(words):
        last = _window_end(section.text, words, first)
        windows.append((words[first][0], words[last - 1][1]))
        if last == len(words):
            break
        first = last - OVERLAP_WORDS
    return windows


def _window_end(text: str, words: list[tuple[int, int]], first: int) -> int:
    """Index after the chunk's last word: at a sentence end if there is one in range."""
    if len(words) - first <= MAX_WORDS:
        return len(words)
    for last in range(first + MAX_WORDS, first + MIN_WORDS - 1, -1):
        start, end = words[last - 1]
        if _SENTENCE_END.search(text[start:end]):
            return last
    return first + TARGET_WORDS


def _paragraph_at(section: Section, offset: int) -> int | None:
    if not section.paragraphs:
        return None
    position = bisect_right(section.paragraphs, offset, key=lambda p: p[0]) - 1
    return section.paragraphs[max(position, 0)][1]
