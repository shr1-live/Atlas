from __future__ import annotations

import os
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

from .security import parse_roots, trusted_owners, validate_repo


@dataclass
class Config:
    host: str = "127.0.0.1"
    port: int = 8787
    home: Path = field(default_factory=lambda: Path.home() / ".atlas-fixer")
    workdir: Path = field(default_factory=lambda: Path(tempfile.gettempdir()) / "atlas-fixer-ws")
    projects: Path = field(default_factory=lambda: Path.home() / "Atlas Projects")   # new apps made with "build me ..."
    backups: Path = field(default_factory=lambda: Path.home() / "Atlas Backups")     # copies of the database
    allowed_origins: list[str] = field(default_factory=lambda: ["http://localhost:5173", "http://127.0.0.1:5173", "https://atlas-wheat-eta.vercel.app"])
    local_roots: list[Path] = field(default_factory=list)
    ollama_url: str = "http://127.0.0.1:11434"
    ollama_model: str | None = None
    num_ctx: int = 8192
    trusted_owners: set[str] = field(default_factory=set)
    apps_repo: str = ""          # where Angular and React apps are built: "company/atlas-apps". Empty: atlas-apps of the signed-in GitHub account
    max_concurrent: int = 2
    max_queue: int = 20
    max_steps: int = 30
    max_job_seconds: int = 20 * 60
    test_timeout: int = 300
    offline_probe: tuple[str, int] = ("github.com", 443)

    @staticmethod
    def from_env() -> "Config":
        e = os.environ
        c = Config()
        if e.get("FIXER_HOME"):
            c.home = Path(e["FIXER_HOME"])
        if e.get("FIXER_WORKDIR"):
            c.workdir = Path(e["FIXER_WORKDIR"])
        if e.get("FIXER_PROJECTS"):
            c.projects = Path(e["FIXER_PROJECTS"])
        if e.get("FIXER_BACKUPS"):
            c.backups = Path(e["FIXER_BACKUPS"])
        if e.get("FIXER_ALLOWED_ORIGINS"):
            c.allowed_origins = [o.strip().rstrip("/") for o in e["FIXER_ALLOWED_ORIGINS"].split(",") if o.strip()]
        c.local_roots = parse_roots(e.get("FIXER_LOCAL_ROOTS"))
        c.ollama_url = e.get("OLLAMA_URL", c.ollama_url).rstrip("/")
        c.ollama_model = e.get("OLLAMA_MODEL") or None
        c.num_ctx = max(1024, min(131072, int(e.get("FIXER_NUM_CTX", c.num_ctx))))
        c.trusted_owners = trusted_owners(e.get("FIXER_TRUSTED_OWNERS"))
        if e.get("FIXER_APPS_REPO"):
            c.apps_repo = str(validate_repo(f"https://github.com/{e['FIXER_APPS_REPO'].strip()}", [])[1])
        c.port = int(e.get("FIXER_PORT", c.port))
        c.test_timeout = int(e.get("FIXER_TEST_TIMEOUT", c.test_timeout))
        return c
