"""Helpers for the Atlas Code harness tests (no network, no real model)."""
from __future__ import annotations

from pathlib import Path

from atlas_ai.harness.permissions import PermissionPolicy
from atlas_ai.harness.settings import Settings
from atlas_ai.harness.tools import ToolContext


def make_ws(tmp_path: Path) -> Path:
    ws = tmp_path / "ws"
    ws.mkdir()
    (ws / "calc.py").write_text("def add(a, b):\n    return a - b\n", encoding="utf-8")
    (ws / "test_calc.py").write_text("from calc import add\n\n\ndef test_add():\n    assert add(2, 3) == 5\n",
                                     encoding="utf-8")
    (ws / "src").mkdir()
    (ws / "src" / "app.ts").write_text("export const greet = (n: string) => `hi ${n}`;\n", encoding="utf-8")
    (ws / ".env").write_text("SECRET_TOKEN=do-not-read\n", encoding="utf-8")
    (ws / ".env.example").write_text("SECRET_TOKEN=\n", encoding="utf-8")
    return ws


def ctx_for(ws: Path, mode: str = "default", settings: Settings | None = None, **kw) -> ToolContext:
    return ToolContext(ws, PermissionPolicy(settings or Settings(), mode), **kw)


def home_env(tmp_path: Path) -> dict:
    """An env with its own ATLAS_HOME so tests never touch the real ~/.atlas."""
    import os
    env = dict(os.environ)
    env["ATLAS_HOME"] = str(tmp_path / "atlas_home")
    env.pop("ATLAS_TRUST_PROJECT", None)
    # Same-size edits within one second would otherwise reuse a stale .pyc in the verify run.
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    return env
