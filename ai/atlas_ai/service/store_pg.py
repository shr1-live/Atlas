"""Postgres + pgvector knowledge store (B-142). Chosen with ATLAS_STORE=pg and ATLAS_DB_URL.

Same interface as InMemoryStore (KnowledgeStore). What is different:
- The access rule (same organisation, ready, and org-wide or in one of the caller's departments) is part
  of the SQL WHERE clause of BOTH the vector query and the keyword query. Nothing is filtered afterwards.
  The access fields live on ai.documents and are joined, so flag, unflag and delete are seen by
  the next query (no copied metadata that can go stale).
- Hybrid search: vector (cosine, hnsw) and keyword (tsvector) lists fused with reciprocal rank
  fusion (k=60), the same fusion as ai/vector_lab/app/engine.py. Hit.score is the cosine
  similarity of the chunk (0..1), not the RRF value, because the evidence gate (D-053) is a
  similarity threshold. Order is the RRF order. A chunk is identified by (document_id, part).
- Filtered hnsw search: the index is searched first and the access filter is applied to what it
  returns, so a strict filter (a small department) can leave too few rows. pgvector 0.8+ has
  iterative scans (`hnsw.iterative_scan = relaxed_order`), which keep scanning until enough rows
  pass the filter. The store switches it on inside the search transaction when the installed
  pgvector supports it and logs the active mode once (`scan_mode`). On older pgvector (strict mode) it logs a warning and
  repeats a short vector query as an exact scan, so a small department is not missed.
- Every chunk row stores `embed_model`; a search only compares rows of the query's model. When the
  table has chunks but none of the active model (the embedding model was changed and nothing was
  re-embedded) the store logs a warning once: such a search finds nothing until documents are re-added.
- Delete removes the document and (cascade) its chunks. Re-adding a document id replaces its chunks.
- No DDL at run time: the schema is created once by the database owner (ai/README.md, "Database
  set-up"). The service connects as a limited role. `ATLAS_APPLY_SCHEMA=1` runs the schema file at
  start (local scratch databases only; it needs the owner role).
The answer-time re-check in AskPipeline stays on top of this.
"""
from __future__ import annotations

import logging
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

from .errors import ApiError
from .store import DEFAULT_ORG_ID, AccessScope, DocRecord, Hit
from .store_embed import BgeEmbedder, Embedder

log = logging.getLogger("atlas.store")

SQL_FILE = Path(__file__).with_name("sql") / "001_ai_schema.sql"
ROLE_SQL_FILE = Path(__file__).with_name("sql") / "002_ai_service_role.sql"
LATER_SQL_FILES = tuple(Path(__file__).with_name("sql") / n for n in ("004_tenant_ai_model.sql", "005_knowledge.sql", "006_security.sql", "007_audit.sql", "010_workflow_runs.sql", "011_tasks.sql", "012_team_quality.sql"))
TENANTS_SQL_FILE = Path(__file__).with_name("sql") / "003_assist_tenants.sql"   # P5: app registry + documents.external_id
# Unicode letters and digits (not only a-z): a word like "zuerich" or "cafe" with accents must reach the keyword query.
_WORD = re.compile(r"[^\W_]+(?:,[0-9]{3})*")
_RRF_K = 60
_ITERATIVE_SCAN_MIN = (0, 8)       # pgvector version that has hnsw.iterative_scan

# The access rule, written once and used inside every retrieval query.
_ACCESS = ("d.org_id = %(org)s and d.status = 'ready' "
           "and (d.visibility = 'org' or d.department = any(%(depts)s::text[])) "
           "and (%(doc)s::uuid is null or d.id = %(doc)s::uuid)")   # optional: one document only

KEYWORD_WEIGHT = 0.5  # a word match counts half as much as a meaning match (measured: docs/evidence/search-quality.md)
RERANK_POOL = 12      # candidates the optional reranker reads
VECTOR_SQL = f"""select c.document_id, d.title, c.content, 1 - (c.embedding <=> %(qv)s) as sim, c.part, c.page
                from ai.chunks c join ai.documents d on d.id = c.document_id
                where {_ACCESS} and c.embed_model = %(model)s
                order by c.embedding <=> %(qv)s limit %(n)s"""

