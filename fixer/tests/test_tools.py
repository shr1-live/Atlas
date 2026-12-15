from atlas_fixer.procs import detect_test_command
from atlas_fixer.tools import Toolbox


def box(root):
    ev = []
    return Toolbox(root, lambda k, d: ev.append((k, d)), lambda: {"command": "x", "passed": True, "output_tail": ""}), ev


def test_write_limits_and_sandbox(tmp_path):
    t, ev = box(tmp_path)
    assert t.call("write_file", {"path": "a/b.txt", "content": "hi"}).startswith("OK")
    assert (tmp_path / "a" / "b.txt").read_text() == "hi"
    assert ("file", {"path": "a/b.txt", "action": "write"}) in ev
    assert "ERROR" in t.call("write_file", {"path": "../x.txt", "content": "x"})
    assert "ERROR" in t.call("write_file", {"path": ".git/config", "content": "x"})
    assert "ERROR" in t.call("write_file", {"path": "big.txt", "content": "x" * (200 * 1024 + 1)})
    assert "ERROR" in t.call("write_file", {"path": "bin.dat", "content": "a\x00b"})
    assert "ERROR" in t.call("write_file", {"path": ".env", "content": "A=1"})
    assert not (tmp_path.parent / "x.txt").exists()


def test_read_search_tree(tmp_path):
    (tmp_path / "node_modules").mkdir()
    (tmp_path / "node_modules" / "m.js").write_text("hello")
    (tmp_path / ".git").mkdir()
    (tmp_path / "x.py").write_text("a\nneedle here\nc\n")
    (tmp_path / "b.bin").write_bytes(b"\x00\x01")
    t, _ = box(tmp_path)
    tree = t.call("list_tree", {})
    assert "x.py" in tree and "node_modules" not in tree and ".git" not in tree
    assert "x.py:2:needle here" in t.call("search", {"pattern": "needle"})
    assert "2: needle here" in t.call("read_file", {"path": "x.py", "start": 2, "end": 3})
    assert "binary" in t.call("read_file", {"path": "b.bin"})
    assert "ERROR" in t.call("read_file", {"path": "../../etc/passwd"})
    assert "ERROR" in t.call("search", {"pattern": "("})
    assert "unknown tool" in t.call("run_shell", {"cmd": "ls"})


def test_tool_result_redacts_and_caps(tmp_path):
    (tmp_path / "n.txt").write_text("key ghp_" + "z" * 30 + "\n" + "line\n" * 3000)
    t, _ = box(tmp_path)
    out = t.call("read_file", {"path": "n.txt", "end": 400})
    assert "ghp_" not in out and len(out) < 9000


def test_detect_test_command(tmp_path):
    assert detect_test_command(tmp_path) is None
    (tmp_path / "package.json").write_text('{"scripts":{"test":"jest"}}')
    assert detect_test_command(tmp_path)[:2] == ["npm", "test"]
    (tmp_path / "package.json").write_text('{"scripts":{}}')
    (tmp_path / "go.mod").write_text("module x")
    assert detect_test_command(tmp_path)[0] == "go"
    (tmp_path / "pytest.ini").write_text("[pytest]")
    assert "pytest" in detect_test_command(tmp_path)
