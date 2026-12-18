"""P5 on Postgres: ai.tenants, documents.external_id, org isolation inside the SQL. Skipped without the scratch-Postgres packages."""
import pytest
from conftest import pg_available, pg_store

from atlas_ai.service.store import AccessScope, new_record
from atlas_ai.service.tenants import CachedTenants, PgTenantStore, Tenant

pytestmark = [pytest.mark.skipif(not pg_available(), reason="Postgres test dependencies not installed"), pytest.mark.pg]


def doc(org, ext, text, dept="all", vis="org"):
    return new_record("T " + ext, dept, vis, [text], sha256=org + ext, filename=ext + ".txt", mime="text/plain",
                      uploaded_by="x", org_id=org, external_id=ext)


@pytest.fixture
def store():
    return pg_store()


def test_org_filter_is_in_the_sql(store):
    store.add(doc("app-a", "d1", "Parking permits cost forty dollars per month at the campus."))
    store.add(doc("app-b", "d1", "The gym membership costs twelve euros per week at the office."))
    q = "How much do parking permits cost per month?"
    assert [h.title for h in store.search(q, 5, AccessScope((), "app-a"))] == ["T d1"]
    assert all("gym" not in h.text for h in store.search(q, 5, AccessScope((), "app-a")))
    assert all("gym" not in h.text for h in store.search("gym membership cost", 5, AccessScope((), "app-a")))
    assert store.org_counts() == {"app-a": 1, "app-b": 1}


def test_external_id_unique_per_org_and_upsert_replaces_chunks(store):
    a = doc("app-a", "d1", "First text about parking permits.")
    store.add(a)
    assert store.find_external("app-a", "d1").id == a.id and store.find_external("app-b", "d1") is None
    again = doc("app-a", "d1", "Second text about gym rules.")
    again.id = a.id
    store.add(again)
    assert store.get(a.id).passages == ["Second text about gym rules."] and store.org_counts() == {"app-a": 1}
    assert store.delete_org("app-a") == 1 and store.org_counts() == {}


def test_tenant_store_roundtrip_and_cache(store):
    ts = PgTenantStore(store.pool)
    with store.pool.connection() as c:
        c.execute("delete from ai.tenants")
    t = Tenant("app-x", "App X", "PUBLIC", "SHA256:abc", ("https://x.example.com",), 5, 6, 2000, True, "", "u")
    assert ts.create(t) is True and ts.create(t) is False
    got = ts.get("app-x")
    assert got.origins == ("https://x.example.com",) and got.daily_questions == 5 and got.created_at
    assert ts.update("app-x", enabled=False, origins=("https://y.example.com",)).enabled is False
    cache = CachedTenants(ts)
    assert cache.enabled_origins() == frozenset()
    assert ts.delete("app-x") and ts.get("app-x") is None
