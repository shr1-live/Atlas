from pathlib import Path
from atlas_fixer import gitops


def test_untested_work_is_never_ticked(tmp_path: Path):
    (tmp_path / "TASKS.md").write_text("- [ ] W1 thing\n", encoding="utf-8")
    assert gitops.tasks_md_update(tmp_path, "W1 thing", "W1", None, tested=False)
    text = (tmp_path / "TASKS.md").read_text(encoding="utf-8")
    assert "- [ ] W1 thing" in text and "[x]" not in text and "NOT tested" in text


def test_untested_new_line_is_open(tmp_path: Path):
    (tmp_path / "TASKS.md").write_text("# T\n", encoding="utf-8")
    gitops.tasks_md_update(tmp_path, "do a thing", "", None, tested=False)
    assert "- [ ] do a thing" in (tmp_path / "TASKS.md").read_text(encoding="utf-8")


def test_tested_work_is_ticked(tmp_path: Path):
    (tmp_path / "TASKS.md").write_text("- [ ] W1 thing\n", encoding="utf-8")
    gitops.tasks_md_update(tmp_path, "W1 thing", "W1", None, tested=True)
    assert "- [x] W1 thing" in (tmp_path / "TASKS.md").read_text(encoding="utf-8")
