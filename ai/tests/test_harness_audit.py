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


def test_redaction_covers_env_flags_and_urls():
    for raw, secret in (("AWS_SECRET_ACCESS_KEY=abc123xyz run", "abc123xyz"), ("deploy --password hunter2", "hunter2"),
                        ("psql postgres://user:pw123@host/db", "pw123"), ("mysql -pSecretPw db", "SecretPw"),
                        ("tool --token abc999", "abc999")):
        assert secret not in audit.redact(raw), raw


def test_an_agent_run_writes_one_audit_line_per_tool_call(tmp_path):
    from atlas_ai.harness import Agent, ScriptedProvider
    from atlas_ai.harness.providers import text, tool_use
    from atlas_ai.harness.settings import Settings
    from harness_util import home_env, make_ws
    ws, env = make_ws(tmp_path), home_env(tmp_path)
    a = Agent(ws, ScriptedProvider([[tool_use("Read", file_path="calc.py")], [tool_use("Nope", x=1)],
                                    [tool_use("Bash", command="echo hi")], [text("done")]]),
              env=env, on_event=lambda e: None, settings=Settings(), mode="default")
    a.run("look")
    rows = [json.loads(l) for f in (Path(env["ATLAS_HOME"]) / "audit").glob("*.jsonl") for l in f.read_text(encoding="utf-8").splitlines()]
    assert [r["tool"] for r in rows] == ["Read", "Nope", "Bash"]
    assert rows[0]["outcome"] == "ok" and rows[1]["outcome"] == "error" and rows[2]["outcome"] == "denied"
    assert all(r["session"] == a.session_id for r in rows)
