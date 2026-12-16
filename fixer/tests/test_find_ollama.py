"""U-207: find_ollama must not pick up an ollama executable from the current folder."""
import os
import stat

from atlas_fixer import laptop

NAME = "ollama.exe" if os.name == "nt" else "ollama"


def _fake(folder):
    p = folder / NAME
    p.write_text("echo hi\n")
    p.chmod(p.stat().st_mode | stat.S_IXUSR)
    return p


def test_ignores_exe_in_current_folder(tmp_path, monkeypatch):
    _fake(tmp_path)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("PATH", os.pathsep.join(["", ".", str(tmp_path)]))
    monkeypatch.delenv("LOCALAPPDATA", raising=False)
    assert laptop.find_ollama() is None


def test_finds_exe_in_a_real_path_folder(tmp_path, monkeypatch):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    exe = _fake(bin_dir)
    work = tmp_path / "work"
    work.mkdir()
    monkeypatch.chdir(work)
    monkeypatch.setenv("PATH", str(bin_dir))
    assert os.path.samefile(laptop.find_ollama(), exe)
