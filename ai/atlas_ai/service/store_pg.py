"""Postgres + pgvector knowledge store (B-142). Chosen with ATLAS_STORE=pg and ATLAS_DB_URL.

Same interface as InMemoryStore (KnowledgeStore). What is different:
- The access rule (ready, and org-wide or in one of the caller's departments) is part of the SQL
  WHERE clause of BOTH the vector query and the keyword query. Nothing is filtered afterwards.
  The access fields live on ai.documents and are joined, so flag, unflag and delete are seen by
  the next query (no copied metadata that can go stale).
- Hybrid search: vector (cosine, hnsw) and keyword (tsvector) lists fused with reciprocal rank
  fusion (k=60), the same fusion as ai/vector_lab/app/engine.py. Hit.score is the cosine
  similarity of the chunk (0..1), not the RRF value, because the evidence gate (D-053) is a
  similarity threshold. Order is the RRF order.
- Every chunk row stores `embed_model`; a search only compares rows of the query's model.
- Delete removes the document and (cascade) its chunks. Re-adding a document id replaces its chunks.
The answer-time re-check in AskPipeline stays on top of this.
"""
from __future__ import annotations

import re
from datetime import datetime, timezone
from pathlib import Path

from .store import AccessScope, DocRecord, Hit
from .store_embed import BgeEmbedder, Embedder

SQL_FILE = Path(__file__).with_name("sql") / "001_ai_schema.sql"
_WORD = re.compile(r"[a-z0-9]+(?:,[0-9]{3})*")
_RRF_K = 60

# The access rule, written once and used inside every retrieval query.
_ACCESS = "d.status = 'ready' and (d.visibility = 'org' or d.department = any(%(depts)s))"


def apply_schema(url: str) -> None:
    """Run the idempotent schema file (safe to call on every start)."""
    import psycopg
    with psycopg.connect(url, autocommit=True) as c:
        c.execute("create extension if not exists vector")  # the type must exist before register_vector
        c.execute(SQL_FILE.read_text(encoding="utf-8"))


def make_pool(url: str):
    from pgvector.psycopg import register_vector
    from psycopg_pool import ConnectionPool
    apply_schema(url)
    return ConnectionPool(url, min_size=1, max_size=4, configure=register_vector,
                          kwargs={"autocommit": True}, open=True)


