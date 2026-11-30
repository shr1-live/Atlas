"""Tests for the local splitter and the plain-function pipeline (ticket A-005). Expected chunks were produced once by
langchain-text-splitters 's RecursiveCharacterTextSplitter (keep_separator default), which this code replaces. No database needed."""
import pytest

from app.textsplit import Document, RecursiveCharacterTextSplitter

CASES = [('Leave policy.\n\nAnnual leave is 25 days. Carry over is 5 days.\nManager approves.\n\nSick leave needs a note after 3 days.', 60, 10, ['Leave policy.', 'Annual leave is 25 days. Carry over is 5 days.', 'Manager approves.', 'Sick leave needs a note after 3 days.']),
    ('word word word word word word word word word word word word word word word word word word word word word word word word word word word word word word word word word word word word word word word word ', 50, 10, ['word word word word word word word word word word', 'word word word word word word word word word word', 'word word word word word word word word word word', 'word word word word word word word word word word', 'word word word word word word word word']),
    ('xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 50, 5, ['xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx', 'xxxxxxxxxxxxxxxxxxxxxxxxxxxxxx']),
    ('', 50, 5, []),
    ('a\n\n\n\nb\n\n', 20, 0, ['a\n\n\n\nb']),
    ('one two three four five six seven eight nine ten', 20, 8, ['one two three four', 'four five six seven', 'seven eight nine', 'nine ten'])]


@pytest.mark.parametrize("text,size,overlap,expected", CASES)
def test_splitter_matches_the_original_output(text, size, overlap, expected):
    assert RecursiveCharacterTextSplitter(chunk_size=size, chunk_overlap=overlap).split_text(text) == expected


def test_overlap_larger_than_size_is_rejected():
    with pytest.raises(ValueError):
        RecursiveCharacterTextSplitter(chunk_size=10, chunk_overlap=11)


def test_no_chunk_is_empty_and_text_is_not_lost():
    text = ("alpha beta" + chr(10) + chr(10) + "gamma delta epsilon" + chr(10) + "zeta ") * 20
    parts = RecursiveCharacterTextSplitter(chunk_size=40, chunk_overlap=0).split_text(text)
    squash = lambda x: "".join(x.split())
    assert parts and all(p.strip() for p in parts)
    assert squash("".join(parts)) == squash(text)


def test_document_holds_text_and_metadata():
    d = Document(page_content="hi", metadata={"part": 1})
    assert d.page_content == "hi" and d.metadata == {"part": 1}
