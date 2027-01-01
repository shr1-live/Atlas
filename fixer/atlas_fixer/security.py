"""Validation helpers: repo URL or local path, branch names, path sandbox, redaction, caps.

Everything here is pure (no network) so it can be unit tested. No shell is ever used in this package.
"""
from __future__ import annotations

import os
import re
from pathlib import Path

PROTECTED_BRANCHES = {"main", "master", "develop", "develop01", "dev", "trunk", "production", "prod", "release", "staging"}
_GH_URL = re.compile(r"^https://github\.com/([A-Za-z0-9][A-Za-z0-9_.-]{0,99})/([A-Za-z0-9_.-]{1,100}?)(?:\.git)?/?$")
_BRANCH_OK = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._/-]{0,99}$")
MAX_WRITE_BYTES = 200 * 1024
_SECRET_NAMES = re.compile(r"(^|/)(\.env(\..*)?|.*\.pem|.*\.key|.*\.p12|.*\.pfx|id_rsa.*|.*secret.*|\.npmrc|\.netrc|credentials(\.json)?)$", re.I)
# Files that choose what the tests/build run (a model or a tool run must not silently change them).
_RISKY_NAMES = {"package.json", "package-lock.json", ".npmrc", "conftest.py", "pytest.ini", "tox.ini", "setup.cfg", "setup.py",
                "pyproject.toml", "makefile", "global.json", "go.mod", "go.sum"}
_RISKY_SUFFIX = (".csproj", ".sln", ".sh", ".bat", ".ps1")
# Test artefacts that never belong in a commit.
_ARTIFACT_DIRS = {"__pycache__", "node_modules", ".pytest_cache"}
_LIVE_SECRETS: list[str] = []
_REDACT = [
    re.compile(r"gh[pousr]_[A-Za-z0-9]{20,}"),
    re.compile(r"github_pat_[A-Za-z0-9_]{20,}"),
    re.compile(r"sk-ant-[A-Za-z0-9_-]{10,}"),
    re.compile(r"sk-[A-Za-z0-9]{20,}"),
    re.compile(r"(?i)bearer\s+[A-Za-z0-9._~+/=-]{16,}"),
    re.compile(r"AIza[0-9A-Za-z_-]{30,}"),
    re.compile(r"(?i)(x-atlas-local-token\s*[:=]\s*)\S+"),
]


# For words and documents that go to an AI: also the ways a person writes a password down. A password without a digit is not seen.
_WRITTEN = [
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----.*?(?:-----END [A-Z ]*PRIVATE KEY-----|\Z)", re.S),
    re.compile(r"\beyJ[A-Za-z0-9_-]{16,}[A-Za-z0-9._-]*|\bAKIA[A-Z0-9]{12,}"),
    re.compile(r"(?<=://)[^\s/:@]+:[^\s@]+(?=@)"),
    re.compile(r"(?i)\b(?:password|passwd|passcode|pwd|secret|token|api[ _-]?key)\b[^.\n]{0,15}?(?:\bis\b|\bto\b|=|:)\s*[\"'“]?(?=\S*\d)\S{6,}"),
]


def without_secrets(text: str) -> str:
    text = redact(text)
    for rx in _WRITTEN:
        text = rx.sub("[removed]", text)
    return text


class ValidationError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def parse_roots(value: str | None) -> list[Path]:
    roots: list[Path] = []
    for part in re.split(r"[;:](?![\\/])", value or ""):
        part = part.strip()
        if part:
            roots.append(Path(part).resolve())
    return roots


def validate_repo(repo: str, roots: list[Path]) -> tuple[str, str | Path]:
    """Return ("github", "owner/name") or ("local", resolved Path). Raises ValidationError otherwise."""
    if not isinstance(repo, str) or not repo or len(repo) > 500 or "\x00" in repo or "\n" in repo:
        raise ValidationError("bad_repo", "repo must be a GitHub https URL or an allowed local folder")
    m = _GH_URL.match(repo.strip())
    if m:
        owner, name = m.group(1), m.group(2)
        if owner in (".", "..") or name in (".", "..") or name.endswith("."):
            raise ValidationError("bad_repo", "invalid repository name")
        return "github", f"{owner}/{name}"
    low = repo.lower()
    if "://" in repo or low.startswith(("git@", "ssh:", "file:")) or "@" in repo.split("/")[0]:
        raise ValidationError("bad_repo", "only https://github.com/<owner>/<name> or an allowed local folder is accepted")
    if ".." in Path(repo).parts:
        raise ValidationError("bad_repo", "path traversal is not allowed")
    if not roots:
        raise ValidationError("bad_repo", "local folders are disabled (FIXER_LOCAL_ROOTS is empty)")
    try:
        p = Path(repo).resolve(strict=True)
    except (OSError, RuntimeError):
        raise ValidationError("bad_repo", "local folder not found")
    if not p.is_dir():
        raise ValidationError("bad_repo", "local path is not a folder")
    for r in roots:
        if p == r or r in p.parents:
            return "local", p
    raise ValidationError("bad_repo", "local folder is outside FIXER_LOCAL_ROOTS")


def validate_branch_name(name: str) -> str:
    if not isinstance(name, str) or not _BRANCH_OK.match(name) or ".." in name or name.endswith((".lock", "/", ".")) or "//" in name:
        raise ValidationError("bad_branch", "invalid branch name")
    return name


def is_protected_branch(name: str) -> bool:
    n = name.strip().lower().removeprefix("refs/heads/")
    return n in PROTECTED_BRANCHES or n.startswith(("release/", "hotfix/", "prod"))


