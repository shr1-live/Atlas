"""Supabase JWT check (JWKS, ES256/RS256 only) and the UserAccess lookup.

The token proves who the caller is (sub). Role and departments come from UserAccess, which
reads `core.v_user_access` in production. Nothing about access is read from the token body.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Protocol

import jwt

from .errors import ApiError

ALGORITHMS = ["ES256", "RS256"]
_SUB = re.compile(r"[A-Za-z0-9_-]{1,64}")
ROLES = ("employee", "manager", "admin")


@dataclass(frozen=True)
class AccessRecord:
    """One row of the read-only view."""
    user_id: str
    role: str
    departments: tuple[str, ...]
    active: bool = True


@dataclass(frozen=True)
class Caller:
    user_id: str
    role: str
    departments: tuple[str, ...]

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"


class UserAccess(Protocol):
    def lookup(self, user_id: str) -> AccessRecord | None: ...


class FakeUserAccess:
    def __init__(self, records: list[AccessRecord] | None = None):
        self._by_id = {r.user_id: r for r in records or []}

    def add(self, record: AccessRecord) -> None:
        self._by_id[record.user_id] = record

    def lookup(self, user_id: str) -> AccessRecord | None:
        return self._by_id.get(user_id)


class KeyFetcher(Protocol):
    def get_key(self, token: str):  # returns a public key object usable by PyJWT
        ...


class JwksKeyFetcher:
    """Production fetcher: reads the project's JWKS (cached by PyJWT)."""

    def __init__(self, jwks_url: str):
        self._client = jwt.PyJWKClient(jwks_url, cache_keys=True, lifespan=3600, timeout=5)

    def get_key(self, token: str):
        return self._client.get_signing_key_from_jwt(token).key


def _unauth(message: str = "Sign in again.") -> ApiError:
    return ApiError(401, "unauthorized", message, headers={"WWW-Authenticate": "Bearer"})


class Authenticator:
    def __init__(self, fetcher: KeyFetcher, access: UserAccess, issuer: str, audience: str):
        self._fetcher, self._access = fetcher, access
        self._issuer, self._audience = issuer, audience

    def authenticate(self, authorization: str | None) -> Caller:
        if not authorization or not authorization.lower().startswith("bearer "):
            raise _unauth("A bearer token is required.")
        token = authorization[7:].strip()
        if not token or len(token) > 8192:
            raise _unauth()
        try:
            header = jwt.get_unverified_header(token)
            if header.get("alg") not in ALGORITHMS:
                raise _unauth()
            key = self._fetcher.get_key(token)
            claims = jwt.decode(token, key, algorithms=ALGORITHMS, audience=self._audience,
                                issuer=self._issuer,
                                options={"require": ["exp", "sub", "iss", "aud"]})
        except ApiError:
            raise
        except Exception:  # bad signature, expired, wrong audience, key fetch failed ...
            raise _unauth() from None
        sub = claims.get("sub")
        if not isinstance(sub, str) or not _SUB.fullmatch(sub):
            raise _unauth()
        rec = self._access.lookup(sub)
        if rec is None or not rec.active or rec.role not in ROLES:
            raise ApiError(403, "account_disabled", "This account has no access.")
        return Caller(rec.user_id, rec.role, tuple(rec.departments))
