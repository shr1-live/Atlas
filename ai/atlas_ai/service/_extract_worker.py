"""Extraction worker. Runs in a separate process (python -I) with a timeout set by the parent.

Reads the file bytes from stdin, writes one JSON line to stdout:
  {"ok": true, "text": "..."}  or  {"ok": false, "code": "...", "message": "..."}
Only the standard library and pypdf are used. Untrusted input never reaches the service process.
Usage: _extract_worker.py <pdf|docx> <max_pages> <max_entries> <max_unpacked> <max_chars>
"""
import io
import json
import sys
import zipfile
import xml.etree.ElementTree as ET

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def fail(code, message):
    print(json.dumps({"ok": False, "code": code, "message": message}))
    sys.exit(0)


def read_bounded(zf, info, budget):
    out = bytearray()
    with zf.open(info) as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            out += chunk
            if len(out) > budget:
                fail("too_large_unpacked", "The document unpacks to too much data.")
    return bytes(out)


def docx_text(data, max_entries, max_unpacked):
    try:
        zf = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        fail("unreadable", "This is not a valid docx file.")
    infos = zf.infolist()
    if len(infos) > max_entries:
        fail("too_many_entries", "The docx has too many parts.")
    if sum(i.file_size for i in infos) > max_unpacked:
        fail("too_large_unpacked", "The document unpacks to too much data.")
    names = {i.filename for i in infos}
    if any("vbaproject" in n.lower() for n in names):
        fail("macros", "Documents with macros are not accepted.")
    if "word/document.xml" not in names:
        fail("unreadable", "This is not a valid docx file.")
    info = zf.getinfo("word/document.xml")
    xml = read_bounded(zf, info, max_unpacked)
    low = xml[:4096].lower()
    if b"<!doctype" in low or b"<!entity" in xml[:65536].lower():
        fail("unreadable", "This docx uses features that are not accepted.")
    try:
        root = ET.fromstring(xml)
    except ET.ParseError:
        fail("unreadable", "This is not a valid docx file.")
    paras = []
    for p in root.iter(W + "p"):
        paras.append("".join(t.text or "" for t in p.iter(W + "t")))
    return "\n".join(paras)


def pdf_text(data, max_pages):
    try:
        from pypdf import PdfReader
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            fail("encrypted", "Encrypted PDF files are not accepted.")
        n = len(reader.pages)
        if n > max_pages:
            fail("too_many_pages", "The PDF has too many pages.")
        return "\n".join((reader.pages[i].extract_text() or "") for i in range(n))
    except SystemExit:
        raise
    except Exception:
        fail("unreadable", "This PDF could not be read.")


def main():
    kind = sys.argv[1]
    max_pages, max_entries, max_unpacked, max_chars = (int(x) for x in sys.argv[2:6])
    data = sys.stdin.buffer.read()
    text = docx_text(data, max_entries, max_unpacked) if kind == "docx" else pdf_text(data, max_pages)
    if len(text) > max_chars:
        fail("too_much_text", "The document has too much text.")
    print(json.dumps({"ok": True, "text": text}))


if __name__ == "__main__":
    main()
