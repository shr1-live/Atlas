"""A map of a project: which files there are, what is in them, and which ones fit a task. Made fresh for each job, only on this computer.

The AI gets the short list instead of searching through everything: that finds the right place in a large project, and costs less.
"""
from __future__ import annotations

import json
import math
import re
import time
from collections import Counter
from pathlib import Path

from .security import is_artifact_path

MAX_FILES, MAX_SIZE, MAX_WORDS, MAX_S = 6000, 300_000, 4500, 6.0
CODE = {".py", ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cs", ".java", ".kt", ".go", ".rb", ".php", ".rs", ".swift", ".dart", ".vue", ".svelte", ".sql", ".css", ".scss", ".html", ".md"}
_NAMES = re.compile(
    r"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:def|class|function|interface|type|enum|struct|trait|fn|func|record)\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)"
    r"|^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_]\w*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\(|function|<|memo|use)"
    r"|^\s*(?:public|private|protected|internal)\s+(?:[\w<>\[\],?.]+\s+){1,4}([A-Za-z_]\w*)\s*[({]"
    r"|^\s*create\s+(?:or\s+replace\s+)?(?:table|view|function|index|policy)\s+(?:if\s+not\s+exists\s+)?([\w.]+)", re.IGNORECASE)
_HEAD = re.compile(r"^#{1,3}\s+(.{3,80})$")
_STOP = frozenset("the a an and or of to in is it that this for on with as be are was not no do does did has have you your my our all any from at by if then else when "
                  "return import const let var function class def self none true false null new file code change make add use fix repair please should must want need find cause".split())


def parts(text: str) -> list[str]:
    """totalPrice -> total, price. Two letters are too few to say anything."""
    text = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", text)
    out = []
    for w in re.findall(r"[a-zA-Z][a-zA-Z0-9]+", text.replace("_", " ")):
        w = w.lower()
        if len(w) > 2 and w not in _STOP:
            out.append(w[:-1] if w.endswith("s") and not w.endswith("ss") and len(w) > 4 else w)
    return out


class Map:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.files: dict[str, list[str]] = {}
        self._words: dict[str, Counter] = {}
        self._size: dict[str, int] = {}
        self.more = False
        end = time.monotonic() + MAX_S
        for rel in self._list():
            if time.monotonic() > end:                 # a very large project on a slow computer: the rest is only known by its name
                self.files[rel], self._words[rel] = [], Counter({w: 6 for w in parts(rel)})
                self._size[rel] = 6 * len(self._words[rel]) or 1
                continue
            f = root / rel
            try:
                text = f.read_text("utf-8", "replace") if f.stat().st_size <= MAX_SIZE else ""
            except OSError:
                continue
            names = self._names(text, f.suffix.lower())
            self.files[rel] = names
            c: Counter = Counter()
            for w in parts(rel):
                c[w] += 6
            for n in names:
                for w in parts(n):
                    c[w] += 3
            for w in parts(text[:15_000]):
                c[w] += 1
            self._words[rel] = c
            self._size[rel] = sum(c.values()) or 1

    def _list(self) -> list[str]:
        out = []
        for f in sorted(self.root.rglob("*")):
            rel = f.relative_to(self.root).as_posix()
            if f.suffix.lower() not in CODE or f.is_symlink() or not f.is_file() or is_artifact_path(rel) or any(p in ("node_modules", "dist", "build", "bin", "obj", "vendor") or p.startswith(".") for p in rel.split("/")[:-1]) \
                    or re.search(r"\.min\.|\.lock|-lock\.", rel):
                continue
            if len(out) >= MAX_FILES:
                self.more = True
                break
            out.append(rel)
        return out

    @staticmethod
    def _names(text: str, kind: str) -> list[str]:
        out: list[str] = []
        for line in text.splitlines():
            if len(line) > 300:
                continue
            m = _HEAD.match(line) if kind == ".md" else _NAMES.match(line)
            if m:
                n = next(g for g in m.groups() if g)
                if n not in out:
                    out.append(n)
            if len(out) >= 60:
                break
        return out

    def fit(self, task: str, most: int = 12) -> list[str]:
        """The files that fit the words of the task best (BM25), the best one first."""
        ask = Counter(parts(task))
        if not ask or not self._words:
            return []
        n, avg = len(self._words), sum(self._size.values()) / len(self._words)
        score: dict[str, float] = {}
        for w, times in ask.items():
            has = [r for r, c in self._words.items() if w in c]
            if not has:
                continue
            rare = math.log(1 + (n - len(has) + 0.5) / (len(has) + 0.5))
            for r in has:
                tf, size = self._words[r][w], self._size[r]
                score[r] = score.get(r, 0) + rare * min(times, 3) * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * size / avg))
        for r in list(score):                          # a file that the task names with its path is always in
            if r.lower() in task.lower() or Path(r).name.lower() in task.lower():
                score[r] += 100
        best = sorted(score, key=lambda r: (-score[r], r))
        return best[:most]

    def words(self, task: str) -> str:
        if len(self.files) < 8:
            return ""                                  # the file tree says it all
        folders = Counter(r.split("/")[0] if "/" in r else "." for r in self.files)
        out = [f"Project map ({len(self.files)}{'+' if self.more else ''} files; {', '.join(f'{k}: {v}' for k, v in folders.most_common(8))}). The files that fit this task best, with the names in them. A hint, not a limit:"]
        size = len(out[0])
        for r in self.fit(task):
            names = ", ".join(self.files[r][:14])
            line = f"- {r}" + (f": {names}" if names else "")
            if size + len(line) > MAX_WORDS:
                break
            out.append(line[:400])
            size += len(line)
        v = versions(self.root)
        if v:
            out.append(f"Write for the versions that are used here: {v}.")
        return "\n".join(out) + "\n\n" if len(out) > 1 else ""


def versions(root: Path) -> str:
    """The packages with their versions, so that the AI does not write for another one from its memory."""
    out: list[str] = []
    for f in [root / "package.json", *sorted(root.glob("*/package.json"))][:4]:
        try:
            d = json.loads(f.read_text("utf-8"))
            for k in ("dependencies", "devDependencies"):
                out += [f"{n} {str(v).lstrip('^~')}" for n, v in list((d.get(k) or {}).items())[:20] if re.fullmatch(r"[\w@./-]{1,60}", n) and re.fullmatch(r"[\^~]?[\w.-]{1,30}", str(v))]
        except (OSError, ValueError, AttributeError):
            continue
    for f in [root / "requirements.txt", *sorted(root.glob("*/requirements.txt"))][:4]:
        try:
            out += [f"{m.group(1)} {m.group(2)}" for x in f.read_text("utf-8", "replace").splitlines() if (m := re.match(r"\s*([\w.-]{1,60})(?:\[[\w,]+\])?\s*[=~>]=\s*([\w.]{1,30})", x))][:20]
        except OSError:
            continue
    for f in sorted(root.glob("**/*.csproj"))[:4]:
        try:
            t = f.read_text("utf-8", "replace")
            out += [f".NET {x}" for x in re.findall(r"<TargetFramework>([\w.]{1,20})<", t)] + [f"{a} {b}" for a, b in re.findall(r'PackageReference Include="([\w.]{1,60})" Version="([\w.-]{1,30})"', t)[:15]]
        except OSError:
            continue
    return ", ".join(dict.fromkeys(out))[:900]
