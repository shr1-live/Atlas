"""git / gh subprocess wrappers. The program never reads or stores a token: `gh` is already logged in and
is used as git's credential helper for the single push."""
from __future__ import annotations

import os
import re
import time
import shutil
from pathlib import Path
from typing import Callable

from .procs import run
from .security import (ValidationError, assert_pushable, clean_env, is_artifact_path, push_env, redact, safe_path,
                       validate_branch_name)

GIT_ID = ["-c", "user.name=Atlas Fixer", "-c", "user.email=atlas-fixer@users.noreply.github.com"]


class GitError(Exception):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code, self.message = code, message


def hardening(home: Path) -> list[str]:
    """-c options for every git command run in a working copy the engine or the tests may have touched:
    no hooks, no fsmonitor, no ssh command, no ext:: transport."""
    empty = home / "empty-hooks"
    empty.mkdir(parents=True, exist_ok=True)
    return ["--no-replace-objects", "-c", f"core.hooksPath={empty}", "-c", "core.fsmonitor=", "-c", "core.sshCommand=", "-c", "protocol.ext.allow=never"]


def git(args: list[str], cwd: Path, home: Path, timeout: float = 120, cancelled: Callable[[], bool] = lambda: False,
        ok_codes: tuple[int, ...] = (0,), env: dict[str, str] | None = None, keep: int = 200_000) -> str:
    home.mkdir(parents=True, exist_ok=True)
    env = env if env is not None else clean_env(home=str(home))
    rc, out, to = run(["git", *hardening(home), *args], cwd, env, timeout, cancelled, keep=keep)
    if rc not in ok_codes:
        raise GitError("git_failed", redact(f"git {args[0]} failed: {out[-400:]}"))
    return out


def snapshot_git_config(repo: Path, home: Path) -> None:
    """Copy .git/config right after the clone so it can be restored later."""
    src = repo / ".git" / "config"
    if src.is_file():
        shutil.copyfile(src, home / "git-config.orig")


def sanitize_git_dir(repo: Path, home: Path) -> None:
    """After the engine or the tests ran: delete every hook and restore the original .git/config."""
    hooks = repo / ".git" / "hooks"
    if hooks.is_dir():
        for child in list(hooks.iterdir()):
            try:
                if child.is_dir() and not child.is_symlink():
                    shutil.rmtree(child, ignore_errors=True)
                else:
                    child.unlink()
            except OSError:
                pass
    orig = home / "git-config.orig"
    if orig.is_file():
        try:
            shutil.copyfile(orig, repo / ".git" / "config")
        except OSError:
            pass


def parse_porcelain_z(out: str) -> list[str]:
    """Paths from `git status --porcelain -z`. A rename/copy record is followed by its old path: keep both
    (the old path is the deletion). Test artefacts are left out."""
    recs = out.split("\x00")
    files: list[str] = []
    i = 0
    while i < len(recs):
        rec = recs[i]
        i += 1
        if len(rec) <= 3:
            continue
        xy, path = rec[:2], rec[3:]
        files.append(path)
        if "R" in xy or "C" in xy:
            if i < len(recs) and recs[i]:
                if "R" in xy:
                    files.append(recs[i])
                i += 1
    return sorted({f for f in files if not is_artifact_path(f)})


def gh(args: list[str], cwd: Path, home: Path, timeout: float = 90, stdin_text: str | None = None) -> str:
    """gh needs the user's own profile to find its login; we pass the normal environment minus nothing we read."""
    import os
    env = {k: v for k, v in os.environ.items()}  # gh reads its own config/keyring; we never inspect it
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GH_PROMPT_DISABLED"] = "1"
    env["GCM_INTERACTIVE"] = "never"
    if not shutil.which("gh", path=env.get("PATH")):
        raise GitError("gh_missing", "the gh CLI is not installed")
    rc, out, to = run(["gh", *args], cwd, env, timeout, stdin_text=stdin_text)
    if rc != 0:
        # gh prints its long help text after an error: keep the real reason (the part before "USAGE"), never the help.
        text = out.strip()
        head = text.split("USAGE")[0].strip()
        if head:
            reason = head[-400:]
        elif "USAGE" in text:
            reason = ("gh printed only its help text and no reason (a bad argument or a missing login). "
                      f"Run `gh {' '.join(args[:2])} --help` or the same command by hand to see why")
        else:
            reason = text[-400:] or f"exit code {rc}, no output"
        raise GitError("gh_failed", redact(f"gh {' '.join(args[:2])} failed: {reason}"))
    return out


def fork_repo(slug: str, cwd: Path, home: Path, tries: int = 10, wait: float = 3.0) -> str:
    """Fork slug into the signed-in account through the GitHub API (not `gh repo fork`, whose flag handling kept
    failing with a help text). Safe to repeat: GitHub returns the existing fork. Waits until the fork can be pushed to.
    Returns the fork owner's login."""
    owner, name = slug.split("/", 1)
    out = gh(["api", "-X", "POST", f"repos/{owner}/{name}/forks", "-F", "default_branch_only=true", "-q", ".full_name"],
             cwd, home).strip()
    if re.fullmatch(r"[\w.-]+/[\w.-]+", out):
        login, fork_name = out.split("/", 1)
    else:
        login, fork_name = gh(["api", "user", "-q", ".login"], cwd, home).strip(), name
    for i in range(tries):
        try:
            gh(["api", f"repos/{login}/{fork_name}", "--silent"], cwd, home)
            return login
        except GitError:
            if i == tries - 1:
                raise GitError("fork_not_ready", f"The fork {login}/{fork_name} was created but is not ready yet. Try again in a minute.")
            time.sleep(wait)
    return login


_SIGN_IN = re.compile(r"could not read Username|Authentication failed|Repository not found|terminal prompts disabled|interactivity has been disabled|HTTP Basic", re.IGNORECASE)


