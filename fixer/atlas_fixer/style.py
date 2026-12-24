"""How this project is written: names, quotes, spaces, colours. Counted from the code itself, so that new files look like the old ones.

Only what is clear is said (at least 4 of 5 the same, and enough examples). It is kept as one line in the memory of the project, where the
person can read, change and delete it.
"""
from __future__ import annotations

import re
import time
from collections import Counter
from pathlib import Path

from .projmap import Map
from .security import is_artifact_path

MAX_FILES, MAX_S = 400, 4.0
LANG = {".py": "Python", ".ts": "TypeScript", ".tsx": "TypeScript", ".js": "JavaScript", ".jsx": "JavaScript", ".cs": "C#", ".go": "Go", ".java": "Java", ".css": "CSS", ".scss": "CSS"}
_SHAPES = (("snake_case", re.compile(r"[a-z][a-z0-9]*(?:_[a-z0-9]+)+")), ("kebab-case", re.compile(r"[a-z][a-z0-9]*(?:-[a-z0-9]+)+")), ("PascalCase", re.compile(r"(?:[A-Z][a-z0-9]+){2,}")), ("camelCase", re.compile(r"[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+")))


def shape(name: str) -> str | None:
    return next((n for n, r in _SHAPES if r.fullmatch(name)), None)      # one plain word says nothing


def clear(c: Counter, least: int = 6) -> str | None:
    n = sum(c.values())
    if n < least:
        return None
    best, k = c.most_common(1)[0]
    return best if k >= 0.8 * n else None


def words(root: Path) -> str:
    """One line, "" when nothing is clear."""
    code: dict[str, dict[str, Counter]] = {}
    files: dict[str, Counter] = {}
    tests: Counter = Counter()
    colors, fonts, corners, variables = Counter(), Counter(), Counter(), Counter()
    end, n = time.monotonic() + MAX_S, 0
    for rel in _files(root):
        if n >= MAX_FILES or time.monotonic() > end:
            break
        f, kind = root / rel, Path(rel).suffix.lower()
        try:
            if f.stat().st_size > 200_000:
                continue
            text = f.read_text("utf-8", "replace")
        except OSError:
            continue
        n += 1
        lang, stem = LANG[kind], Path(rel).stem
        if re.search(r"(?:^test_|_test$|\.test$|\.spec$|Tests?$)", stem):
            tests[re.sub(r"^test_.*", "test_NAME", re.sub(r"^.+(_test|\.test|\.spec|Tests?)$", r"NAME\1", stem)) + kind.replace("x", "") if kind != ".tsx" else re.sub(r"^.+(\.test|\.spec)$", r"NAME\1", stem) + ".ts"] += 1
        elif (s := shape(stem)):
            files.setdefault(kind, Counter())[s] += 1
        if lang == "CSS":
            variables.update(re.findall(r"var\((--[\w-]{2,30})", text))
            colors.update(x.lower() for x in re.findall(r"#[0-9a-fA-F]{6}\b", text))
            fonts.update(x.strip().strip("\"'")[:40] for x in re.findall(r"font-family:\s*([^;,}]{2,60})", text) if "var(" not in x and x.strip() not in ("inherit", "monospace", "sans-serif"))
            corners.update(re.findall(r"border-radius:\s*(\d+px)", text))
            continue
        c = code.setdefault(lang, {k: Counter() for k in ("names", "types", "quotes", "ends", "indent")})
        for name in Map._names(text, kind):
            s = shape(name)
            if s:
                c["types" if name[0].isupper() else "names"][s] += 1
        if lang in ("Python", "TypeScript", "JavaScript"):
            c["quotes"].update({"double quotes": len(re.findall(r'(?<![\w"])"[^"\n]{0,80}"(?!")', text)), "single quotes": len(re.findall(r"(?<![\w'])'[^'\n]{0,80}'(?!')", text))})
        lines = text.splitlines()
        if lang in ("TypeScript", "JavaScript"):
            c["ends"].update("a semicolon at the end" if x.rstrip().endswith(";") else "no semicolons" for x in lines if re.match(r"\s*(?:const|let|return|import)\b.*[\w)\"'`;]$", x.rstrip()))
        ind = Counter("tabs" if x[0] == "\t" else str(len(x) - len(x.lstrip(" "))) for x in lines if x[:1] in (" ", "\t") and x.strip() and not x.lstrip().startswith("*"))
        if ind:
            two = sum(v for k, v in ind.items() if k != "tabs" and int(k) % 4 == 2)
            c["indent"]["tabs" if ind["tabs"] > sum(ind.values()) / 2 else "2 spaces" if two > sum(ind.values()) * 0.15 else "4 spaces"] += 1
    out = []
    for lang, c in code.items():
        said = [x for x in (clear(c["indent"], 3), clear(+c["quotes"], 20), clear(c["ends"], 20)) if x]
        if (k := clear(c["names"])):
            said.append(f"functions in {k}")
        if said:
            out.append(f"{lang}: {', '.join(said)}")
    for kind, c in files.items():
        if (k := clear(c, 5)):
            out.append(f"{kind} files in {k}")
    if (t := clear(tests, 3)):
        out.append(f"tests are {t}")
    look = []
    if sum(variables.values()) > 20:
        look.append("values only as CSS variables such as " + ", ".join(v for v, _ in variables.most_common(5)))
    elif colors:
        look.append("colours " + ", ".join(v for v, _ in colors.most_common(4)))
    if fonts:
        look.append(f"font {fonts.most_common(1)[0][0]}")
    if corners and (k := clear(corners, 5)):
        look.append(f"corners {k}")
    if look:
        out.append("Look: " + ", ".join(look))
    text = ". ".join(out)
    return text if len(text) <= 280 else text[:280].rsplit(",", 1)[0]


def _files(root: Path):
    for f in sorted(root.rglob("*")):
        rel = f.relative_to(root).as_posix()
        if f.suffix.lower() in LANG and f.is_file() and not f.is_symlink() and not is_artifact_path(rel) and ".min." not in rel \
                and not any(p in ("node_modules", "dist", "build", "bin", "obj", "vendor") or p.startswith(".") for p in rel.split("/")[:-1]):
            yield rel
