"""Core client interface for the leave workflow (D-039, D-044).

The route list is FIXED: three GET routes. This interface has no create, approve or reject
method, so the workflow cannot call one even by mistake.
"""
from __future__ import annotations

from typing import Protocol

ROUTES = ("GET /leave/balance", "GET /leave/working-days", "GET /calendar")


class CoreTransientError(Exception):
    """Core failed in a way that may pass (timeout, 502, 503, 429). Retried."""


class CorePermanentError(Exception):
    """Core refused or replied badly (4xx, bad shape). Never retried."""


class CoreClient(Protocol):
    def get_balance(self) -> dict: ...

    def get_working_days(self, start_date: str, end_date: str, half_day: bool) -> dict: ...

    def get_calendar(self, start_date: str, end_date: str) -> dict: ...
