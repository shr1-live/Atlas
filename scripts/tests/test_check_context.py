from pathlib import Path
import importlib.util


def load_module():
    path = Path(__file__).resolve().parents[1] / "check-context.py"
    spec = importlib.util.spec_from_file_location("check_context", path)
    mod = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(mod)
    return mod


def write(p: Path, text: str) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")


def test_passes_when_paths_exist(tmp_path):
    mod = load_module()
    write(tmp_path / "CLAUDE.md", "See `docs/context/repo-map.md` and [plan](docs/plan.md).\n")
    write(tmp_path / "docs/context/repo-map.md", "# map\n")
    write(tmp_path / "docs/plan.md", "# plan\n")
    assert mod.main([str(tmp_path)]) == 0


def test_fails_when_path_missing(tmp_path, capsys):
    mod = load_module()
    write(tmp_path / "CLAUDE.md", "See `docs/context/missing.md`.\n")
    write(tmp_path / "docs/context/repo-map.md", "# ok\n")
    assert mod.main([str(tmp_path)]) == 1
    err = capsys.readouterr().out
    assert "FAIL context-paths" in err
    assert "docs/context/missing.md" in err


def test_ignores_urls_and_commands(tmp_path):
    mod = load_module()
    write(
        tmp_path / "CLAUDE.md",
        "See https://example.com/x.md and `python scripts/run.py` and `npm run dev`.\n",
    )
    write(tmp_path / "docs/context/repo-map.md", "# ok\n")
    assert mod.main([str(tmp_path)]) == 0


def test_ignores_commands_that_start_with_env_settings(tmp_path):
    mod = load_module()
    write(tmp_path / "CLAUDE.md", "Run `PYTHONNOUSERSITE=1 python -I -m pytest fixer/tests -q` but see `docs/missing.md`.\n")
    write(tmp_path / "docs/context/repo-map.md", "# ok\n")
    assert mod.main([str(tmp_path)]) == 1  # the real path is still checked
    write(tmp_path / "docs/missing.md", "# ok\n")
    assert mod.main([str(tmp_path)]) == 0


def test_checks_docs_context_files(tmp_path, capsys):
    mod = load_module()
    write(tmp_path / "CLAUDE.md", "# ok\n")
    write(tmp_path / "docs/context/repo-map.md", "Points to `scripts/missing.py`.\n")
    assert mod.main([str(tmp_path)]) == 1
    out = capsys.readouterr().out
    assert "scripts/missing.py" in out


def test_ignores_fenced_code_blocks(tmp_path):
    mod = load_module()
    write(
        tmp_path / "CLAUDE.md",
        "```\n`docs/not-real.md`\n```\nReal: `docs/real.md`\n",
    )
    write(tmp_path / "docs/context/repo-map.md", "# ok\n")
    write(tmp_path / "docs/real.md", "ok\n")
    assert mod.main([str(tmp_path)]) == 0


def test_resolves_relative_to_markdown_file(tmp_path):
    mod = load_module()
    write(tmp_path / "CLAUDE.md", "# ok\n")
    write(tmp_path / "docs/context/repo-map.md", "See [local](../real.md).\n")
    write(tmp_path / "docs/real.md", "ok\n")
    assert mod.main([str(tmp_path)]) == 0


def test_allow_missing_stays_strict():
    # Regression: evals/baseline.json and data/synthetic were once allowed to be missing,
    # which hid stale paths in five context files.
    assert load_module().ALLOW_MISSING == {".env.local"}


def test_real_repo_context_paths_exist():
    mod = load_module()
    assert mod.main([]) == 0
