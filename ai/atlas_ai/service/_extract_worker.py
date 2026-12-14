"""Extraction worker. Runs in a separate process (python -I) with a timeout set by the parent.

Reads the file bytes from stdin, writes one JSON line to stdout:
  {"ok": true, "text": "..."} (docx), {"ok": true, "pages": ["page 1 text", ...]} (pdf)  or  {"ok": false, "code": "...", "message": "..."}
Only the standard library and pypdf are used. Untrusted input never reaches the service process.
Usage: _extract_worker.py <pdf|docx> <max_pages> <max_entries> <max_unpacked> <max_chars>
"""
import io
import json
import re
import sys
import zipfile

try:  # defusedxml is pinned in requirements-service.txt; the strict checks below also run without it
    from defusedxml import ElementTree as ET
    DEFUSED = True
except ImportError:  # pragma: no cover
    import xml.etree.ElementTree as ET
    DEFUSED = False

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def emit(obj):
    # ensure_ascii=False keeps Hindi/Chinese text at 3 bytes per character (not 6 escaped);
    # written as UTF-8 bytes so the console code page cannot change it.
    sys.stdout.buffer.write(json.dumps(obj, ensure_ascii=False).encode("utf-8"))
    sys.stdout.buffer.write(b"\n")
    sys.stdout.buffer.flush()


def fail(code, message):
    emit({"ok": False, "code": code, "message": message})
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


_ENC = re.compile(r"""^<\?xml[^>]*\bencoding\s*=\s*["']([^"']+)["']""", re.I)


def check_xml_bytes(xml):
    """Accept only ASCII/UTF-8 XML without any DOCTYPE or ENTITY declaration, anywhere."""
    if xml.startswith((b"\xff\xfe", b"\xfe\xff")):  # UTF-16/UTF-32 byte order mark
        fail("unreadable", "This docx uses an encoding that is not accepted.")
    if xml.startswith(b"\xef\xbb\xbf"):
        xml = xml[3:]
    if b"\x00" in xml:  # UTF-16 or UTF-32 without a BOM
        fail("unreadable", "This docx uses an encoding that is not accepted.")
    try:
        text = xml.decode("utf-8")
    except UnicodeDecodeError:
        fail("unreadable", "This docx uses an encoding that is not accepted.")
    m = _ENC.match(text.lstrip())
    if m and m.group(1).lower().replace("_", "-") not in ("utf-8", "utf8", "us-ascii", "ascii"):
        fail("unreadable", "This docx uses an encoding that is not accepted.")
    low = text.lower()
    if "<!doctype" in low or "<!entity" in low:
        fail("unreadable", "This docx uses features that are not accepted.")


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
    check_xml_bytes(xml)
    try:
        root = ET.fromstring(xml, forbid_dtd=True) if DEFUSED else ET.fromstring(xml)
    except Exception:  # ParseError or a defusedxml refusal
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
        return [(reader.pages[i].extract_text() or "") for i in range(n)]
    except SystemExit:
        raise
    except Exception:
        fail("unreadable", "This PDF could not be read.")


def main():
    kind = sys.argv[1]
    max_pages, max_entries, max_unpacked, max_chars = (int(x) for x in sys.argv[2:6])
    data = sys.stdin.buffer.read()
    if kind == "docx":
        text = docx_text(data, max_entries, max_unpacked)
        if len(text) > max_chars:
            fail("too_much_text", "The document has too much text.")
        emit({"ok": True, "text": text})
        return
    pages = pdf_text(data, max_pages)
    if sum(len(p) for p in pages) + len(pages) > max_chars:
        fail("too_much_text", "The document has too much text.")
    emit({"ok": True, "pages": pages})


if __name__ == "__main__":
    main()
