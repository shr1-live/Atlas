"""Knowledge store and retrieval adapter.

KnowledgeStore is what the routes need. InMemoryStore is the fake used in tests and local
demos (no Postgres). The access filter is built from the caller's DB-view fields (role,
departments) by the service and applied INSIDE `search`, as the SQL WHERE clause will be.
VectorLabRetriever shows how the same scope maps to the vector_lab filter.
"""
from __future__ import annotations

import math
import re
import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
from typing import Protocol


# The AI service is single-organisation today: Core's GET /me does not return an organisation id, so every caller and every
# document gets this value (env ATLAS_ORG_ID can change it for the whole service). The store still checks the organisation in
# its access clause, so a second organisation only needs the scope to carry its own org_id (review finding 13).
DEFAULT_ORG_ID = "single-org"


@dataclass(frozen=True)
class AccessScope:
    """Built from core.v_user_access, never from the request."""
    departments: tuple[str, ...]
    org_id: str = DEFAULT_ORG_ID


@dataclass
class DocRecord:
    id: str
    title: str
    department: str
    visibility: str            # department | org
    status: str                # ready | flagged
    flag_reasons: list[str]
    sha256: str
    filename: str
    mime: str
    uploaded_by: str
    passages: list[str] = field(default_factory=list)
    created_at: str = ""
    org_id: str = DEFAULT_ORG_ID
    pages: list[int | None] = field(default_factory=list)   # page number per passage (pdf only); empty or None = no page
    external_id: str | None = None   # an app's own id for the document (Atlas serves many apps, P5); unique per org_id
    owner: str | None = None         # who keeps the document right
    review_by: str | None = None     # YYYY-MM-DD: after this day the document counts as out of date
    verified_at: str | None = None   # when an admin last confirmed the content

    def review_state(self, today: "date | None" = None) -> str:
        """none (nobody checks it), overdue (the review day has passed) or verified."""
        if self.review_by and self.review_by < (today or datetime.now(timezone.utc).date()).isoformat():
            return "overdue"
        return "verified" if self.verified_at else "none"

    def page_of(self, i: int) -> int | None:
        return self.pages[i] if 0 <= i < len(self.pages) else None

    @property
    def chunk_count(self) -> int:
        return len(self.passages)


@dataclass(frozen=True)
class Hit:
    document_id: str
    title: str
    text: str
    score: float
    page: int | None = None     # page of the passage in the original pdf; None for other file types
    review: str = "none"        # DocRecord.review_state of its document, filled in by the ask pipeline


def visible_to(doc: DocRecord, scope: AccessScope) -> bool:
    """The access rule: not flagged, and org-wide or in one of the caller's departments."""
    return (doc.org_id == scope.org_id and doc.status == "ready"
            and (doc.visibility == "org" or doc.department in scope.departments))


class KnowledgeStore(Protocol):
    def add(self, doc: DocRecord) -> None: ...
    def get(self, doc_id: str) -> DocRecord | None: ...
    def list_all(self, org_id: str | None = None) -> list[DocRecord]: ...
    def count_docs(self, org_id: str | None = None) -> tuple[int, int]: ...
    def delete(self, doc_id: str) -> bool: ...
    def find_sha(self, sha256: str, org_id: str | None = None) -> DocRecord | None: ...
    def find_external(self, org_id: str, external_id: str) -> DocRecord | None: ...
    def org_counts(self) -> dict[str, int]:
        """Documents per org_id (an app's documents are counted under its tenant id)."""
        ...

    def delete_org(self, org_id: str) -> int:
        """Remove every document (and its chunks) of one org_id. Returns how many."""
        ...
    def set_status(self, doc_id: str, status: str, reasons: list[str]) -> None: ...
    def set_review(self, doc_id: str, owner: str | None, review_by: str | None, verified_at: str | None) -> None: ...
    def readable_titles(self, scope: AccessScope) -> list[tuple[str, str]]:
        """(id, title) of every document the scope may read. Titles only: no passages are loaded."""
        ...

    def search(self, question: str, k: int, scope: AccessScope, document_id: str | None = None) -> list[Hit]:
        """`document_id` limits the search to that one document (the access rule still applies)."""
        ...


_WORD = re.compile(r"[a-z0-9]+")
_STOP = frozenset("""a an the is are was were be do does did i me my we our you your it its of to in on at for
and or but with about what which who how when where why can could should would will may much many get got have has
had if so than that this these those there their them they from as by not no any all some more most""".split())


def _stem(w: str) -> str:
    return w[:-1] if len(w) > 3 and w.endswith("s") else w


def _terms(text: str) -> set[str]:
    return {_stem(w) for w in _WORD.findall(text.lower()) if w not in _STOP}


