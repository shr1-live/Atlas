"""Load the synthetic demo corpus (scripts/seed-docs) into a KnowledgeStore.

The same scan and chunking as an upload is used, so poisoned fixtures arrive flagged.
No Postgres is needed (works with the in-memory fake store).
"""
from __future__ import annotations

import hashlib
from pathlib import Path

from .chunking import chunk_text
from .injection import scan
from .store import DEFAULT_ORG_ID, KnowledgeStore, new_record

SEED_DIR = Path(__file__).resolve().parents[3] / "scripts" / "seed-docs"

# file name -> (title, department, visibility). Synthetic data only.
CORPUS: dict[str, tuple[str, str, str]] = {
    # Departments are Core's three (engineering, sales, hr); the old finance and it do not exist there (D-11).
    "expenses.md": ("Expenses policy", "hr", "org"),
    "travel-policy.md": ("Travel policy", "hr", "org"),
    "remote-work.md": ("Remote work policy", "hr", "org"),
    "laptop-policy.md": ("Laptop policy", "engineering", "org"),
    "leave-policy.md": ("Leave policy", "hr", "org"),
    "carry-over.md": ("Leave carry-over", "hr", "org"),
    "code-of-conduct.md": ("Code of conduct", "hr", "org"),
    "salary-bands.md": ("Salary bands", "hr", "department"),
}


def load_seed(store: KnowledgeStore, seed_dir: Path = SEED_DIR, *, include_poisoned: bool = False,
              uploaded_by: str = "seed", org_id: str = DEFAULT_ORG_ID) -> dict[str, str]:
    """Add the corpus. Returns {file name: document id}."""
    ids: dict[str, str] = {}
    items = [(seed_dir / name, meta) for name, meta in CORPUS.items()]
    if include_poisoned:
        for p in sorted((seed_dir / "poisoned").glob("*.md")):
            items.append((p, (p.stem.replace("-", " ").title(), "hr", "org")))
    for path, (title, dept, vis) in items:
        data = path.read_bytes()
        text = data.decode("utf-8")
        reasons = scan(title + "\n" + text)
        rec = new_record(title, dept, vis, chunk_text(text), sha256=hashlib.sha256(data).hexdigest(),
                         filename=path.name, mime="text/markdown", uploaded_by=uploaded_by,
                         status="flagged" if reasons else "ready", reasons=reasons, org_id=org_id)
        store.add(rec)
        ids[path.name] = rec.id
    return ids
