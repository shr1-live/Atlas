"""Read scanned PDF pages (ATLAS_OCR=1): pdftoppm draws one page as a grey picture, tesseract reads it.

Both are separate programs with a timeout, a memory limit, a minimal environment and their own temporary folder; the file is
never kept. Pages are read one after the other. Measured on a full A4 page: about 26 MB for pdftoppm, 51 MB and 1 second of
CPU for tesseract (docs/evidence/search-quality.md). English only.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

from .errors import ApiError

LONG_SIDE_PX = 2200              # about 190 dots per inch on A4; a page of any size becomes at most this big
MEMORY_LIMIT = 512 * 1024 * 1024
_MAX_PICTURE = 40 * 1024 * 1024


def available() -> bool:
    return bool(shutil.which("pdftoppm") and shutil.which("tesseract"))


def _limits() -> None:  # pragma: no cover  runs in the child process
    import resource
    resource.setrlimit(resource.RLIMIT_AS, (MEMORY_LIMIT, MEMORY_LIMIT))
    resource.setrlimit(resource.RLIMIT_FSIZE, (_MAX_PICTURE, _MAX_PICTURE))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def _run(args: list[str], folder: str, left: float) -> bytes:
    if left <= 0:
        raise subprocess.TimeoutExpired(args, 0)
    env = {k: os.environ[k] for k in ("PATH", "SYSTEMROOT", "TESSDATA_PREFIX") if k in os.environ}
    env["OMP_THREAD_LIMIT"] = "1"
    p = subprocess.run(args, capture_output=True, timeout=left, cwd=folder, env=env, check=False, stdin=subprocess.DEVNULL,
                       **({"preexec_fn": _limits} if os.name == "posix" else {}))
    if p.returncode != 0:
        raise ValueError(f"{args[0]} exit {p.returncode}")     # its own message may hold document text: not repeated
    return p.stdout


def read_pages(data: bytes, pages: list[int], timeout_s: float) -> dict[int, str]:
    """{page number: text} for the given 1-based pages. A page that cannot be read is left out.
    When the time is up the pages read so far are returned; the error comes only when there is none."""
    end = time.monotonic() + timeout_s
    out: dict[int, str] = {}
    with tempfile.TemporaryDirectory(prefix="atlas-ocr-") as folder:
        pdf = Path(folder) / "in.pdf"
        pdf.write_bytes(data)
        for n in pages:
            picture = Path(folder) / "page.pgm"
            try:
                _run(["pdftoppm", "-f", str(n), "-l", str(n), "-singlefile", "-scale-to", str(LONG_SIDE_PX), "-gray",
                      str(pdf), str(picture.with_suffix(""))], folder, end - time.monotonic())
                text = _run(["tesseract", str(picture), "stdout", "-l", "eng", "--dpi", "190"], folder, end - time.monotonic())
            except subprocess.TimeoutExpired:
                if out:
                    return out
                raise ApiError(422, "extract_timeout", "Reading this scan took too long. Upload fewer pages at a time.") from None
            except (OSError, ValueError):
                continue
            finally:
                picture.unlink(missing_ok=True)
            out[n] = text.decode("utf-8", "replace")
    return out