class InMemoryStore:
    """Fake backend. Score = weighted share (rare terms count more) of question terms found in the passage, 0..1."""

    def __init__(self) -> None:
        self._docs: dict[str, DocRecord] = {}

    def add(self, doc: DocRecord) -> None:
        self._docs[doc.id] = doc

    def get(self, doc_id: str) -> DocRecord | None:
        return self._docs.get(doc_id)

    def count_docs(self, org_id: str | None = None) -> tuple[int, int]:
        """(all documents, flagged documents), of one org_id when given."""
        docs = [d for d in self._docs.values() if org_id is None or d.org_id == org_id]
        return len(docs), sum(1 for d in docs if d.status == "flagged")

    def list_all(self, org_id: str | None = None) -> list[DocRecord]:
        return sorted((d for d in self._docs.values() if org_id is None or d.org_id == org_id),
                      key=lambda d: (d.created_at, d.title))

    def find_external(self, org_id: str, external_id: str) -> DocRecord | None:
        return next((d for d in self._docs.values() if d.org_id == org_id and d.external_id == external_id), None)

    def org_counts(self) -> dict[str, int]:
        out: dict[str, int] = {}
        for d in self._docs.values():
            out[d.org_id] = out.get(d.org_id, 0) + 1
        return out

    def delete_org(self, org_id: str) -> int:
        gone = [k for k, d in self._docs.items() if d.org_id == org_id]
        for k in gone:
            del self._docs[k]
        return len(gone)

    def delete(self, doc_id: str) -> bool:
        return self._docs.pop(doc_id, None) is not None

    def find_sha(self, sha256: str, org_id: str | None = None) -> DocRecord | None:
        return next((d for d in self._docs.values()
                     if d.sha256 == sha256 and (org_id is None or d.org_id == org_id)), None)

    def set_status(self, doc_id: str, status: str, reasons: list[str]) -> None:
        d = self._docs[doc_id]
        d.status, d.flag_reasons = status, list(reasons)

    def set_review(self, doc_id: str, owner: str | None, review_by: str | None, verified_at: str | None) -> None:
        d = self._docs[doc_id]
        d.owner, d.review_by, d.verified_at = owner, review_by, verified_at

    def readable_titles(self, scope: AccessScope) -> list[tuple[str, str]]:
        return [(d.id, d.title) for d in self.list_all() if visible_to(d, scope)]

    def search(self, question: str, k: int, scope: AccessScope, document_id: str | None = None) -> list[Hit]:
        q = _terms(question)
        if not q:
            return []
        pool = [(d, p, _terms(p), d.page_of(i)) for d in self._docs.values()
                if visible_to(d, scope) and (document_id is None or d.id == document_id)
                for i, p in enumerate(d.passages)]            # access filter inside the query
        n = max(1, len(pool))
        df = {t: sum(1 for _, _, pt, _ in pool if t in pt) for t in q}
        w = {t: math.log(1 + n / (1 + df[t])) for t in q}   # rare terms count more
        total = sum(w.values())
        hits = [Hit(d.id, d.title, p, sum(w[t] for t in q & pt) / total, pg) for d, p, pt, pg in pool]
        hits.sort(key=lambda h: -h.score)
        return hits[:max(1, min(k, 10))]


def new_record(title: str, department: str, visibility: str, passages: list[str], *,
               sha256: str, filename: str, mime: str, uploaded_by: str,
               status: str = "ready", reasons: list[str] | None = None,
               org_id: str = DEFAULT_ORG_ID, pages: list[int | None] | None = None,
               external_id: str | None = None) -> DocRecord:
    return DocRecord(str(uuid.uuid4()), title, department, visibility, status, list(reasons or []),
                     sha256, filename, mime, uploaded_by, passages,
                     datetime.now(timezone.utc).isoformat(), org_id, list(pages or []), external_id)


def vector_lab_filter(scope: AccessScope) -> dict:
    """Same rule as visible_to, as a vector_lab filter. Access fields are fixed by the service."""
    return {"$and": [
        {"flagged": {"$ne": True}},
        {"$or": [{"visibility": "org"}, {"department": {"$in": list(scope.departments)}}]},
    ]}


class VectorLabRetriever:
    """Adapter over ai/vector_lab VectorLab (real pgvector). Retrieval only.

    `lab` is any object with .search(question, mode, k, flt) -> (hits, timing) where hits have
    .doc_id, .title, .text, .score (a VectorLab does). Not run against a real database yet.

    Metadata sync: the vector_lab metadata (department, visibility, flagged) is written when a
    document is indexed. It can go stale after set_status or a visibility change. This adapter
    does NOT re-sync it; the guard is the answer-time check in AskPipeline (store.get for every
    hit, drop hits that are gone, flagged or not visible to the caller). Re-index on change when
    the real `ai` schema replaces the metadata filter with SQL columns.
    """

    def __init__(self, lab, mode: str = "semantic"):
        self._lab, self._mode = lab, mode

    def search(self, question: str, k: int, scope: AccessScope, document_id: str | None = None) -> list[Hit]:
        # The lab filter has no document field, so one-document search filters the hits afterwards
        # (fewer than k may come back). The access filter itself still runs inside the query.
        hits, _ = self._lab.search(question, mode=self._mode, k=k, flt=vector_lab_filter(scope))
        return [Hit(h.doc_id, h.title, h.text, float(h.score)) for h in hits
                if document_id is None or h.doc_id == document_id]