class PgStore:
    def __init__(self, url: str, embedder: Embedder | None = None, ef_search: int = 100):
        self.emb = embedder or BgeEmbedder()
        if int(self.emb.dimensions) != 384:
            raise ValueError("ai.chunks.embedding is vector(384); another size needs its own column.")
        self.model = self.emb.model_name
        self._ef = int(ef_search)
        self.pool = make_pool(url)

    def close(self) -> None:
        self.pool.close()

    def ping(self) -> bool:
        with self.pool.connection() as c:
            return c.execute("select 1").fetchone() == (1,)

    def clear(self) -> None:
        """Test helper: remove every document, chunk and counter."""
        with self.pool.connection() as c:
            c.execute("truncate ai.chunks, ai.documents, ai.daily_counters")

    # ---- writes ----
    def add(self, doc: DocRecord) -> None:
        import numpy as np
        vecs = self.emb.embed_documents(doc.passages)       # outside the transaction
        created = datetime.fromisoformat(doc.created_at) if doc.created_at else datetime.now(timezone.utc)
        with self.pool.connection() as c, c.transaction():
            c.execute(
                """insert into ai.documents (id, title, department, visibility, status, flag_reasons,
                       sha256, filename, mime, uploaded_by, created_at)
                   values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                   on conflict (id) do update set title = excluded.title, department = excluded.department,
                       visibility = excluded.visibility, status = excluded.status,
                       flag_reasons = excluded.flag_reasons, sha256 = excluded.sha256,
                       filename = excluded.filename, mime = excluded.mime""",
                (doc.id, doc.title, doc.department, doc.visibility, doc.status, list(doc.flag_reasons),
                 doc.sha256, doc.filename, doc.mime, doc.uploaded_by, created))
            c.execute("delete from ai.chunks where document_id = %s", (doc.id,))   # re-add replaces
            for i, (text, v) in enumerate(zip(doc.passages, vecs), start=1):
                c.execute("insert into ai.chunks (document_id, part, content, embed_model, embedding) "
                          "values (%s,%s,%s,%s,%s)",
                          (doc.id, i, text, self.model, np.array(v, dtype=np.float32)))

    def delete(self, doc_id: str) -> bool:
        with self.pool.connection() as c:
            return c.execute("delete from ai.documents where id = %s", (doc_id,)).rowcount > 0

    def set_status(self, doc_id: str, status: str, reasons: list[str]) -> None:
        with self.pool.connection() as c:
            n = c.execute("update ai.documents set status = %s, flag_reasons = %s where id = %s",
                          (status, list(reasons), doc_id)).rowcount
        if n == 0:
            raise KeyError(doc_id)   # same as InMemoryStore

    # ---- reads ----
    _COLS = ("id, title, department, visibility, status, flag_reasons, sha256, filename, mime, "
             "uploaded_by, created_at")

    def _records(self, c, where: str, params: tuple) -> list[DocRecord]:
        rows = c.execute(f"select {self._COLS} from ai.documents where {where} order by created_at, title",
                         params).fetchall()
        out = []
        for r in rows:
            parts = c.execute("select content from ai.chunks where document_id = %s order by part",
                              (r[0],)).fetchall()
            out.append(DocRecord(str(r[0]), r[1], r[2], r[3], r[4], list(r[5]), r[6], r[7], r[8], r[9],
                                 [p[0] for p in parts], r[10].isoformat()))
        return out

    def get(self, doc_id: str) -> DocRecord | None:
        with self.pool.connection() as c:
            recs = self._records(c, "id = %s", (doc_id,))
        return recs[0] if recs else None

    def list_all(self) -> list[DocRecord]:
        with self.pool.connection() as c:
            return self._records(c, "true", ())

    def find_sha(self, sha256: str) -> DocRecord | None:
        with self.pool.connection() as c:
            recs = self._records(c, "sha256 = %s", (sha256,))
        return recs[0] if recs else None

    # ---- search ----
    def _vector(self, c, qv, depts: list[str], n: int) -> list[tuple]:
        c.execute(f"set local hnsw.ef_search = {self._ef}")
        try:
            with c.transaction():  # savepoint: pgvector before 0.8 has no iterative scan
                c.execute("set local hnsw.iterative_scan = relaxed_order")
        except Exception:
            pass
        return c.execute(
            f"""select c.document_id, d.title, c.content, 1 - (c.embedding <=> %(qv)s) as sim
                from ai.chunks c join ai.documents d on d.id = c.document_id
                where {_ACCESS} and c.embed_model = %(model)s
                order by c.embedding <=> %(qv)s limit %(n)s""",
            {"qv": qv, "depts": depts, "model": self.model, "n": n}).fetchall()

    def _keyword(self, c, qv, words: list[str], depts: list[str], n: int) -> list[tuple]:
        return c.execute(
            f"""select c.document_id, d.title, c.content, 1 - (c.embedding <=> %(qv)s) as sim
                from ai.chunks c join ai.documents d on d.id = c.document_id,
                     websearch_to_tsquery('english', %(q)s) query
                where {_ACCESS} and c.embed_model = %(model)s and c.tsv @@ query
                order by ts_rank_cd(c.tsv, query) desc, c.document_id, c.part limit %(n)s""",
            {"qv": qv, "q": " or ".join(words), "depts": depts, "model": self.model, "n": n}).fetchall()

    def search(self, question: str, k: int, scope: AccessScope) -> list[Hit]:
        import numpy as np
        words = [w for w in _WORD.findall(question.lower()) if w != "or"]
        if not words:
            return []
        k = max(1, min(k, 10))
        deep = max(k * 4, 20)
        depts = list(scope.departments)
        qv = np.array(self.emb.embed_query(question), dtype=np.float32)
        with self.pool.connection() as c, c.transaction():
            sem = self._vector(c, qv, depts, deep)
            kw = self._keyword(c, qv, words, depts, deep)
        fused: dict[tuple, float] = {}
        row_of: dict[tuple, tuple] = {}
        for lst in (sem, kw):
            for rank, r in enumerate(lst, start=1):
                key = (r[0], r[2])
                fused[key] = fused.get(key, 0.0) + 1.0 / (_RRF_K + rank)
                row_of.setdefault(key, r)
        order = sorted(fused, key=lambda x: -fused[x])[:k]
        return [Hit(str(row_of[x][0]), row_of[x][1], row_of[x][2],
                    max(0.0, min(1.0, float(row_of[x][3])))) for x in order]


class PgDailyCounter:
    """The DailyCounter in Postgres: one atomic upsert, so two service copies share the budget."""

    def __init__(self, url: str | None = None, *, pool=None, today=None):
        self.pool = pool or make_pool(url)
        self._today = today or (lambda: datetime.now(timezone.utc).date())

    def try_take(self, key: str, cap: int) -> bool:
        if cap <= 0:
            return False
        with self.pool.connection() as c:
            row = c.execute(
                """insert into ai.daily_counters (day, key, used) values (%s, %s, 1)
                   on conflict (day, key) do update set used = ai.daily_counters.used + 1
                   where ai.daily_counters.used < %s
                   returning used""", (self._today(), key, cap)).fetchone()
        return row is not None
