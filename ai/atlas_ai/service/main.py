"""Local entry point: uvicorn --factory atlas_ai.service.main:create_app_from_env

Uses the in-memory store seeded with the synthetic corpus and the extractive answer path.
The JWKS comes from SUPABASE_JWKS_URL. Role and departments come from Core (GET /me with the
caller's token) when ATLAS_ACCESS_SOURCE=core, which is the default when ATLAS_CORE_URL is set.
Otherwise (ATLAS_ACCESS_SOURCE=dev) a dev stand-in is read from the JSON file named in
ATLAS_DEV_USERS (synthetic users only).
"""
from __future__ import annotations

import json
import os

from .app import Services, create_app
from .auth import AccessRecord, Authenticator, FakeUserAccess, JwksKeyFetcher, UserAccess
from .config import Settings
from .core_access import CoreUserAccess
from .seed import load_seed
from .store import InMemoryStore


def build_access(s: Settings, dev_users_path: str | None) -> UserAccess:
    """Core (GET /me) or the dev JSON file, chosen by settings. No silent mix of the two."""
    if s.access_source == "core":
        if not s.core_url:
            raise RuntimeError("ATLAS_ACCESS_SOURCE=core needs ATLAS_CORE_URL (Core root with /api/v1).")
        return CoreUserAccess(s.core_url)
    access = FakeUserAccess()
    if dev_users_path:
        with open(dev_users_path, encoding="utf-8") as f:
            for u in json.load(f):
                access.add(AccessRecord(u["user_id"], u["role"], tuple(u["departments"]),
                                        u.get("active", True)))
    return access


def create_app_from_env():
    s = Settings.from_env()
    if not s.jwks_url:
        raise RuntimeError("Set SUPABASE_JWKS_URL (public JWKS address).")
    access = build_access(s, os.environ.get("ATLAS_DEV_USERS"))
    store = InMemoryStore()
    load_seed(store)
    svc = Services(settings=s, auth=Authenticator(JwksKeyFetcher(s.jwks_url), access,
                                                  s.jwt_issuer, s.jwt_audience), store=store)
    return create_app(svc)
