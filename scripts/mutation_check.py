"""Tiny mutation check (mutmut does not run on Windows): break one operator at a time in a module, run its tests,
and report which breaks the tests caught (killed) and which they missed (survived).
Usage: python scripts/mutation_check.py ai/atlas_ai/service/limits.py ai/tests/test_property_injection_limits_extract.py [out.md]
The file is always restored, even on Ctrl+C. A surviving mutant is a test gap, not proof the code is wrong."""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

SWAPS = [("<=", "<"), (">=", ">"), ("<", "<="), (">", ">="), ("==", "!="), ("!=", "=="), (" + ", " - "), (" - ", " + "),
         ("True", "False"), ("False", "True"), (" and ", " or "), (" or ", " and "), ("not ", "")]


def mutants(src: str):
    """(line number, old line, new line) for each single swap on a code line (comments, docstrings and strings skipped)."""
    in_doc = False
    for n, line in enumerate(src.split("\n"), 1):
        stripped = line.strip()
        if stripped.count('"""') == 1:
            in_doc = not in_doc
        if in_doc or stripped.startswith(("#", '"""', "def ", "class ", "import ", "from ", "@")) or not stripped:
            continue
        code = re.sub(r'"[^"\n]*"|\'[^\'\n]*\'', lambda m: "S" * len(m.group(0)), line)   # mask strings
        if "#" in code:                                                                      # mask a trailing comment
            code = code[:code.index("#")] + "C" * (len(code) - code.index("#"))
        for old, new in SWAPS:
            i = code.find(old)
            if i >= 0:
                yield n, line, line[:i] + new + line[i + len(old):]


def run_tests(test: str, cwd: Path) -> bool | None:
    """True: tests pass. False: a test failed (mutant killed). None: pytest could not even collect (a syntax error in the mutant): not counted."""
    r = subprocess.run([sys.executable, "-m", "pytest", *test.split(","), "-x", "-q", "-p", "no:cacheprovider"], cwd=cwd,
                       capture_output=True, text=True, timeout=300, env={**__import__("os").environ, "PYTHONNOUSERSITE": "1"})
    if r.returncode in (2, 3, 4):
        return None
    return r.returncode == 0


def main() -> int:
    target, test = Path(sys.argv[1]).resolve(), sys.argv[2]
    out = Path(sys.argv[3]) if len(sys.argv) > 3 else None
    original = target.read_bytes().decode("utf-8")      # bytes: keep CRLF so the restore is exact
    nl = "\r\n" if "\r\n" in original else "\n"
    src = original.replace("\r\n", "\n")
    test = ",".join(str(Path(t).resolve()) for t in test.split(","))     # several test files: comma separated
    cwd = Path(test.split(",")[0]).parent.parent
    if not run_tests(test, cwd):
        print("the tests fail before any mutation; fix that first")
        return 2
    killed, survived = 0, []
    lines = src.split("\n")
    try:
        for n, old, new in mutants(src):
            mutated = lines[:n - 1] + [new] + lines[n:]
            target.write_bytes(nl.join(mutated).encode("utf-8"))
            try:
                ok = run_tests(test, cwd)
            except subprocess.TimeoutExpired:
                ok = False                                                   # a hang counts as caught
            if ok is None:
                continue                                                      # an invalid mutant is neither killed nor alive
            if ok:
                survived.append((n, old.strip(), new.strip()))
            else:
                killed += 1
    finally:
        target.write_bytes(original.encode("utf-8"))
    total = killed + len(survived)
    lines_out = [f"# Mutation check: {target.name}", "", f"Tests: `{test}`. Mutants: {total}. Killed: {killed}. Survived: {len(survived)}. "
                 f"Score: {killed * 100 // max(total, 1)}%.", "", "| Line | Original | Mutant (not caught) |", "|---|---|---|"]
    lines_out += [f"| {n} | `{o}` | `{m}` |" for n, o, m in survived]
    text = "\n".join(lines_out) + "\n"
    print(text)
    if out:
        out.write_text(text, encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