def far(args: list[str], cwd: Path, home: Path, timeout: float = 120, cancelled: Callable[[], bool] = lambda: False, again: Callable[[], None] = lambda: None) -> str:
    """A git command that reads from GitHub. A private repository: once more with the sign-in of the gh program."""
    try:
        return git(args, cwd, home, timeout=timeout, cancelled=cancelled)
    except GitError as e:
        if not _SIGN_IN.search(e.message) or not shutil.which("gh"):
            raise
        again()
        return git(["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential", *args], cwd, home, timeout=timeout, cancelled=cancelled, env=push_env())


def clone(source: str, dest: Path, home: Path, base_branch: str | None, cancelled: Callable[[], bool]) -> None:
    args = ["clone", "--no-hardlinks"]
    if source.startswith("https://"):
        args += ["--depth", "50"]
    if base_branch:
        args += ["--branch", validate_branch_name(base_branch)]
    args += ["--", source, str(dest)]
    far(args, dest.parent, home, timeout=300, cancelled=cancelled, again=lambda: shutil.rmtree(dest, ignore_errors=True))


PREFERRED_BASE = "develop01"


def auto_base(source: str, cwd: Path, home: Path) -> str | None:
    """The branch a job starts from and a pull request goes into when the caller named none: `develop01` if the repo has
    it (Atlas flow is feature -> develop01 -> main), else None (the repo's default branch, as before)."""
    try:
        far(["ls-remote", "--exit-code", "--heads", "--", source, PREFERRED_BASE], cwd, home, timeout=60)
        return PREFERRED_BASE
    except GitError as e:
        if str(e).strip().endswith("failed:"):
            return None                                   # the branch does not exist
        try:                                              # a network blip: try once more before falling back
            far(["ls-remote", "--exit-code", "--heads", "--", source, PREFERRED_BASE], cwd, home, timeout=60)
            return PREFERRED_BASE
        except GitError as e:
            if _SIGN_IN.search(e.message):
                raise                                     # not "there is no such branch": the work would start from the wrong one
            return None


def parse_github_remote(url: str) -> str | None:
    m = re.match(r"^(?:https://github\.com/|git@github\.com:|ssh://git@github\.com/)([\w.-]+)/([\w.-]+?)(?:\.git)?/?$", url.strip())
    return f"{m.group(1)}/{m.group(2)}" if m else None


def git_push(slug: str, branch: str, cwd: Path, home: Path, owner_login: str | None = None) -> None:
    """Push HEAD to refs/heads/<branch> of github.com/<slug> using gh as the credential helper. Tests replace this."""
    assert_pushable(branch)
    target = owner_login or slug.split("/")[0]
    url = f"https://github.com/{target}/{slug.split('/')[1]}.git"
    # Only this command gets the user's real profile (gh keeps its login there), minus secret-looking variables.
    git(["-c", "credential.helper=", "-c", "credential.helper=!gh auth git-credential",
         "push", "--", url, f"HEAD:refs/heads/{branch}"], cwd, home, timeout=180, env=push_env())


def tasks_md_update(root: Path, task: str, ref: str, pr_url: str | None, tested: bool = True) -> bool:
    """Tick a matching '- [ ]' line (ref text or id) in TASKS.md, else append a done line. Keeps CRLF. Returns True if changed; False (and no file) when the repo has no TASKS.md."""
    f = safe_path(root, "TASKS.md", for_write=True)
    suffix = f" (Atlas Fixer{', ' + pr_url if pr_url else ''}{'' if tested else ', NOT tested: no passing test run, needs a human check'})"
    line = task.strip().splitlines()[0][:120]
    if not f.exists():          # never invent a TASKS.md: a task that says "change only X" must not add files
        return False
    with open(f, "r", encoding="utf-8", errors="replace", newline="") as fh:
        text = fh.read()
    eol = "\r\n" if "\r\n" in text else "\n"
    lines = text.split(eol)
    key = (ref or "").strip().lower()
    for i, l in enumerate(lines):
        if key and re.match(r"^\s*[-*] \[ \]", l) and key in l.lower():
            lines[i] = (l.replace("[ ]", "[x]", 1) if tested else l) + suffix       # never tick without a passing test run
            with open(f, "w", encoding="utf-8", newline="") as fh:
                fh.write(eol.join(lines))
            return True
    sep = "" if text.endswith("\n") else eol
    with open(f, "w", encoding="utf-8", newline="") as fh:
        fh.write(text + sep + f"- [{'x' if tested else ' '}] {line}{suffix}{eol}")
    return True


_LOGIN_RE = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$")


def gh_accounts(cwd: Path, home: Path) -> list[str]:
    """GitHub accounts signed in to the gh CLI on this laptop (logins only; no tokens are read or returned)."""
    try:
        out = gh(["auth", "status"], cwd, home, timeout=20)
    except GitError as e:      # gh exits non-zero when any account has a problem; its text still lists the accounts
        out = e.message
    return sorted({m for m in re.findall(r"account (\S+)", out) if _LOGIN_RE.match(m)})


def gh_active_login(cwd: Path, home: Path) -> str | None:
    try:
        login = gh(["api", "user", "-q", ".login"], cwd, home, timeout=20).strip()
    except GitError:
        return None
    return login if _LOGIN_RE.match(login) else None


def gh_switch(login: str, cwd: Path, home: Path) -> None:
    """Make an already signed-in account the active one. Never signs in or out."""
    if not _LOGIN_RE.match(login) or login not in gh_accounts(cwd, home):
        raise GitError("unknown_account", "that GitHub account is not signed in on this laptop")
    gh(["auth", "switch", "--hostname", "github.com", "--user", login], cwd, home, timeout=20)
