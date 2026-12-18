"""App tokens (P5-3): every way a token can be wrong is refused."""
import time

import jwt
import pytest
from assist_util import bearer, foreign_key, new_env, register, sign

Q = {"question": "hello there"}


@pytest.fixture
def app():
    env = new_env()
    tid, key, _ = register(env)
    return env, tid, key


def post(env, token, **kw):
    return env.client.post("/v1/assist/ask", json=Q, headers=bearer(token), **kw)


def test_good_token_works(app):
    env, tid, key = app
    assert post(env, sign(key, tid)).status_code == 200


def test_no_header_and_garbage(app):
    env, *_ = app
    assert env.client.post("/v1/assist/ask", json=Q).status_code == 401
    assert post(env, "not-a-jwt").status_code == 401
    assert post(env, "a" * 5000).status_code == 401


def test_alg_none_is_refused(app):
    env, tid, _ = app
    now = int(time.time())
    tok = jwt.encode({"iss": tid, "aud": "atlas-assist", "sub": "u", "iat": now, "exp": now + 60, "scope": "ask"}, None, algorithm="none")
    assert post(env, tok).status_code == 401


def test_hs256_is_refused(app):
    env, tid, _ = app
    now = int(time.time())
    tok = jwt.encode({"iss": tid, "aud": "atlas-assist", "sub": "u", "iat": now, "exp": now + 60, "scope": "ask"}, "x" * 40, algorithm="HS256")
    assert post(env, tok).status_code == 401


def test_wrong_audience(app):
    env, tid, key = app
    assert post(env, sign(key, tid, aud="authenticated")).status_code == 401


def test_expired(app):
    env, tid, key = app
    assert post(env, sign(key, tid, ttl=-120)).status_code == 401


def test_exp_too_far_ahead(app):
    env, tid, key = app
    assert post(env, sign(key, tid, ttl=3600)).status_code == 401
    assert post(env, sign(key, tid, ttl=600)).status_code == 200      # exactly 10 minutes is fine


def test_exp_and_iat_are_required(app):
    env, tid, key = app
    assert post(env, sign(key, tid, exp=None)).status_code == 401
    assert post(env, sign(key, tid, iat=None)).status_code == 401
    assert post(env, sign(key, tid, sub=None)).status_code == 401


def test_unknown_tenant(app):
    env, tid, key = app
    assert post(env, sign(key, "nobody-here")).status_code == 401
    assert post(env, sign(key, "Not A Slug!")).status_code == 401


def test_signed_by_another_key(app):
    env, tid, _ = app
    assert post(env, sign(foreign_key(), tid)).status_code == 401


def test_key_of_another_tenant_cannot_sign_for_this_one(app):
    env, tid, _ = app
    _, other_key, _ = register(env, name="Second App")
    assert post(env, sign(other_key, tid)).status_code == 401


def test_disabled_tenant(app):
    env, tid, key = app
    assert env.client.patch(f"/v1/admin/apps/{tid}", headers=env.h("u-admin"), json={"enabled": False}).status_code == 200
    r = post(env, sign(key, tid))
    assert r.status_code == 403 and r.json()["error"]["code"] == "app_disabled"
    env.client.patch(f"/v1/admin/apps/{tid}", headers=env.h("u-admin"), json={"enabled": True})
    assert post(env, sign(key, tid)).status_code == 200


def test_disable_takes_effect_after_cache_ttl_through_another_writer(app):
    """The registry is cached for 30 s; a change made behind the cache (another service copy) shows after the TTL."""
    env, tid, key = app
    assert post(env, sign(key, tid)).status_code == 200            # now cached
    env.svc.tenants.inner.update(tid, enabled=False)               # written behind the cache
    assert post(env, sign(key, tid)).status_code == 200            # still the cached row
    now = time.monotonic()
    env.svc.tenants._clock = lambda: now + 31
    assert post(env, sign(key, tid)).status_code == 403


def test_wrong_scope(app):
    env, tid, key = app
    r = env.client.put("/v1/assist/documents/x1", json={"title": "t", "text": "some text here"},
                       headers=bearer(sign(key, tid, scope="ask")))
    assert r.status_code == 403
    assert post(env, sign(key, tid, scope="ingest")).status_code == 403
    assert post(env, sign(key, tid, scope="admin")).status_code == 401
    assert post(env, sign(key, tid, scope=None)).status_code == 401


def test_tampered_payload(app):
    env, tid, key = app
    h, p, s = sign(key, tid, labels=["hr"]).split(".")
    import base64, json
    claims = json.loads(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)))
    claims["labels"] = ["hr", "finance"]
    p2 = base64.urlsafe_b64encode(json.dumps(claims).encode()).rstrip(b"=").decode()
    assert post(env, f"{h}.{p2}.{s}").status_code == 401


@pytest.mark.parametrize("labels", ["hr", {"a": 1}, 5, ["HR"], ["has space"], [""], ["x" * 41], [1], ["a;b"], [["hr"]]])
def test_bad_labels(app, labels):
    env, tid, key = app
    assert post(env, sign(key, tid, labels=labels)).status_code == 401


def test_more_than_50_labels(app):
    env, tid, key = app
    assert post(env, sign(key, tid, labels=[f"l{i}" for i in range(51)])).status_code == 401
    assert post(env, sign(key, tid, labels=[f"l{i}" for i in range(50)])).status_code == 200


@pytest.mark.parametrize("sub", ["", "a" * 65, "has space", "x/y", 5])
def test_bad_sub(app, sub):
    env, tid, key = app
    assert post(env, sign(key, tid, sub=sub)).status_code == 401


def test_a_supabase_token_is_not_an_app_token(app):
    env, *_ = app
    assert post(env, env.token("u-admin")).status_code == 401


def test_repeated_bad_tokens_are_rate_limited(app):
    env, tid, key = app
    codes = {post(env, "bad.token.value").status_code for _ in range(40)}
    assert 429 in codes
