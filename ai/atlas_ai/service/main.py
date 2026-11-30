"""Local entry point: uvicorn --factory atlas_ai.service.main:create_app_from_env

Uses the in-memory store seeded with the synthetic corpus and the extractive answer path.
The JWKS comes from SUPABASE_JWKS_URL. The user lookup is a dev stand-in read from the JSON
file named in ATLAS_DEV_USERS (synthetic users only) until core.v_user_access is wired.
"""
from __future__ import annotations

import json
import os

from .app import Services, create_app
from .auth import AccessRecord, Authenticator, FakeUserAccess, JwksKeyFetcher
from .config import Settings
from .seed import load_seed
from .store import InMemoryStore


def create_app_from_env():
    s = Settings.from_env()
    if not s.jwks_url:
        raise RuntimeError("Set SUPABASE_JWKS_URL (public JWKS address).")
    access = FakeUserAccess()
    path = os.environ.get("ATLAS_DEV_USERS")
    if path:
        with open(path, encoding="utf-8") as f:
            for u in json.load(f):
                access.add(AccessRecord(u["user_id"], u["role"], tuple(u["departments"]),
                                        u.get("active", True)))
    store = InMemoryStore()
    load_seed(store)
    svc = Services(settings=s, auth=Authenticator(JwksKeyFetcher(s.jwks_url), access,
                                                  s.jwt_issuer, s.jwt_audience), store=store)
    return create_app(svc)
