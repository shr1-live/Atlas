import importlib.util
from pathlib import Path


def load():
    path = Path(__file__).resolve().parents[1] / "check_python.py"
    spec = importlib.util.spec_from_file_location("check_python", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_shipped_code_compiles():
    assert load().run_compileall() is True


def test_shipped_code_has_no_pyflakes_findings():
    # Regression: ai/atlas_ai/service/app.py once imported KeyFetcher and UserAccess unused.
    mod = load()
    if importlib.util.find_spec("pyflakes") is None:
        import pytest
        pytest.skip("pyflakes not installed in this venv")
    assert mod.run_pyflakes(strict=True) is True
