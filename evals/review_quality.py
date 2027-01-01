"""How many known faults does the review of Quality find, and how often does it cry wolf? 30 invented pull requests (review_cases.py).

Usage: python evals/review_quality.py [--out FILE] [--at-once 3] [--only f01,c01]
It runs the real review of Atlas Fixer (`QualityLink.do_review`: reader, then the second model) with the Claude login of this computer.
Only GitHub is replaced: the copy and the change come from evals/review_app. It costs about two Claude runs for each case.
Each case is written to FILE as soon as it is done, and a second start goes on with the rest.

A fault counts as found when a finding names one of its files and speaks of it (the words in review_cases.py). Everything else that is
reported is listed as "extra": a person reads those and decides, a pattern cannot. Nothing here changes a case to fit an answer.
"""
from __future__ import annotations

import argparse
import difflib
import json
import re
import secrets
import shutil
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "fixer"))
sys.path.insert(0, str(ROOT / "evals"))

from atlas_fixer.config import Config  # noqa: E402
from atlas_fixer.jobs import JOB_MARKER, rm_tree  # noqa: E402
from atlas_fixer.quality import QualityLink  # noqa: E402
from review_cases import CASES, Case  # noqa: E402

APP = ROOT / "evals" / "review_app"


def files_of(case: Case) -> dict[str, tuple[str, str]]:
    """path -> (before, after). Every edit must fit exactly once: a case that changes nothing measures nothing."""
    out: dict[str, tuple[str, str]] = {}
    for path, old, new in case[2]:
        before, now = out.get(path) or ((APP / path).read_text(encoding="utf-8"),) * 2
        if now.count(old) != 1:
            raise ValueError(f"{case[0]}: the edit of {path} fits {now.count(old)} times")
        out[path] = before, now.replace(old, new)
    return out


def write(case: Case, root: Path) -> None:
    shutil.copytree(APP, root, ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache"), dirs_exist_ok=True)
    for path, (_, after) in files_of(case).items():
        (root / path).write_text(after, encoding="utf-8")


class Local(QualityLink):
    """The real review, with the copy and the change of one case instead of GitHub."""

    def __init__(self, case: Case, cfg: Config) -> None:
        self.case, self.used = case, []
        budget = SimpleNamespace(add=lambda *a, **k: self.used.append({"model": a[2], "in": a[3], "out": a[4], "cost": a[5], "seconds": a[6]}), over=lambda: False)
        link = SimpleNamespace(cfg={"projects": {}}, key="", manager=SimpleNamespace(budget=budget), stop=threading.Event())
        super().__init__(link, cfg)

    def _copy(self, slug, branch, sha=None):
        folder = self._here() / secrets.token_hex(6)
        (folder / "home").mkdir(parents=True)
        (folder / JOB_MARKER).touch()
        write(self.case, folder / "repo")
        return folder, folder / "repo", "0" * 40

    def change(self, slug, pr):
        out = []
        for path, (before, after) in files_of(self.case).items():
            lines = list(difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=3))[2:]
            plus, minus = (sum(x[:1] == c for x in lines) for c in "+-")
            out.append(f"--- {path} (modified, +{plus} -{minus})\n" + "\n".join(lines))
        return "\n".join(out), list(files_of(self.case)), False


def hits(case: Case, defects: list[dict]) -> list[bool]:
    """Which findings name the known fault."""
    if case[3] is None:
        return [False] * len(defects)
    files, words = case[3]
    return [d["file"] in files and re.search(words, f"{d['title']} {d['reason']}", re.IGNORECASE) is not None for d in defects]


def run(case: Case, cfg: Config) -> dict:
    t = time.monotonic()
    q = Local(case, cfg)
    try:
        _, got = q.do_review({"branch": "main", "body": {"pr": 1, "merge_sha": "0" * 40, "title": case[1]}, "notes": None}, "app", {"slug": "example/app"})
    except Exception as e:  # noqa: BLE001  one that fails is counted, not hidden
        return {"id": case[0], "title": case[1], "error": f"{type(e).__name__}: {e}"[:300], "seconds": round(time.monotonic() - t)}
    return {"id": case[0], "title": case[1], "summary": got["summary"], "try_this": got["try_this"], "defects": [{**d, "hit": h} for d, h in zip(got["defects"], hits(case, got["defects"]))],
            "seconds": round(time.monotonic() - t), "runs": q.used}


def report(rows: list[dict]) -> str:
    fault, clean = [r for r in rows if r["id"][0] == "f"], [r for r in rows if r["id"][0] == "c"]
    done = [r for r in rows if "error" not in r]
    found = [r for r in fault if any(d["hit"] for d in r.get("defects", []))]
    sure = [r for r in found if any(d["hit"] and d["sure"] for d in r["defects"])]
    alarm = [r for r in clean if r.get("defects")]
    extra = [(r["id"], d) for r in rows for d in r.get("defects", []) if not d["hit"]]
    secs = sorted(r["seconds"] for r in done) or [0]
    out = [f"Known faults found: {len(found)} of {len(fault)} ({len(sure)} of them marked sure). Missed: {', '.join(r['id'] for r in fault if r not in found) or 'none'}.",
           f"Clean changes with a finding: {len(alarm)} of {len(clean)} ({', '.join(r['id'] for r in alarm) or 'none'}).",
           f"Could not be reviewed: {len(rows) - len(done)}. Time for one: {secs[len(secs) // 2]} s in the middle, {secs[-1]} s at most.",
           f"Models: {', '.join(sorted({str(u['model']) for r in done for u in r['runs']}))}."]
    out += [f"extra {i}: [{d['severity']}{', sure' if d['sure'] else ''}] {d['file']}:{d['line']} {d['title']}" for i, d in extra]
    return "\n".join(out)


def main() -> int:
    a = argparse.ArgumentParser()
    a.add_argument("--out", default="review-quality.json")
    a.add_argument("--at-once", type=int, default=3)
    a.add_argument("--only", default="")
    o = a.parse_args()
    out, lock = Path(o.out), threading.Lock()
    rows = {r["id"]: r for r in json.loads(out.read_text(encoding="utf-8"))} if out.exists() else {}
    want = [c for c in CASES if (not o.only or c[0] in o.only.split(",")) and ("error" in rows.get(c[0], {"error": 1}))]
    cfg = Config.from_env()
    cfg.workdir = cfg.workdir.with_name("atlas-review-quality")      # not the folder of a running Atlas Fixer: it cleans its own

    def one(case: Case) -> None:
        r = run(case, cfg)
        with lock:
            rows[case[0]] = r
            out.write_text(json.dumps([rows[k] for k in sorted(rows)], indent=1, ensure_ascii=False), encoding="utf-8")
            print(f"{case[0]} {r['seconds']:>4} s  {r.get('error') or [('HIT ' if d['hit'] else '') + d['title'][:90] for d in r['defects']]}", flush=True)
    with ThreadPoolExecutor(o.at_once) as pool:
        list(pool.map(one, want))
    if cfg.workdir.exists():
        rm_tree(cfg.workdir)
    print(report([rows[k] for k in sorted(rows)]))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
