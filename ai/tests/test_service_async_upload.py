"""Background indexing: upload with async=1 returns 202 at once; the caller polls the job."""
import time

from test_service_support import env  # noqa: F401

CAT = b"Staff may keep a cat in the office on Fridays. Cats must be calm."


def _wait(env, job_id, sub="u-admin", seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        r = env.client.get(f"/v1/documents/jobs/{job_id}", headers=env.h(sub))
        assert r.status_code == 200
        if r.json()["status"] != "processing":
            return r.json()
        time.sleep(0.05)
    raise AssertionError("job did not finish")


def test_async_upload_returns_202_then_done_and_is_searchable(env):
    r = env.upload("cat.txt", CAT, **{"async": "1"})
    assert r.status_code == 202 and r.json()["status"] == "processing"
    out = _wait(env, r.json()["job_id"])
    assert out["status"] == "done" and out["result"]["status"] == "ready" and out["result"]["chunks"] >= 1
    assert any(d["id"] == out["result"]["id"] for d in env.client.get("/v1/documents", headers=env.h("u-admin")).json())


def test_sync_upload_is_unchanged(env):
    r = env.upload("cat2.txt", CAT)
    assert r.status_code == 201 and r.json()["chunks"] >= 1


def test_job_is_private_to_its_owner(env):
    job = env.upload("cat3.txt", CAT, sub="u-eng", department="it", visibility="department", **{"async": "1"}).json()["job_id"]
    assert env.client.get(f"/v1/documents/jobs/{job}", headers=env.h("u-hr")).status_code == 404
    assert env.client.get("/v1/documents/jobs/nope", headers=env.h("u-eng")).status_code == 404
    assert env.client.get(f"/v1/documents/jobs/{job}").status_code == 401


def test_async_failure_is_reported_not_lost(env):
    r = env.upload("empty.txt", b"   ", **{"async": "1"})
    if r.status_code == 202:
        out = _wait(env, r.json()["job_id"])
        assert out["status"] in ("failed", "done")
    else:
        assert r.status_code in (413, 415, 422)


def test_async_duplicate_is_409_after_the_first_finishes(env):
    first = env.upload("d1.txt", CAT, **{"async": "1"}).json()["job_id"]
    assert _wait(env, first)["status"] == "done"
    assert env.upload("d2.txt", CAT, **{"async": "1"}).status_code == 409
