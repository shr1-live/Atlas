"""Ingest performance check (W5C-2). SYNTHETIC text only: no real data.

For each size it generates a document, then runs: extract -> injection scan -> chunk -> embed in
batches (-> store, if ATLAS_TEST_DB is set to a scratch Postgres URL with the schema applied).
It prints seconds per step, peak memory of the process, and the chunk count.

  PYTHONNOUSERSITE=1 python scripts/perf_ingest.py                 # 1, 5, 10 MB text and a ~1 MB PDF
  python scripts/perf_ingest.py --sizes 1 --no-pdf --embedder stub # quick run without the model

Each size runs in its own child process, so "peak memory" is that run's own peak and not an earlier run's.
Peak memory is the peak working set (Windows, needs psutil) or ru_maxrss (Linux/macOS); if neither is
available the line says "n/a". The numbers come from THIS machine. They are not Render numbers: Render's
free tier has 512 MB and about 0.1 CPU, so it will be slower. The database URL is read from the
environment only and is never printed.
"""
from __future__ import annotations

import argparse
import dataclasses
import json
import os
import random
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "ai"))

WORDS = ("leave policy travel expense laptop office remote team budget approval manager report quarter "
         "holiday security badge parking kitchen meeting review schedule project vendor invoice training "
         "benefit salary onboarding handbook safety support").split()


def synth_text(mb: float, seed: int = 7) -> str:
    rng = random.Random(seed)
    target, parts, size = int(mb * 1_000_000), [], 0
    while size < target:
        sentence = " ".join(rng.choice(WORDS) for _ in range(rng.randint(8, 22))).capitalize() + "."
        if rng.random() < 0.12:
            sentence += "\n"
        parts.append(sentence)
        size += len(sentence) + 1
    return " ".join(parts)[:target]


def synth_pdf(mb: float, chars_per_page: int = 3000) -> bytes:
    text = synth_text(mb)
    pages = [text[i:i + chars_per_page] for i in range(0, len(text), chars_per_page)]
    n = len(pages)
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>",
            ("<< /Type /Pages /Kids [" + " ".join(f"{3 + 2 * i} 0 R" for i in range(n)) + f"] /Count {n} >>").encode()]
    for i, p in enumerate(pages):
        stream = f"BT /F1 10 Tf 36 750 Td 12 TL ({p}) Tj ET".encode()
        objs.append((f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {4 + 2 * i} 0 R "
                     f"/Resources << /Font << /F1 {3 + 2 * n} 0 R >> >> >>").encode())
        objs.append(b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream")
    objs.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    out, offs = bytearray(b"%PDF-1.4\n"), []
    for i, o in enumerate(objs, start=1):
        offs.append(len(out))
        out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for o in offs:
        out += b"%010d 00000 n \n" % o
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    return bytes(out)


def peak_memory_mb() -> float | None:
    try:
        import psutil
        info = psutil.Process().memory_info()
        peak = getattr(info, "peak_wset", None)          # Windows only
        return round((peak or info.rss) / 1e6, 1)
    except Exception:
        pass
    if sys.platform == "win32":   # peak working set without psutil
        try:
            import ctypes
            from ctypes import wintypes

            class PMC(ctypes.Structure):
                _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
                    (n, ctypes.c_size_t) for n in ("PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage",
                                                   "QuotaPagedPoolUsage", "QuotaPeakNonPagedPoolUsage",
                                                   "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage")]
            pmc = PMC()
            pmc.cb = ctypes.sizeof(PMC)
            k32 = ctypes.WinDLL("kernel32")
            k32.GetCurrentProcess.restype = wintypes.HANDLE
            psapi = ctypes.WinDLL("psapi")
            psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(PMC), wintypes.DWORD]
            if psapi.GetProcessMemoryInfo(k32.GetCurrentProcess(), ctypes.byref(pmc), pmc.cb):
                return round(pmc.PeakWorkingSetSize / 1e6, 1)
        except Exception:
            pass
    try:
        import resource
        kb = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
        return round(kb / (1e6 if sys.platform == "darwin" else 1e3), 1)
    except Exception:
        return None


