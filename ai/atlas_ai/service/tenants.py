"""Tenant registry for "Atlas serves many apps" (P5). One row per app that uses Atlas as its assistant.

A tenant is identified by its slug id, which is also the `org_id` of every document it owns, so the
existing access clause (org_id + visibility + label) isolates tenants without a second mechanism.
The registry stores ONLY the PUBLIC key of the app (and its fingerprint). The private key is shown once
to the admin who registers the app and is never stored, logged or audited.

InMemoryTenantStore is the fake (tests, dev). PgTenantStore uses ai.tenants (sql/003_assist_tenants.sql).
CachedTenants keeps tenants in memory for 30 s, so a disable or a key rotation takes effect quickly.
"""
from __future__ import annotations

import threading
import time
from dataclasses import dataclass, replace
from datetime import datetime, timezone
from typing import Callable, Protocol

from .errors import ApiError

CACHE_TTL_S = 30.0


@dataclass(frozen=True)
class Tenant:
    id: str
    name: str
    public_key_pem: str
    key_fingerprint: str
    origins: tuple[str, ...] = ()
    daily_questions: int = 200
    max_documents: int = 500
    max_bytes: int = 200_000          # largest text of ONE document
    enabled: bool = True
    created_at: str = ""
    created_by: str = ""
    ai_model: bool = False            # may this app's passages go to the answer model? Off: quoted answers only


_EDITABLE = frozenset({"name", "origins", "daily_questions", "max_documents", "max_bytes", "enabled",
                       "ai_model", "public_key_pem", "key_fingerprint"})


class TenantStore(Protocol):
    def list(self) -> list[Tenant]: ...
    def get(self, tenant_id: str) -> Tenant | None: ...
    def create(self, tenant: Tenant) -> bool:
        """False when the id is taken."""
        ...

    def update(self, tenant_id: str, **fields) -> Tenant | None: ...
    def delete(self, tenant_id: str) -> bool: ...


class InMemoryTenantStore:
    def __init__(self) -> None:
        self._rows: dict[str, Tenant] = {}
        self._lock = threading.Lock()

    def list(self) -> list[Tenant]:
        with self._lock:
            return sorted(self._rows.values(), key=lambda t: (t.created_at, t.id))

    def get(self, tenant_id: str) -> Tenant | None:
        with self._lock:
            return self._rows.get(tenant_id)

    def create(self, tenant: Tenant) -> bool:
        with self._lock:
            if tenant.id in self._rows:
                return False
            self._rows[tenant.id] = replace(tenant, created_at=tenant.created_at or _now())
            return True

    def update(self, tenant_id: str, **fields) -> Tenant | None:
        bad = set(fields) - _EDITABLE
        if bad:
            raise ValueError("not editable")
        with self._lock:
            cur = self._rows.get(tenant_id)
            if cur is None:
                return None
            self._rows[tenant_id] = new = replace(cur, **fields)
            return new

    def delete(self, tenant_id: str) -> bool:
        with self._lock:
            return self._rows.pop(tenant_id, None) is not None


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _needs_004() -> ApiError:
    return ApiError(503, "assist_not_ready", "The AI switch is not set up yet. The database owner must run "
                    "sql/004_tenant_ai_model.sql.")


