"""Shared helpers for the AI service tests (A-050). Fakes by default; the store_backend fixture (conftest.py) also runs them on a scratch Postgres (B-142)."""
import hashlib
import io
import os
import time
import zipfile
from dataclasses import dataclass, replace

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from fastapi.testclient import TestClient

from atlas_ai.llm import FakeModel
from atlas_ai.service import Services, create_app
from atlas_ai.service.auth import AccessRecord, Authenticator, FakeUserAccess
from atlas_ai.service.config import Settings
from atlas_ai.service.seed import load_seed
from atlas_ai.service.store import InMemoryStore

ISS = "https://example.supabase.co/auth/v1"
AUD = "authenticated"
ORIGIN = "http://localhost:5173"

USERS = [
    AccessRecord("u-eng", "employee", ("it",)),
    AccessRecord("u-hr", "employee", ("hr",)),
    AccessRecord("u-mgr", "manager", ("it",)),
    AccessRecord("u-admin", "admin", ("hr",)),
    AccessRecord("u-off", "employee", ("it",), active=False),
]

LEAVE_Q = "How many paid annual leave days does each employee get?"


class StaticKeyFetcher:
    def __init__(self, key, fail=False):
        self.key, self.fail = key, fail

    def get_key(self, token):
        if self.fail:
            raise RuntimeError("jwks down")
        return self.key


@dataclass
class Env:
    client: TestClient
    svc: Services
    store: InMemoryStore
    ids: dict
    private_key: object
    access: FakeUserAccess

    def token(self, sub="u-eng", *, key=None, alg="ES256", **over):
        now = int(time.time())
        claims = {"sub": sub, "iss": ISS, "aud": AUD, "iat": now, "exp": now + 3600}
        claims.update(over)
        claims = {k: v for k, v in claims.items() if v is not None}
        return jwt.encode(claims, key or self.private_key, algorithm=alg)

    def h(self, sub="u-eng", **over):
        return {"Authorization": f"Bearer {self.token(sub, **over)}"}

    def ask(self, q=LEAVE_Q, sub="u-eng", **kw):
        return self.client.post("/v1/ask", json={"question": q, **kw}, headers=self.h(sub))

    def upload(self, name, data, sub="u-admin", department="it", visibility="org", **fields):
        return self.client.post(
            "/v1/documents", headers=self.h(sub),
            files={"file": (name, data, "application/octet-stream")},
            data={"department": department, "visibility": visibility, **fields})


def make_env(model=None, settings=None, seed=True, poisoned=False, **svc_kw):
    key = ec.generate_private_key(ec.SECP256R1())
    settings = settings or Settings(jwt_issuer=ISS, jwt_audience=AUD, web_origin=ORIGIN)
    access = FakeUserAccess(list(USERS))
    if os.environ.get("ATLAS_TEST_STORE") == "pg":   # set by the store_backend fixture (conftest.py)
        from conftest import pg_store
        from atlas_ai.service.store_pg import PgDailyCounter
        store = pg_store()
        svc_kw.setdefault("daily", PgDailyCounter(pool=store.pool))
    else:
        store = InMemoryStore()
    ids = load_seed(store, include_poisoned=poisoned) if seed else {}
    auth = Authenticator(StaticKeyFetcher(key.public_key()), access, ISS, AUD)
    svc = Services(settings=settings, auth=auth, store=store, model=model, **svc_kw)
    return Env(TestClient(create_app(svc)), svc, store, ids, key, access)


@pytest.fixture
def env():
    return make_env()


# ---------- file builders ----------
def make_pdf(text: str) -> bytes:
    stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>",
            b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
            b"/Resources << /Font << /F1 5 0 R >> >> >>",
            b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
            b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out = bytearray(b"%PDF-1.4\n")
    offs = []
    for i, o in enumerate(objs, start=1):
        offs.append(len(out))
        out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for o in offs:
        out += b"%010d 00000 n \n" % o
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
    return bytes(out)


def make_docx(paragraphs, extra_entries=0, big_xml_bytes=0) -> bytes:
    body = "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r></w:p>" for p in paragraphs)
    xml = ('<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/'
           f'wordprocessingml/2006/main"><w:body>{body}</w:body></w:document>')
    if big_xml_bytes:
        xml = xml.replace("</w:body>", "<!--" + "A" * big_xml_bytes + "--></w:body>")
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", "<Types/>")
        z.writestr("word/document.xml", xml)
        for i in range(extra_entries):
            z.writestr(f"word/extra{i}.xml", "x")
    return buf.getvalue()


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


__all__ = ["env", "make_env", "make_pdf", "make_docx", "LEAVE_Q", "Env", "replace", "Settings",
           "FakeModel", "ISS", "AUD", "ORIGIN", "sha"]