KEYWORD_SQL = f"""select c.document_id, d.title, c.content, 1 - (c.embedding <=> %(qv)s) as sim, c.part, c.page
                from ai.chunks c join ai.documents d on d.id = c.document_id,
                     websearch_to_tsquery('english', %(q)s) query
                where {_ACCESS} and c.embed_model = %(model)s and c.tsv @@ query
                order by ts_rank_cd(c.tsv, query) desc, c.document_id, c.part limit %(n)s"""


def apply_schema(url: str) -> None:
    """Run the idempotent schema file. Needs the database OWNER role. Not called at start unless ATLAS_APPLY_SCHEMA=1."""
    import psycopg
    with psycopg.connect(url, autocommit=True) as c:
        c.execute("create extension if not exists vector")  # the type must exist before register_vector
        c.execute(SQL_FILE.read_text(encoding="utf-8"))
        c.execute(TENANTS_SQL_FILE.read_text(encoding="utf-8"))
        for f in LATER_SQL_FILES:
            c.execute(f.read_text(encoding="utf-8"))


def schema_ready(url: str) -> bool:
    import psycopg
    with psycopg.connect(url, autocommit=True) as c:
        row = c.execute("select to_regclass('ai.documents') is not null and to_regclass('ai.chunks') is not null "
                        "and to_regclass('ai.daily_counters') is not null "
                        "and to_regclass('ai.request_log') is not null "
                        "and exists (select 1 from information_schema.columns "
                        "where table_schema = 'ai' and table_name = 'chunks' and column_name = 'page')").fetchone()
        return bool(row and row[0])


def make_pool(url: str, apply: bool | None = None):
    """The connection pool. `apply` (default: env ATLAS_APPLY_SCHEMA == "1") runs the schema file first; otherwise
    the schema must already exist, or this raises with the one-time owner step."""
    from pgvector.psycopg import register_vector
    from psycopg_pool import ConnectionPool
    if apply is None:
        apply = os.environ.get("ATLAS_APPLY_SCHEMA") == "1"
    if apply:
        apply_schema(url)
    elif not schema_ready(url):
        raise RuntimeError("The ai schema is missing. The database owner must run ai/atlas_ai/service/sql/001_ai_schema.sql and 002_ai_service_role.sql once "
                           "(ai/README.md, Database set-up), or set ATLAS_APPLY_SCHEMA=1 on a local scratch database.")
    # check: a connection that the pooler or the server closed is replaced before it is handed out.
    # prepare_threshold=None: no server-side prepared statements (Supabase's transaction pooler does not support them).
    return ConnectionPool(url, min_size=1, max_size=4, configure=register_vector, check=ConnectionPool.check_connection,
                          kwargs={"autocommit": True, "prepare_threshold": None}, open=True)


def _version_tuple(v: str) -> tuple[int, int]:
    m = re.match(r"(\d+)\.(\d+)", v or "")
    return (int(m.group(1)), int(m.group(2))) if m else (0, 0)


