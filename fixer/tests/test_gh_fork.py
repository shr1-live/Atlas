"""The fork goes through the GitHub API, and a gh failure shows its real reason, never only the help text."""
from pathlib import Path

import pytest

from atlas_fixer import gitops

HELP_ONLY = ("USAGE\n  gh repo fork [<repository>] [flags]\n\nEXAMPLES\n  $ gh repo fork owner/repo --clone=false\n\n"
             "LEARN MORE\n  Use `gh <command> <subcommand> --help` for more information about a command.\n")


def fake_run(outputs):
    calls = []

    def run(args, cwd, env, timeout, stdin_text=None):
        calls.append(args[1:])   # without the leading "gh"
        rc, out = outputs(args[1:])
        return rc, out, False
    return run, calls


def test_help_only_output_is_not_shown_as_the_reason(monkeypatch, tmp_path):
    run, _ = fake_run(lambda a: (1, HELP_ONLY))
    monkeypatch.setattr(gitops, "run", run)
    monkeypatch.setattr(gitops.shutil, "which", lambda *a, **k: "gh")
    with pytest.raises(gitops.GitError) as e:
        gitops.gh(["repo", "fork", "a/b"], Path(tmp_path), Path(tmp_path))
    assert "LEARN MORE" not in e.value.message and "EXAMPLES" not in e.value.message
    assert "no reason" in e.value.message


def test_real_reason_before_usage_is_kept(monkeypatch, tmp_path):
    run, _ = fake_run(lambda a: (1, "failed to fork: HTTP 403: forbidden\n\n" + HELP_ONLY))
    monkeypatch.setattr(gitops, "run", run)
    monkeypatch.setattr(gitops.shutil, "which", lambda *a, **k: "gh")
    with pytest.raises(gitops.GitError) as e:
        gitops.gh(["repo", "fork", "a/b"], Path(tmp_path), Path(tmp_path))
    assert "HTTP 403" in e.value.message and "LEARN MORE" not in e.value.message


def test_fork_uses_the_api_and_waits_until_ready(monkeypatch, tmp_path):
    state = {"ready_after": 2, "n": 0}

    def outputs(a):
        if a[:3] == ["api", "-X", "POST"]:
            return 0, "me/demo\n"
        if a[:2] == ["api", "repos/me/demo"]:
            state["n"] += 1
            return (0, "") if state["n"] > state["ready_after"] else (1, "HTTP 404: Not Found")
        return 0, ""
    run, calls = fake_run(outputs)
    monkeypatch.setattr(gitops, "run", run)
    monkeypatch.setattr(gitops.shutil, "which", lambda *a, **k: "gh")
    monkeypatch.setattr(gitops.time, "sleep", lambda s: None)
    assert gitops.fork_repo("acme/demo", Path(tmp_path), Path(tmp_path)) == "me"
    assert not any(c[:2] == ["repo", "fork"] for c in calls)
    assert calls[0][3] == "repos/acme/demo/forks"


def test_fork_that_never_becomes_ready_says_so(monkeypatch, tmp_path):
    run, _ = fake_run(lambda a: (0, "me/demo\n") if a[:3] == ["api", "-X", "POST"] else (1, "HTTP 404: Not Found"))
    monkeypatch.setattr(gitops, "run", run)
    monkeypatch.setattr(gitops.shutil, "which", lambda *a, **k: "gh")
    monkeypatch.setattr(gitops.time, "sleep", lambda s: None)
    with pytest.raises(gitops.GitError) as e:
        gitops.fork_repo("acme/demo", Path(tmp_path), Path(tmp_path), tries=3)
    assert e.value.code == "fork_not_ready"


def test_tasks_md_is_never_created(tmp_path):
    from atlas_fixer import gitops
    assert gitops.tasks_md_update(tmp_path, "fix", "B-1", None) is False
    assert not (tmp_path / "TASKS.md").exists()


def test_claude_search_pattern_is_not_reported_as_a_file(tmp_path):
    import time
    from atlas_fixer import engines
    from atlas_fixer.tools import Toolbox
    events = []
    tb = Toolbox(tmp_path, lambda k, d: None, lambda: {})
    ctx = engines.EngineCtx(tmp_path, "t", "tree", lambda k, d: events.append((k, d)), tb,
                            engines.Budget(10, time.monotonic() + 60), lambda: False)
    ev = {"type": "assistant", "message": {"content": [
        {"type": "tool_use", "name": "Grep", "input": {"pattern": "Lost or Stolen|lost or stolen"}},
        {"type": "tool_use", "name": "Glob", "input": {"pattern": "web/**/*{hat,arkdown}*"}},
        {"type": "tool_use", "name": "Read", "input": {"file_path": str(tmp_path / "a.txt")}},
    ]}}
    engines.ClaudeEngine()._map(ev, ctx, "", 0.0)
    assert [d["path"] for k, d in events if k == "file"] == ["a.txt"]


def test_auto_base_prefers_develop01_only_when_the_repo_has_it(demo_repo, tmp_path):
    import subprocess
    from atlas_fixer import gitops
    _, repo = demo_repo
    home = tmp_path / "home"; home.mkdir()
    assert gitops.auto_base(str(repo), tmp_path, home) is None
    subprocess.run(["git", "branch", "develop01"], cwd=repo, check=True)
    assert gitops.auto_base(str(repo), tmp_path, home) == "develop01"
