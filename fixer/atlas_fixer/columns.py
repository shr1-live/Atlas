"""The column names of an Excel or CSV file on this computer, so that a new app fits the person's own file.

Only the first row is used, and only when it really looks like names: without numbers and e-mail addresses, and with values below it.
No other row ever leaves this module. The person sees the names before the AI gets them, because no rule can be sure.
"""
from __future__ import annotations

import csv
import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree

MOST = 40
LOOK = 6                        # rows; all but the first only to see whether there are values below the names
MAX_PART = 30_000_000
_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def _names(row: list[str]) -> list[str]:
    cells = [re.sub(r"[\x00-\x1f\s]+", " ", c or "").strip() for c in row]
    while cells and not cells[-1]:
        cells.pop()
    named = [c for c in cells if c]
    if len(named) < 2 or len({c.casefold() for c in named}) < len(named) or len(named) * 2 < len(cells):
        return []
    if any(len(c) > 40 or "@" in c or ":" in c or not re.search(r"[^\W\d_]", c) or len(re.findall(r"\d", c)) > 2 for c in named):
        return []
    return named[:MOST]


def _elements(z: zipfile.ZipFile, name: str, tag: str):
    """One finished element after the other; each is thrown away before the next is read, so a huge file needs little memory."""
    parser, size = ElementTree.XMLPullParser(("start", "end")), 0
    root = None
    with z.open(name) as f:
        while chunk := f.read(65_536):
            size += len(chunk)
            if size > MAX_PART or b"<!DOCTYPE" in chunk or b"<!ENTITY" in chunk:
                raise ValueError(name)
            parser.feed(chunk)
            for event, e in parser.read_events():
                root = e if root is None else root
                if event == "end" and e.tag == _NS + tag:
                    yield e
                    e.clear()
                elif event == "end" and tag == "row" and e.tag == _NS + "sheetData":
                    return
            if root is not None and tag == "si":
                root.clear()


def _xlsx(path: Path) -> list[list[str]]:
    with zipfile.ZipFile(path) as z:
        sheets = sorted((n for n in z.namelist() if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)), key=lambda n: int(re.findall(r"\d+", n)[0]))
        rows: list[list[tuple[str, str]]] = []
        for e in _elements(z, sheets[0], "row"):
            row = [(c.get("t") or "n", "".join(t.text or "" for t in c.iter(_NS + "t")) if c.get("t") == "inlineStr" else (c.findtext(_NS + "v") or "")) for c in e]
            if any(v for _, v in row):
                rows.append(row)
            if len(rows) == LOOK:
                break
        want = {int(v) for r in rows for t, v in r if t == "s" and v}
        shared: dict[int, str] = {}
        if want:
            for i, e in enumerate(_elements(z, "xl/sharedStrings.xml", "si")):
                if i in want:
                    shared[i] = "".join(t.text or "" for t in e.iter(_NS + "t"))
                if i >= max(want):
                    break
        return [[shared.get(int(v), "") if t == "s" and v else v for t, v in r] for r in rows]


def _csv(path: Path) -> list[list[str]]:
    with path.open("rb") as f:
        head = f.read(20_000)
    text = ""
    for enc in ("utf-16",) if head[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig", "cp1252"):
        try:
            text = head[: len(head) // 2 * 2].decode(enc) if enc == "utf-16" else head.decode(enc, "strict" if len(head) < 20_000 else "ignore")
            break
        except UnicodeDecodeError:
            continue
    lines = [x for x in text.splitlines() if x.strip()][:LOOK]
    by = max(",;\t|", key=lines[0].count) if lines else ","
    return list(csv.reader(lines, delimiter=by))


_VALUE = re.compile(r"\W*\d[\d.,:/\- ]*\W*(?:[a-z]{0,3}\.?)?", re.IGNORECASE)      # a number, an amount, a date


def columns(path: Path) -> list[str]:
    """[] when there are none, when nobody can be sure that they are names, or when the file cannot be read."""
    try:
        kind = path.suffix.lower()
        rows = _xlsx(path) if kind in (".xlsx", ".xlsm") else _csv(path) if kind in (".csv", ".tsv", ".txt") else []
        names = _names(rows[0]) if rows else []
        # Names stand over values: at least one column must have a number or a date below. Else the first row could be data as well.
        return names if any(_VALUE.fullmatch(c.strip()) for r in rows[1:] for c in r) else []
    except (OSError, ValueError, KeyError, IndexError, zipfile.BadZipFile, ElementTree.ParseError, csv.Error, RuntimeError, NotImplementedError):
        return []


def note(path: Path) -> str:
    """What the AI is told about the file."""
    cols = columns(path)
    name = re.sub(r"[\x00-\x1f\"]", "", path.name)[:120]
    said = f'The person will open the own file "{name}" in the app. '
    return said + (f"Its columns are: {'; '.join(cols)}. Use exactly these names, make the example data with the same columns, and let the app find the columns by name. You do not know its rows."
                   if cols else "Its columns are not known: the app must let the person choose the columns.")