class PgStore:
    def __init__(self, url: str, embedder: Embedder | None = None, ef_search: int = 100, batch_size: int = 32, reranker=None):
        self.batch_size = batch_size
        self.emb = embedder or BgeEmbedder()
        self.reranker = reranker
        if int(self.emb.dimensions) != 384:
            raise ValueError("ai.chunks.embedding is vector(384); another size needs its own column.")
        self.model = self.emb.model_name
        self._ef = int(ef_search)
        self.pool = make_pool(url)
        self._warned_model = False
        self.has_external = self._column_exists("external_id")   # 003 not run yet: uploads keep working, apps do not
        self.has_review = self._column_exists("verified_at")     # 005 not run yet: no owner and no review date
        self.pgvector_version, self.scan_mode = self._detect_scan_mode()

    def _column_exists(self, column: str) -> bool:
        with self.pool.connection() as c:
            return c.execute("select exists (select 1 from information_schema.columns where table_schema = 'ai' "
                             "and table_name = 'documents' and column_name = %s)", (column,)).fetchone()[0]

    def _detect_scan_mode(self) -> tuple[str, str]:
        with self.pool.connection() as c:
            row = c.execute("select extversion from pg_extension where extname = 'vector'").fetchone()
        version = row[0] if row else ""
        if _version_tuple(version) >= _ITERATIVE_SCAN_MIN:
            log.info("pgvector %s: hnsw.iterative_scan = relaxed_order (filtered searches keep scanning until enough rows pass)", version)
            return version, "relaxed_order"
        log.warning("pgvector %s has no iterative scan: a filter that matches few rows (a small department) can return too few "
                    "vector hits. Upgrade to 0.8 or newer.", version or "unknown")
        return version, "strict"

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
        created = datetime.fromisoformat(doc.created_at) if doc.created_at else datetime.now(timezone.utc)
        batch = max(1, int(self.batch_size))
        # Embed in batches OUTSIDE the transaction (the model's working memory stays at one batch; the finished
        # vectors are small: 384 floats each), then insert in batches inside one transaction.
        rows = []
        for lo in range(0, len(doc.passages), batch):
            texts = doc.passages[lo:lo + batch]
            for j, (t, v) in enumerate(zip(texts, self.emb.embed_documents(texts)), start=lo):
                rows.append((doc.id, j + 1, t, self.model, np.array(v, dtype=np.float32), doc.page_of(j)))
        if doc.external_id is not None and not self.has_external:
            raise RuntimeError("ai.documents.external_id is missing: run sql/003_assist_tenants.sql.")
        with self.pool.connection() as c, c.transaction():
            if self.has_external:
                c.execute(
                    """insert into ai.documents (id, org_id, title, department, visibility, status, flag_reasons,
                           sha256, filename, mime, uploaded_by, created_at, external_id)
                       values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       on conflict (id) do update set org_id = excluded.org_id, title = excluded.title,
                           department = excluded.department,
                           visibility = excluded.visibility, status = excluded.status,
                           flag_reasons = excluded.flag_reasons, sha256 = excluded.sha256,
                           filename = excluded.filename, mime = excluded.mime, external_id = excluded.external_id""",
                    (doc.id, doc.org_id, doc.title, doc.department, doc.visibility, doc.status, list(doc.flag_reasons),
                     doc.sha256, doc.filename, doc.mime, doc.uploaded_by, created, doc.external_id))
            else:
                c.execute(
                    """insert into ai.documents (id, org_id, title, department, visibility, status, flag_reasons,
                           sha256, filename, mime, uploaded_by, created_at)
                       values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                       on conflict (id) do update set org_id = excluded.org_id, title = excluded.title,
                           department = excluded.department,
                           visibility = excluded.visibility, status = excluded.status,
                           flag_reasons = excluded.flag_reasons, sha256 = excluded.sha256,
                           filename = excluded.filename, mime = excluded.mime""",
                    (doc.id, doc.org_id, doc.title, doc.department, doc.visibility, doc.status, list(doc.flag_reasons),
                     doc.sha256, doc.filename, doc.mime, doc.uploaded_by, created))
            c.execute("delete from ai.chunks where document_id = %s", (doc.id,))   # re-add replaces
            for lo in range(0, len(rows), batch):
                with c.cursor() as cur:
                    cur.executemany("insert into ai.chunks (document_id, part, content, embed_model, embedding, page) "
                                    "values (%s,%s,%s,%s,%s,%s)", rows[lo:lo + batch])

    def delete(self, doc_id: str) -> bool:
        with self.pool.connection() as c:
            return c.execute("delete from ai.documents where id = %s", (doc_id,)).rowcount > 0

    def set_status(self, doc_id: str, status: str, reasons: list[str]) -> None:
        with self.pool.connection() as c:
            n = c.execute("update ai.documents set status = %s, flag_reasons = %s where id = %s",
                          (status, list(reasons), doc_id)).rowcount
        if n == 0:
            raise KeyError(doc_id)   # same as InMemoryStore

    def set_review(self, doc_id: str, owner: str | None, review_by: str | None, verified_at: str | None) -> None:
        if not self.has_review:      # asked again: the owner may have run 005 since the start
            self.has_review = self._column_exists("verified_at")
        if not self.has_review:
            raise ApiError(503, "review_not_ready", "Document reviews are not set up yet. The database owner must run sql/005_knowledge.sql.")
        with self.pool.connection() as c:
            n = c.execute("update ai.documents set owner = %s, review_by = %s, verified_at = %s where id = %s",
                          (owner, review_by, verified_at, doc_id)).rowcount
        if n == 0:
            raise KeyError(doc_id)

    # ---- reads ----
    @property
    def _COLS(self) -> str:
        return ("id, title, department, visibility, status, flag_reasons, sha256, filename, mime, "
                "uploaded_by, created_at, org_id" + (", external_id" if self.has_external else ", null")
                + (", owner, review_by, verified_at" if self.has_review else ", null, null, null"))

    def _records(self, c, where: str, params: tuple) -> list[DocRecord]:
        rows = c.execute(f"select {self._COLS} from ai.documents where {where} order by created_at, title",
                         params).fetchall()
        out = []
        for r in rows:
            parts = c.execute("select content, page from ai.chunks where document_id = %s order by part",
                              (r[0],)).fetchall()
            out.append(DocRecord(str(r[0]), r[1], r[2], r[3], r[4], list(r[5]), r[6], r[7], r[8], r[9],
                                 [p[0] for p in parts], r[10].isoformat(), r[11], [p[1] for p in parts], r[12], r[13],
                                 r[14].isoformat() if r[14] else None, r[15].isoformat() if r[15] else None))
        return out

    def get(self, doc_id: str) -> DocRecord | None:
        with self.pool.connection() as c:
            recs = self._records(c, "id = %s", (doc_id,))
        return recs[0] if recs else None

    def count_docs(self, org_id: str | None = None) -> tuple[int, int]:
        with self.pool.connection() as c:
            row = c.execute("select count(*), count(*) filter (where status = 'flagged') from ai.documents "
                            "where (%s::text is null or org_id = %s)", (org_id, org_id)).fetchone()
        return int(row[0]), int(row[1])

    def list_all(self, org_id: str | None = None) -> list[DocRecord]:
        with self.pool.connection() as c:
            return self._records(c, "(%s::text is null or org_id = %s)", (org_id, org_id))

    def find_sha(self, sha256: str, org_id: str | None = None) -> DocRecord | None:
        with self.pool.connection() as c:
            recs = self._records(c, "sha256 = %s and (%s::text is null or org_id = %s)", (sha256, org_id, org_id))
        return recs[0] if recs else None

    def find_external(self, org_id: str, external_id: str) -> DocRecord | None:
        if not self.has_external:
            return None
        with self.pool.connection() as c:
            recs = self._records(c, "org_id = %s and external_id = %s", (org_id, external_id))
        return recs[0] if recs else None

    def org_counts(self) -> dict[str, int]:
        with self.pool.connection() as c:
            return {r[0]: int(r[1]) for r in c.execute("select org_id, count(*) from ai.documents group by org_id").fetchall()}

    def delete_org(self, org_id: str) -> int:
        with self.pool.connection() as c:
            return c.execute("delete from ai.documents where org_id = %s", (org_id,)).rowcount

    def readable_titles(self, scope: AccessScope) -> list[tuple[str, str]]:
        """(id, title) the scope may read: the access rule in the WHERE clause, no chunks loaded."""
        with self.pool.connection() as c:
            rows = c.execute(f"select d.id, d.title from ai.documents d where {_ACCESS} order by d.created_at, d.title",
                             {"org": scope.org_id, "depts": list(scope.departments), "doc": None}).fetchall()
        return [(str(r[0]), r[1]) for r in rows]

    # ---- search ----
    def _vector(self, c, qv, depts: list[str], n: int, org: str = DEFAULT_ORG_ID,
                doc: str | None = None) -> list[tuple]:
        """Must run inside a transaction: the settings are `set local`."""
        c.execute(f"set local hnsw.ef_search = {self._ef}")
        params = {"qv": qv, "depts": depts, "org": org, "model": self.model, "n": n, "doc": doc}
        if self.scan_mode == "relaxed_order":
            c.execute("set local hnsw.iterative_scan = relaxed_order")
            return c.execute(VECTOR_SQL, params).fetchall()
        rows = c.execute(VECTOR_SQL, params).fetchall()
        if len(rows) < n:
            # Strict mode (pgvector < 0.8): the index returned at most ef_search rows BEFORE the access filter, so a small
            # department can come back short. Repeat as an exact scan (no index): slower, but nothing the caller may see is missed.
            c.execute("set local enable_seqscan = on")
            c.execute("set local enable_indexscan = off")
            c.execute("set local enable_bitmapscan = off")
            rows = c.execute(VECTOR_SQL, params).fetchall()
            c.execute("set local enable_indexscan = on")
            c.execute("set local enable_bitmapscan = on")
        return rows

    def _keyword(self, c, qv, words: list[str], depts: list[str], n: int, org: str = DEFAULT_ORG_ID,
                 doc: str | None = None) -> list[tuple]:
        return c.execute(KEYWORD_SQL, {"qv": qv, "q": " or ".join(words), "depts": depts, "org": org,
                                       "model": self.model, "n": n, "doc": doc}).fetchall()

    def _warn_if_model_has_no_rows(self, c) -> None:
        if self._warned_model:
            return
        has_any = c.execute("select exists (select 1 from ai.chunks)").fetchone()[0]
        has_model = c.execute("select exists (select 1 from ai.chunks where embed_model = %s)", (self.model,)).fetchone()[0]
        if has_any and not has_model:
            self._warned_model = True
            log.warning("ai.chunks has rows but none with embed_model %r: the embedding model changed and the documents were "
                        "not re-embedded, so every search finds nothing. Re-add the documents.", self.model)

    def search(self, question: str, k: int, scope: AccessScope, document_id: str | None = None) -> list[Hit]:
        import numpy as np
        words = [w for w in _WORD.findall(question.lower()) if w != "or"]
        if not words:
            return []
        k = max(1, min(k, 10))
        deep = max(k * 4, 20)
        depts = list(scope.departments)
        qv = np.array(self.emb.embed_query(question), dtype=np.float32)
        with self.pool.connection() as c, c.transaction():
            sem = self._vector(c, qv, depts, deep, scope.org_id, document_id)
            kw = self._keyword(c, qv, words, depts, deep, scope.org_id, document_id)
            if not sem and not kw:
                self._warn_if_model_has_no_rows(c)
        fused: dict[tuple, float] = {}
        row_of: dict[tuple, tuple] = {}
        for weight, lst in ((1.0, sem), (KEYWORD_WEIGHT, kw)):
            for rank, r in enumerate(lst, start=1):
                key = (r[0], r[4])                     # (document_id, part): two chunks with equal text stay two chunks
                fused[key] = fused.get(key, 0.0) + weight / (_RRF_K + rank)
                row_of.setdefault(key, r)
        order = sorted(fused, key=lambda x: -fused[x])
        if self.reranker is not None and len(order) > 1:      # read the question and each candidate together, keep the best
            order = order[:RERANK_POOL]
            marks = self.reranker.scores(question, [f"{row_of[x][1]}\n{row_of[x][2]}" for x in order])
            order = [x for _, x in sorted(zip(marks, order), key=lambda p: -p[0])]
        order = order[:k]
        return [Hit(str(row_of[x][0]), row_of[x][1], row_of[x][2],
                    max(0.0, min(1.0, float(row_of[x][3]))), row_of[x][5]) for x in order]


class PgDailyCounter:
    """The DailyCounter in Postgres: one atomic upsert, so two service copies share the budget.

    The day is the UTC date (the budget resets at 00:00 UTC, not at local midnight). Old rows are not removed
    automatically: call prune() from a scheduled job.
    """

    def __init__(self, url: str | None = None, *, pool=None, today=None):
        self._owns_pool = pool is None
        self.pool = pool or make_pool(url)
        self._today = today or (lambda: datetime.now(timezone.utc).date())

    def close(self) -> None:
        """Closes the pool only when this counter created it (a shared pool belongs to its creator)."""
        if self._owns_pool:
            self.pool.close()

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

    def used(self, key: str) -> int:
        with self.pool.connection() as c:
            row = c.execute("select used from ai.daily_counters where day = %s and key = %s",
                            (self._today(), key)).fetchone()
        return int(row[0]) if row else 0

    def prune(self, keep_days: int = 7) -> int:
        """Delete counter rows older than `keep_days` days (UTC). Returns how many rows were removed."""
        with self.pool.connection() as c:
            return c.execute("delete from ai.daily_counters where day < %s",
                             (self._today() - timedelta(days=max(0, keep_days)),)).rowcount
