import json
from pathlib import Path

from atlas_ai.harness import audit


def test_audit_line_has_no_secrets_or_contents(tmp_path: Path):
    env = {"ATLAS_HOME": str(tmp_path)}
    audit.record("s1", tmp_path, "Bash", "curl -H 'Authorization: Bearer abc123def' sk-ABCDEFGH12345", {"command": "x"}, "ok", env)
    audit.record("s1", tmp_path, "Write", "a.py", {"file_path": "a.py", "content": "SECRET BODY"}, "denied", env)
    files = list((tmp_path / "audit").glob("*.jsonl"))
    assert len(files) == 1
    text = files[0].read_text(encoding="utf-8")
    rows = [json.loads(l) for l in text.splitlines()]
    assert [r["outcome"] for r in rows] == ["ok", "denied"]
    assert "abc123def" not in text and "sk-ABCDEFGH12345" not in text and "SECRET BODY" not in text
    assert rows[0]["args_sha"] != rows[1]["args_sha"]


def test_audit_never_raises(tmp_path: Path):
    f = tmp_path / "file"
    f.write_text("x")
    audit.record("s", tmp_path, "Read", None, {}, "ok", {"ATLAS_HOME": str(f / "nope")})   # home is a file: must not raise


def test_outcomes():
    assert audit.outcome_of(True, {"denied": True}) == "denied"
    assert audit.outcome_of(True, {"hook_blocked": True}) == "hook_blocked"
    assert audit.outcome_of(True, {}) == "error" and audit.outcome_of(False, {}) == "ok"
