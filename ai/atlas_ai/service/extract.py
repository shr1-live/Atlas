"""Turn an uploaded file into clean text (D-030). Raw files are never stored.

txt and md are decoded here. pdf and docx go to a subprocess (python -I) with a timeout, so a
hostile file can hang or crash the worker but not the service.
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

from .config import Settings
from .errors import ApiError

WORKER = str(Path(__file__).with_name("_extract_worker.py"))
ALLOWED = {"txt": "text/plain", "md": "text/markdown", "pdf": "application/pdf",
           "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"}
MAX_CHARS = 200_000
_CTRL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")

_STATUS = {"too_many_entries": (413, "document_too_complex"),
           "too_large_unpacked": (413, "document_too_complex"),
           "too_many_pages": (413, "document_too_complex"),
           "too_much_text": (413, "document_too_complex"),
           "encrypted": (422, "document_encrypted"),
           "macros": (415, "unsupported_type"),
           "unreadable": (422, "document_unreadable")}


def file_kind(filename: str) -> str:
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    if ext not in ALLOWED:
        raise ApiError(415, "unsupported_type", "Only txt, md, pdf and docx files are accepted.")
    return ext


def _check_magic(kind: str, data: bytes) -> None:
    ok = (kind == "pdf" and data[:5] == b"%PDF-") or (kind == "docx" and data[:4] == b"PK\x03\x04") \
        or kind in ("txt", "md")
    if not ok:
        raise ApiError(415, "unsupported_type", "The file content does not match its type.")


def extract_text(filename: str, data: bytes, settings: Settings) -> str:
    kind = file_kind(filename)
    _check_magic(kind, data)
    if kind in ("txt", "md"):
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            raise ApiError(422, "document_unreadable", "The text file must be UTF-8.") from None
        if "\x00" in text:
            raise ApiError(415, "unsupported_type", "The file content does not match its type.")
    else:
        text = _run_worker(kind, data, settings)
    text = _CTRL.sub(" ", text).strip()
    if len(text) > MAX_CHARS:
        raise ApiError(413, "document_too_complex", "The document has too much text.")
    if not text:
        raise ApiError(422, "document_empty",
                       "No text could be read from this file. It may be scanned pages or images "
                       "(for example slides saved as PDF). Upload a version with real text, "
                       "such as Word (.docx), Markdown or a PDF where you can select the text.")
    return text


def _run_worker(kind: str, data: bytes, s: Settings) -> str:
    args = [sys.executable, "-I", WORKER, kind, str(s.max_pdf_pages), str(s.max_docx_entries),
            str(s.max_docx_unpacked), str(MAX_CHARS)]
    # Minimal environment: no service secrets reach the worker, only what Python needs to start.
    env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT") if k in os.environ}
    try:
        proc = subprocess.run(args, input=data, capture_output=True, timeout=s.extract_timeout_s,
                              check=False, env=env)
    except subprocess.TimeoutExpired:
        raise ApiError(422, "extract_timeout", "Reading this file took too long.") from None
    # The worker writes UTF-8 JSON with ensure_ascii=False: at most 4 bytes per character, and a
    # control character or quote can grow to 6 bytes escaped. Anything larger is refused.
    if len(proc.stdout) > MAX_CHARS * 6 + 1000:
        raise ApiError(413, "document_too_complex", "The document has too much text.")
    try:
        out = json.loads(proc.stdout.decode("utf-8"))
    except Exception:
        raise ApiError(422, "document_unreadable", "This file could not be read.") from None
    if not isinstance(out, dict):  # valid JSON that is not an object (a crashed or odd worker)
        raise ApiError(422, "document_unreadable", "This file could not be read.")
    if out.get("ok"):
        return str(out.get("text", ""))
    status, code = _STATUS.get(out.get("code"), (422, "document_unreadable"))
    raise ApiError(status, code, str(out.get("message", "This file could not be read.")))