class PgTenantStore:
    """ai.tenants in Postgres. When the table is missing (the owner has not run 003 yet) every call is a clear 503,
    and the rest of the service keeps working."""

    _COLS = ("id, name, public_key_pem, key_fingerprint, origins, daily_questions, max_documents, max_bytes, "
             "enabled, created_at, created_by")

    def __init__(self, pool) -> None:
        self.pool = pool
        self._has_ai_model = False      # becomes True once sql/004 has run; asked again until then

    def _ai_model(self, c) -> bool:
        """Is ai.tenants.ai_model there? Without it (004 not run yet) every app counts as off and keeps working."""
        if not self._has_ai_model:
            self._has_ai_model = c.execute(
                "select exists (select 1 from information_schema.columns where table_schema = 'ai' "
                "and table_name = 'tenants' and column_name = 'ai_model')").fetchone()[0]
        return self._has_ai_model

    def _cols(self, c) -> str:
        return f"{self._COLS}, {'ai_model' if self._ai_model(c) else 'false'}"

    @staticmethod
    def _row(r) -> Tenant:
        return Tenant(r[0], r[1], r[2], r[3], tuple(r[4] or ()), r[5], r[6], r[7], bool(r[8]),
                      r[9].isoformat() if r[9] else "", r[10] or "", bool(r[11]))

    def _run(self, fn):
        try:
            return fn()
        except ApiError:
            raise
        except Exception as exc:  # noqa: BLE001  UndefinedTable is the expected one
            if type(exc).__name__ == "UndefinedTable":
                raise ApiError(503, "assist_not_ready",
                               "The app registry is not set up yet. The database owner must run sql/003_assist_tenants.sql.") from None
            raise

    def list(self) -> list[Tenant]:
        def go():
            with self.pool.connection() as c:
                return [self._row(r) for r in c.execute(
                    f"select {self._cols(c)} from ai.tenants order by created_at, id").fetchall()]
        return self._run(go)

    def get(self, tenant_id: str) -> Tenant | None:
        def go():
            with self.pool.connection() as c:
                r = c.execute(f"select {self._cols(c)} from ai.tenants where id = %s", (tenant_id,)).fetchone()
            return self._row(r) if r else None
        return self._run(go)

    def create(self, t: Tenant) -> bool:
        def go():
            with self.pool.connection() as c:
                on = self._ai_model(c)
                if t.ai_model and not on:
                    raise _needs_004()
                return c.execute(
                    f"""insert into ai.tenants (id, name, public_key_pem, key_fingerprint, origins, daily_questions,
                           max_documents, max_bytes, enabled, created_by{", ai_model" if on else ""})
                       values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s{",%s" if on else ""}) on conflict (id) do nothing""",
                    (t.id, t.name, t.public_key_pem, t.key_fingerprint, list(t.origins), t.daily_questions,
                     t.max_documents, t.max_bytes, t.enabled, t.created_by, *([t.ai_model] if on else []))).rowcount == 1
        return self._run(go)

    def update(self, tenant_id: str, **fields) -> Tenant | None:
        if set(fields) - _EDITABLE:
            raise ValueError("not editable")
        if not fields:
            return self.get(tenant_id)
        cols = list(fields)          # names come from the fixed allow-list above, never from a request
        vals = [list(fields[k]) if k == "origins" else fields[k] for k in cols]

        def go():
            with self.pool.connection() as c:
                if "ai_model" in fields and not self._ai_model(c):
                    raise _needs_004()
                r = c.execute(f"update ai.tenants set {', '.join(f'{k} = %s' for k in cols)} where id = %s "
                              f"returning {self._cols(c)}", (*vals, tenant_id)).fetchone()
            return self._row(r) if r else None
        return self._run(go)

    def delete(self, tenant_id: str) -> bool:
        def go():
            with self.pool.connection() as c:
                return c.execute("delete from ai.tenants where id = %s", (tenant_id,)).rowcount > 0
        return self._run(go)


class CachedTenants:
    """The registry the service uses. Reads of one tenant and the origin list come from memory for `ttl` seconds;
    this instance's own writes drop the cache at once. A disable done through another copy of the service is
    seen within `ttl` seconds."""

    def __init__(self, inner: TenantStore, ttl: float = CACHE_TTL_S, clock: Callable[[], float] = time.monotonic):
        self.inner, self._ttl, self._clock = inner, ttl, clock
        self._one: dict[str, tuple[float, Tenant | None]] = {}
        self._origins: tuple[float, frozenset[str]] | None = None
        self._lock = threading.Lock()
        self._gen = 0      # bumped by every invalidate: a read that started before it must not fill the cache

    def invalidate(self) -> None:
        with self._lock:
            self._gen += 1
            self._one.clear()
            self._origins = None

    def get(self, tenant_id: str) -> Tenant | None:
        now = self._clock()
        with self._lock:
            hit = self._one.get(tenant_id)
            if hit and hit[0] > now:
                return hit[1]
            gen = self._gen
        t = self.inner.get(tenant_id)
        with self._lock:
            if gen == self._gen:
                if len(self._one) > 2000:
                    self._one.clear()
                self._one[tenant_id] = (now + self._ttl, t)
        return t

    def enabled_origins(self) -> frozenset[str]:
        """Every origin of every enabled tenant (for the CORS preflight, which carries no token)."""
        now = self._clock()
        with self._lock:
            if self._origins and self._origins[0] > now:
                return self._origins[1]
            gen = self._gen
        found = frozenset(o for t in self.inner.list() if t.enabled for o in t.origins)
        with self._lock:
            if gen == self._gen:
                self._origins = (now + self._ttl, found)
        return found

    def list(self) -> list[Tenant]:
        return self.inner.list()          # the admin list is never served from the cache

    def create(self, t: Tenant) -> bool:
        ok = self.inner.create(t)
        self.invalidate()
        return ok

    def update(self, tenant_id: str, **fields) -> Tenant | None:
        out = self.inner.update(tenant_id, **fields)
        self.invalidate()
        return out

    def delete(self, tenant_id: str) -> bool:
        ok = self.inner.delete(tenant_id)
        self.invalidate()
        return ok
