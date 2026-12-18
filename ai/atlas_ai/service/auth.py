"""Supabase JWT check (JWKS, ES256/RS256 only) and the UserAccess lookup.

The token proves who the caller is (sub). Role and departments come from UserAccess, which
reads `core.v_user_access` in production (through Core's /me, see core_access.py). Nothing about access is read from the token body.
"""
from __future__ import annotations

import re
import time
from dataclasses import dataclass
from typing import Callable, Protocol

import jwt

from .errors import ApiError

ALGORITHMS = ["ES256", "RS256"]
_SUB = re.compile(r"[A-Za-z0-9_-]{1,64}")
ROLES = ("employee", "manager", "admin")
# Master plan D-001: the DB role is "admin". The legacy value from the old lookup maps to it.
LEGACY_ROLES = {"hr_admin": "admin"}
NEGATIVE_KID_TTL_S = 60.0
_NEG_MAX = 1000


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
    # Set only for an app caller (Atlas serves many apps): the tenant id, which is the org_id of its documents.
    # None means the service's own organisation (Settings.org_id). Never read from a request body.
    org_id: str | None = None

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
    """Production fetcher: reads the project's JWKS (cached by PyJWT).

    A kid the JWKS does not know is remembered for 60 s (negative cache), so tokens with random
    kid values do not trigger a JWKS refetch each time.
    """

    def __init__(self, jwks_url: str, client=None, clock: Callable[[], float] = time.monotonic):
        self._client = client or jwt.PyJWKClient(jwks_url, cache_keys=True, lifespan=3600, timeout=5)
        self._clock = clock
        self._unknown: dict[str, float] = {}

    def get_key(self, token: str):
        kid = str(jwt.get_unverified_header(token).get("kid") or "")[:128]
        now = self._clock()
        if self._unknown.get(kid, 0.0) > now:
            raise jwt.PyJWKClientError("unknown key id (cached)")
        try:
            return self._client.get_signing_key_from_jwt(token).key
        except jwt.PyJWKClientError:
            if len(self._unknown) >= _NEG_MAX:
                self._unknown = {k: v for k, v in self._unknown.items() if v > now}
            if len(self._unknown) < _NEG_MAX:
                self._unknown[kid] = now + NEGATIVE_KID_TTL_S
            raise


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
        # A Core-backed lookup needs the caller's own token (GET /me); the dev stand-in does not.
        with_token = getattr(self._access, "lookup_with_token", None)
        rec = with_token(sub, token) if with_token is not None else self._access.lookup(sub)
        role = LEGACY_ROLES.get(rec.role, rec.role) if rec is not None else None
        if rec is None or not rec.active or role not in ROLES:
            raise ApiError(403, "account_disabled", "This account has no access.")
        return Caller(rec.user_id, role, tuple(rec.departments))