def make_branch(task: str, short_id: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", task.lower()).strip("-")[:30].strip("-") or "change"
    sid = re.sub(r"[^a-z0-9]", "", short_id.lower())[:8] or "job"
    return f"atlas-fixer/{slug}-{sid}"


def assert_pushable(branch: str) -> None:
    validate_branch_name(branch)
    if is_protected_branch(branch) or not branch.startswith("atlas-fixer/"):
        raise ValidationError("protected_branch", "refusing to push to a protected or non atlas-fixer branch")


def add_live_secret(value: str | None) -> None:
    """Register a secret value (the local API token) that redact() must always remove."""
    if value and len(value) >= 16 and value not in _LIVE_SECRETS:
        _LIVE_SECRETS.append(value)


def is_risky_path(rel: str) -> bool:
    parts = [p for p in rel.replace("\\", "/").split("/") if p not in ("", ".")]
    if not parts:
        return False
    name = parts[-1].lower()
    if name in _RISKY_NAMES or name.endswith(_RISKY_SUFFIX) or name.startswith("directory.build."):
        return True
    return parts[0].lower() == ".github"


def is_artifact_path(rel: str) -> bool:
    parts = rel.replace("\\", "/").split("/")
    # A folder literally named like %SystemDrive% appears when a Windows program expands a variable that was missing
    # from the reduced environment: never part of the user's change.
    return any(p in _ARTIFACT_DIRS or re.fullmatch(r"%[A-Za-z_()0-9]+%", p) for p in parts) or parts[-1].lower().endswith(".pyc")


def trusted_owners(value: str | None) -> set[str]:
    return {o.strip().lower() for o in (value or "").split(",") if o.strip()}


def is_secret_path(rel: str) -> bool:
    return bool(_SECRET_NAMES.search(rel.replace("\\", "/")))


def safe_path(root: Path, rel: str, *, for_write: bool = False) -> Path:
    """Resolve `rel` inside `root`. Rejects absolute paths, '..', .git, secret-looking names and symlink escapes."""
    if not isinstance(rel, str) or not rel or "\x00" in rel or len(rel) > 500:
        raise ValidationError("bad_path", "empty or invalid path")
    norm = rel.replace("\\", "/")
    if norm.startswith("/") or re.match(r"^[A-Za-z]:", norm):
        raise ValidationError("bad_path", "absolute paths are not allowed")
    parts = [p for p in norm.split("/") if p not in ("", ".")]
    if ".." in parts:
        raise ValidationError("bad_path", "'..' is not allowed")
    for p in parts:
        # Windows tricks: alternate data streams (name:stream), trailing dot/space, 8.3 short names (GIT~1)
        if ":" in p or p.endswith((".", " ")) or re.search(r"~\d", p):
            raise ValidationError("bad_path", "unusual file names are not allowed")
    if any(p.lower() == ".git" for p in parts):
        raise ValidationError("bad_path", ".git is off limits")
    if is_secret_path("/".join(parts)):
        raise ValidationError("bad_path", "secret-looking files are off limits")
    root_real = Path(os.path.realpath(root))
    target = root_real.joinpath(*parts)
    real = Path(os.path.realpath(target))
    if real != root_real and root_real not in real.parents:
        raise ValidationError("bad_path", "path escapes the repository folder (symlink?)")
    rel_real = real.relative_to(root_real).parts
    if any(p.lower() == ".git" for p in rel_real) or real == root_real / ".git":
        raise ValidationError("bad_path", ".git is off limits")
    if rel_real and is_secret_path("/".join(rel_real)):
        raise ValidationError("bad_path", "secret-looking files are off limits")
    if for_write and os.path.islink(target):
        raise ValidationError("bad_path", "refusing to write through a symlink")
    return real


def redact(text: str) -> str:
    for secret in _LIVE_SECRETS:
        text = text.replace(secret, "[redacted]")
    for rx in _REDACT:
        text = rx.sub(lambda m: (m.group(1) if m.lastindex else "") + "[redacted]", text)
    return text


def cap(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    return text[:limit] + f"\n...[truncated {len(text) - limit} chars]"


def clean_env(extra: dict[str, str] | None = None, home: str | None = None) -> dict[str, str]:
    """Minimal environment for repo tests and git: no tokens, no user secrets."""
    keep = ["PATH", "SYSTEMROOT", "SystemRoot", "COMSPEC", "PATHEXT", "WINDIR", "TEMP", "TMP", "TMPDIR", "LANG", "LC_ALL",
            "SystemDrive", "ProgramData", "ALLUSERSPROFILE", "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432",
            "PUBLIC", "OS", "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS"]
    env = {k: os.environ[k] for k in keep if k in os.environ}
    if home:
        env.update(HOME=home, USERPROFILE=home)
    # GCM: Git for Windows opens its own "choose an account" window, also when the terminal may not ask. Nobody sits in front of this program.
    env.update(CI="1", GIT_TERMINAL_PROMPT="0", GCM_INTERACTIVE="never", PYTHONDONTWRITEBYTECODE="1", NO_COLOR="1")
    if extra:
        env.update(extra)
    return env


_SECRET_ENV = re.compile(r"(TOKEN|SECRET|PASSWORD|KEY|CREDENTIAL)", re.I)


def push_env() -> dict[str, str]:
    """The user's real environment for the single push (gh needs the real profile to find its login),
    minus anything that looks like a secret and minus GIT_* switches (hooks, ssh commands, config injection)."""
    env = {k: v for k, v in os.environ.items() if not _SECRET_ENV.search(k) and not k.upper().startswith("GIT_")}
    env.update(GIT_TERMINAL_PROMPT="0", GH_PROMPT_DISABLED="1", GCM_INTERACTIVE="never")
    return env
