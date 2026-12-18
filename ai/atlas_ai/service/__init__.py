"""Atlas AI service (A-050): ask any uploaded document, with citations or a clear refusal.

No route here can write to Core data or approve anything. Role and departments come from the
UserAccess lookup, never from the token body or the request.
"""
from .app import Services, create_app

__all__ = ["Services", "create_app"]
