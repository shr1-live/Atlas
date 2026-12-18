"""Helpers for the app (assist) tests: register an app through the admin API, sign tokens with its private key.
RSA keys are generated in memory for each test; no key file is ever written."""
import time

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from test_service_support import make_env

ORIGIN_A = "https://talent.example.com"
ORIGIN_B = "https://other.example.com"
FACT_A = "Parking permits cost forty dollars per month at the Atlas campus."
Q_A = "How much do parking permits cost per month?"
FACT_B = "The gym membership costs twelve euros per week at the Borealis office."
Q_B = "How much does the gym membership cost per week?"


def new_env(**kw):
    return make_env(seed=False, **kw)


def register(env, name="Talent Pool", origins=(ORIGIN_A,), **body):
    r = env.client.post("/v1/admin/apps", headers=env.h("u-admin"),
                        json={"name": name, "origins": list(origins), **body})
    assert r.status_code == 201, r.text
    j = r.json()
    return j["app"]["id"], j["private_key_pem"], j


def sign(private_pem, tenant, sub="user-1", labels=(), scope="ask", ttl=300, **over):
    now = int(time.time())
    claims = {"iss": tenant, "aud": "atlas-assist", "sub": sub, "iat": now, "exp": now + ttl,
              "labels": list(labels) if isinstance(labels, (list, tuple)) else labels, "scope": scope}
    claims.update(over)
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, private_pem, algorithm="RS256")


def bearer(token, origin=None):
    h = {"Authorization": f"Bearer {token}"}
    if origin:
        h["Origin"] = origin
    return h


def put_doc(env, tenant, key, ext, text, title="Doc", visibility="tenant", label=None, sub="server", **over):
    body = {"title": title, "text": text, "visibility": visibility}
    if label:
        body["label"] = label
    return env.client.put(f"/v1/assist/documents/{ext}", json=body,
                          headers=bearer(sign(key, tenant, sub=sub, scope="ingest", **over)))


def ask(env, tenant, key, question, labels=(), sub="user-1", origin=None, **body):
    return env.client.post("/v1/assist/ask", json={"question": question, **body},
                           headers=bearer(sign(key, tenant, sub=sub, labels=labels), origin))


def foreign_key():
    return rsa.generate_private_key(public_exponent=65537, key_size=2048).private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()).decode()
