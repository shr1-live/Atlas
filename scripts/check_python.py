#!/usr/bin/env python3
"""Python hygiene check: compileall plus pyflakes on the shipped Python code.

Usage (repo root): python scripts/check_python.py [--strict]

- compileall: every .py under ai/atlas_ai, evals and scripts must byte-compile.
- pyflakes: no unused imports, undefined names or similar in those folders.
  Test folders and ai/vector_lab (imported lab code) are not checked: tests import
  pytest fixtures on purpose, which pyflakes reports as unused.
pyflakes is listed in ai/requirements-test.txt. If it is not installed the check
prints SKIP for that part and still exits 0, unless --strict is given (then exit 1).
Exit 1 on any finding.
"""
from __future__ import annotations

import compileall
import importlib.util
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FOLDERS = ["ai/atlas_ai", "evals", "scripts"]


def run_compileall() -> bool:
    ok = True
    for folder in FOLDERS:
        # quiet=1 prints only errors; scripts/tests contain no generated code.
        ok &= bool(compileall.compile_dir(str(ROOT / folder), quiet=1, force=True,
                                          rx=None, legacy=False))
    return ok


def run_pyflakes(strict: bool) -> bool:
    if importlib.util.find_spec("pyflakes") is None:
        print("SKIP pyflakes (not installed; pip install -r ai/requirements-test.txt)")
        return not strict
    proc = subprocess.run(
        [sys.executable, "-m", "pyflakes", *FOLDERS],
        cwd=ROOT, capture_output=True, text=True, timeout=300,
    )
    if proc.stdout.strip():
        print(proc.stdout.strip())
    if proc.stderr.strip():
        print(proc.stderr.strip())
    return proc.returncode == 0


def main(argv: list[str] | None = None) -> int:
    strict = "--strict" in (argv if argv is not None else sys.argv[1:])
    ok_compile = run_compileall()
    ok_flakes = run_pyflakes(strict)
    if ok_compile and ok_flakes:
        print("PASS python-hygiene (compileall, pyflakes)")
        return 0
    print("FAIL python-hygiene")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
