"""Core client interface for the leave workflow (D-039, D-044).

The route list is FIXED: three GET routes. This interface has no create, approve or reject
method, so the workflow cannot call one even by mistake.
"""
from __future__ import annotations

from typing import Protocol

# The real Core paths (contracts/atlas-api.openapi.json). A test compares this list with the contract,
# so a renamed or moved route fails a test instead of drifting.
API_PREFIX = "/api/v1"
ROUTES = ("GET /api/v1/leave/balance", "GET /api/v1/leave/working-days", "GET /api/v1/team/calendar")


def route_path(index: int) -> str:
    """Path of ROUTES[index] relative to the Core base URL (which already ends in API_PREFIX)."""
    return ROUTES[index].split(" ", 1)[1].removeprefix(API_PREFIX)


class CoreTransientError(Exception):
    """Core failed in a way that may pass (timeout, 502, 503, 429). Retried."""


class CorePermanentError(Exception):
    """Core refused or replied badly (4xx, bad shape). Never retried."""


class CoreClient(Protocol):
    def get_balance(self, year: int | None = None) -> dict: ...

    def get_working_days(self, start_date: str, end_date: str, half_day: bool) -> dict: ...

    def get_calendar(self, start_date: str, end_date: str) -> dict: ...
