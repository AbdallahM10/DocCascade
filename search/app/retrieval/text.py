"""Text preparation shared by the search methods.

`tokenize` comes from the Cascaded Blended RAG research code (src/bm25_retriever.py).
"""

import re
from pathlib import PurePath

# Common English words that say nothing about the topic of a question. In a small
# collection they can look rare, so they would mislead both BM25 and the router.
_STOP_WORDS_TEXT = """
a an and are as at be been but by can could did do does for from had has have how i if in into
is it its me my no not of on or our shall she he should so some such than that the their them
then there these they this those to us was we were what when where which who whom whose why
will with would you your
"""
STOP_WORDS = frozenset(_STOP_WORDS_TEXT.split())


def tokenize(text: str) -> list[str]:
    return re.findall(r"\w+", text.lower())


def query_tokens(query: str) -> list[str]:
    """Tokens of a question without stop words (unless it has nothing else)."""
    tokens = tokenize(query)
    return [t for t in tokens if t not in STOP_WORDS] or tokens


def chunk_title(file_name: str, heading: str | None) -> str:
    """Searchable title of a chunk: "Procedures_2025.pdf" + "Allergies" -> readable words."""
    name = re.sub(r"[_\-.]+", " ", PurePath(file_name).stem)
    return f"{name} {heading}".strip() if heading else name.strip()
