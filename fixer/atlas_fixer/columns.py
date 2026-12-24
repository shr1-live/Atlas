"""The column names of an Excel or CSV file on this computer, so that a new app fits the person's own file.

Only the first row is looked at, and only when it really looks like names: a first row with numbers, dates or e-mail addresses is data,
and nothing of it is used. No other row ever leaves this module.
"""
from __future__ import annotations

import csv
import io
import re
import zipfile
from pathlib import Path
from xml.etree import ElementTree

MOST = 40
MAX_PART = 30_000_000
_NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def _names(row: list[str]) -> list[str]:
    cells = [re.sub(r"[\x00-\x1f\s]+", " ", c or "").strip() for c in row]
    while cells and not cells[-1]:
        cells.pop()
    named = [c for c in cells if c]
    if len(named) < 2 or len({c.casefold() for c in named}) < len(named) or len(named) * 2 < len(cells):
        return []
    if any(len(c) > 40 or "@" in c or not re.search(r"[^\W\d_]", c) or len(re.findall(r"\d", c)) > 4 for c in named):
        return []
    return named[:MOST]


def _part(z: zipfile.ZipFile, name: str) -> bytes:
    with z.open(name) as f:
        data = f.read(MAX_PART + 1)
    if len(data) > MAX_PART or b"<!DOCTYPE" in data[:4000] or b"<!ENTITY" in data:
        raise ValueError(name)
    return data


def _xlsx(path: Path) -> list[str]:
    with zipfile.ZipFile(path) as z:
        sheets = sorted((n for n in z.namelist() if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)), key=lambda n: int(re.findall(r"\d+", n)[0]))
        root = ElementTree.fromstring(_part(z, sheets[0]))
        row = next((r for r in root.iter(_NS + "row") if len(r)), None)
        if row is None:
            return []
        shared: list[str] = []
        if any(c.get("t") == "s" for c in row):
            shared = ["".join(t.text or "" for t in si.iter(_NS + "t")) for si in ElementTree.fromstring(_part(z, "xl/sharedStrings.xml")).iter(_NS + "si")]
        out = []
        for c in row:
            v = c.find(_NS + "v")
            if c.get("t") == "s" and v is not None:
                out.append(shared[int(v.text or 0)])
            elif c.get("t") == "inlineStr":
                out.append("".join(t.text or "" for t in c.iter(_NS + "t")))
            else:
                out.append((v.text if v is not None else "") or "")      # a number: then it is no row of names
        return out


def _csv(path: Path) -> list[str]:
    with path.open("rb") as f:
        head = f.read(20_000)
    for enc in ("utf-16",) if head[:2] in (b"\xff\xfe", b"\xfe\xff") else ("utf-8-sig", "cp1252"):
        try:
            text = head[: len(head) // 2 * 2].decode(enc) if enc == "utf-16" else head.decode(enc, "strict" if len(head) < 20_000 else "ignore")
            break
        except UnicodeDecodeError:
            continue
    else:
        return []
    line = next((x for x in text.splitlines() if x.strip()), "")
    by = max(",;\t|", key=line.count)
    return next(csv.reader(io.StringIO(line), delimiter=by), [])


def columns(path: Path) -> list[str]:
    """[] when there are none, or when the file cannot be read."""
    try:
        kind = path.suffix.lower()
        return _names(_xlsx(path) if kind in (".xlsx", ".xlsm") else _csv(path) if kind in (".csv", ".tsv", ".txt") else [])
    except (OSError, ValueError, KeyError, IndexError, zipfile.BadZipFile, ElementTree.ParseError, csv.Error, RuntimeError, NotImplementedError):
        return []


def note(path: Path) -> str:
    """What the AI is told about the file."""
    cols = columns(path)
    name = re.sub(r"[\x00-\x1f\"]", "", path.name)[:120]
    said = f'The person will open the own file "{name}" in the app. '
    return said + (f"Its columns are: {'; '.join(cols)}. Use exactly these names, make the example data with the same columns, and let the app find the columns by name. You do not know its rows."
                   if cols else "Its columns are not known: the app must let the person choose the columns.")