def run_one(kind: str, mb: float, embedder: str) -> dict:
    from atlas_ai.service.chunking import chunk_pages
    from atlas_ai.service.config import Settings
    from atlas_ai.service.extract import extract_pages, join_pages
    from atlas_ai.service.injection import scan

    s = dataclasses.replace(Settings(), max_chars=30_000_000, max_pdf_pages=5000, extract_timeout_s=600.0)
    data = synth_pdf(mb) if kind == "pdf" else synth_text(mb).encode()
    name = "perf." + ("pdf" if kind == "pdf" else "txt")
    res: dict = {"kind": kind, "input_mb": round(len(data) / 1e6, 2), "embedder": embedder}
    t = time.perf_counter()
    pages = extract_pages(name, data, s)
    res["extract_s"] = round(time.perf_counter() - t, 2)
    res["pages"] = len(pages) if kind == "pdf" else None
    del data
    t = time.perf_counter()
    reasons = scan(join_pages(pages))
    res["scan_s"], res["flagged"] = round(time.perf_counter() - t, 2), bool(reasons)
    t = time.perf_counter()
    chunks = chunk_pages(pages, s.max_chunk_chars, s.chunk_overlap)
    res["chunk_s"], res["chunks"] = round(time.perf_counter() - t, 2), len(chunks)
    del pages
    if embedder == "none":
        res["embed_s"] = None
    else:
        if embedder == "bge":
            from atlas_ai.service.store_embed import BgeEmbedder
            emb = BgeEmbedder()
        else:
            from atlas_ai.service.store_embed import DIMENSIONS

            class Stub:   # fake vectors: measures the pipeline around the model, not the model
                model_name, dimensions = "stub", DIMENSIONS
                def embed_documents(self, texts): return [[0.1] * DIMENSIONS for _ in texts]
                def embed_query(self, text): return [0.1] * DIMENSIONS
            emb = Stub()
        db = os.environ.get("ATLAS_TEST_DB", "")
        if db:
            from atlas_ai.service.store import new_record
            from atlas_ai.service.store_pg import PgStore
            store = PgStore(db, emb, batch_size=s.embed_batch)
            rec = new_record("perf " + kind, "it", "org", [c for c, _ in chunks], sha256=f"perf-{kind}-{mb}",
                             filename=name, mime="text/plain", uploaded_by="perf", pages=[p for _, p in chunks])
            t = time.perf_counter()
            store.add(rec)                                     # embeds in batches, inserts in batches
            res["embed_and_store_s"] = round(time.perf_counter() - t, 2)
            store.delete(rec.id)
            store.close()
        else:
            t = time.perf_counter()
            n = 0
            for lo in range(0, len(chunks), s.embed_batch):    # one batch at a time: memory stays flat
                n += len(emb.embed_documents([c for c, _ in chunks[lo:lo + s.embed_batch]]))
            res["embed_s"] = round(time.perf_counter() - t, 2)
            res["embedded"] = n
    res["peak_memory_mb"] = peak_memory_mb()
    return res


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--sizes", default="1,5,10", help="text sizes in MB, comma separated")
    ap.add_argument("--pdf-mb", type=float, default=1.0, help="size of the generated PDF in MB (0 = skip)")
    ap.add_argument("--no-pdf", action="store_true")
    ap.add_argument("--embedder", choices=("bge", "stub", "none"), default="bge")
    ap.add_argument("--one", help=argparse.SUPPRESS)           # child mode: kind:mb
    a = ap.parse_args()
    if a.one:
        kind, mb = a.one.split(":")
        print("RESULT " + json.dumps(run_one(kind, float(mb), a.embedder)))
        return
    jobs = [("txt", float(x)) for x in a.sizes.split(",") if x.strip()]
    if not a.no_pdf and a.pdf_mb > 0:
        jobs.append(("pdf", a.pdf_mb))
    print(f"python {sys.version.split()[0]}, embedder={a.embedder}, store={'postgres' if os.environ.get('ATLAS_TEST_DB') else 'none'}")
    for kind, mb in jobs:
        t = time.perf_counter()
        p = subprocess.run([sys.executable, __file__, "--one", f"{kind}:{mb}", "--embedder", a.embedder],
                           capture_output=True, text=True, env=os.environ.copy())
        line = next((x for x in p.stdout.splitlines() if x.startswith("RESULT ")), None)
        if line is None:
            print(f"{kind} {mb} MB: FAILED\n{p.stderr[-800:]}")
            continue
        r = json.loads(line[7:])
        print(f"{kind} {mb} MB -> " + ", ".join(f"{k}={v}" for k, v in r.items()) + f", total_wall_s={time.perf_counter() - t:.1f}")


if __name__ == "__main__":
    main()
