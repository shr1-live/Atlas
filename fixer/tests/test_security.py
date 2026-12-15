import os
import re
from pathlib import Path

import pytest

from atlas_fixer import security as S
from atlas_fixer.gitops import git_push
from atlas_fixer.security import ValidationError


@pytest.mark.parametrize("url", [
    "https://github.com/acme/demo", "https://github.com/acme/demo.git", "https://github.com/a-b/c_d.e/",
])
def test_github_urls_accepted(url):
    assert S.validate_repo(url, [])[0] == "github"


@pytest.mark.parametrize("url", [
    "git@github.com:acme/demo.git", "ssh://git@github.com/acme/demo", "file:///etc", "http://github.com/a/b",
    "https://gitlab.com/a/b", "https://github.com.evil.com/a/b", "https://evil.com/github.com/a/b",
    "https://github.com/a", "https://github.com/a/b/c", "https://github.com/../b", "https://user@github.com/a/b",
    "https://github.com/a/b?x=1", "", "x" * 600, "https://github.com/a/b\nfoo",
])
def test_bad_repo_rejected(url):
    with pytest.raises(ValidationError):
        S.validate_repo(url, [])


def test_local_path_rules(tmp_path):
    root = tmp_path / "root"
    (root / "ok").mkdir(parents=True)
    (tmp_path / "outside").mkdir()
    assert S.validate_repo(str(root / "ok"), [root.resolve()])[0] == "local"
    for bad in (str(tmp_path / "outside"), str(root / ".." / "outside"), str(root / "nope")):
        with pytest.raises(ValidationError):
            S.validate_repo(bad, [root.resolve()])
    with pytest.raises(ValidationError):
        S.validate_repo(str(root / "ok"), [])  # no roots configured -> local disabled


def test_parse_roots_handles_windows_drive_and_separators():
    got = S.parse_roots(r"C:\a;D:\b" if os.name == "nt" else "/a:/b")
    assert len(got) == 2


def test_branch_sanitising_and_protection():
    b = S.make_branch("Fix the Bug!! ../../etc; rm -rf /", "AB12-cd")
    assert b.startswith("atlas-fixer/") and re.fullmatch(r"atlas-fixer/[a-z0-9-]+", b)
    assert ".." not in b and " " not in b
    for p in ("main", "master", "develop", "develop01", "refs/heads/main", "release/1"):
        assert S.is_protected_branch(p)
        with pytest.raises(ValidationError):
            S.assert_pushable(p)
    with pytest.raises(ValidationError):
        S.assert_pushable("feature/x")  # not ours
    S.assert_pushable(b)
    for bad in ("a..b", "-x", "a b", "x.lock", "a//b", "x;y"):
        with pytest.raises(ValidationError):
            S.validate_branch_name(bad)


def test_git_push_refuses_protected_branch(tmp_path):
    for br in ("main", "develop01", "master"):
        with pytest.raises(ValidationError):
            git_push("acme/demo", br, tmp_path, tmp_path)


def test_safe_path_blocks_escapes(tmp_path):
    root = tmp_path / "r"
    root.mkdir()
    (root / "a.txt").write_text("x")
    assert S.safe_path(root, "a.txt").name == "a.txt"
    for bad in ("../x", "a/../../x", "/etc/passwd", "C:/Windows/x", ".git/config", "sub/.git/hooks/x", ".env", "k/server.pem", "", "a\x00b"):
        with pytest.raises(ValidationError):
            S.safe_path(root, bad)


def test_safe_path_blocks_symlink_escape(tmp_path):
    root, out = tmp_path / "r", tmp_path / "out"
    root.mkdir()
    out.mkdir()
    (out / "s.txt").write_text("secret")
    try:
        os.symlink(out, root / "link", target_is_directory=True)
        os.symlink(out / "s.txt", root / "file_link")
    except (OSError, NotImplementedError):
        pytest.skip("symlinks not permitted on this machine")
    with pytest.raises(ValidationError):
        S.safe_path(root, "link/s.txt")
    with pytest.raises(ValidationError):
        S.safe_path(root, "file_link")
    with pytest.raises(ValidationError):
        S.safe_path(root, "file_link", for_write=True)


def test_redact_and_cap():
    t = "token ghp_" + "a" * 30 + " and Bearer " + "b" * 30 + " sk-ant-" + "c" * 20
    r = S.redact(t)
    assert "ghp_" not in r and "sk-ant" not in r and "bbbbbbbbbbbb" not in r
    assert "truncated" in S.cap("x" * 100, 10)


def test_clean_env_has_no_tokens(monkeypatch):
    monkeypatch.setenv("GITHUB_TOKEN", "x")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "y")
    assert not {k for k in S.clean_env() if re.search("TOKEN|KEY|SECRET", k)}


def test_no_shell_true_anywhere():
    pkg = Path(__file__).resolve().parents[1] / "atlas_fixer"
    for f in pkg.glob("*.py"):
        text = f.read_text("utf-8")
        assert not re.search(r"shell\s*=\s*True", text), f
        assert "os.system" not in text and "os.popen" not in text, f


def test_unexpanded_windows_variable_folder_is_not_a_change():
    from atlas_fixer.security import is_artifact_path
    assert is_artifact_path("%SystemDrive%/ProgramData/Microsoft/Windows/Caches/cversions.2.db")
    assert not is_artifact_path("src/app.py")
    assert not is_artifact_path("docs/100%/notes.md")
