"""The ticket queue for the two workers (Claude and OpenCode).

Ticket line format in TASKS.md (one line per ticket):
  - [ ] A-003 [claude] Repository skeleton | needs: A-001,A-002 | check: <command that proves it>
Workers: claude, opencode, owner. A worker only takes tickets tagged for it (or [any]) whose `needs` are all ticked and that nobody has locked.
Commands: next --worker W | lock ID W | unlock ID | status | done ID
"""
from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
TASKS = ROOT / "TASKS.md"
LOCKS = ROOT / ".pipeline-state" / "locks"
LINE = re.compile(r"^- \[(?P<done>[ xX])\] (?P<id>[A-Z]-\d{3}[a-z]?) \[(?P<who>[a-z]+)\] (?P<title>[^|]+?)\s*(?:\|\s*needs:\s*(?P<needs>[^|]*))?\s*(?:\|\s*check:\s*(?P<check>.*))?$")


def read(path: Path = TASKS) -> list[dict]:
    out = []
    for line in path.read_text(encoding="utf-8").splitlines():
        m = LINE.match(line.strip())
        if m:
            needs = [n.strip() for n in (m["needs"] or "").split(",") if n.strip() and n.strip().lower() != "none"]
            out.append({"id": m["id"], "done": m["done"] != " ", "who": m["who"], "title": m["title"].strip(), "needs": needs, "check": (m["check"] or "").strip()})
    return out


def ready(tickets: list[dict], worker: str, locked: set[str]) -> list[dict]:
    done = {t["id"] for t in tickets if t["done"]}
    return [t for t in tickets if not t["done"] and t["id"] not in locked and t["who"] in (worker, "any") and all(n in done for n in t["needs"])]


def locked_ids() -> set[str]:
    return {p.name for p in LOCKS.iterdir()} if LOCKS.exists() else set()


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    sub = ap.add_subparsers(dest="cmd", required=True)
    n = sub.add_parser("next"); n.add_argument("--worker", required=True)
    lk = sub.add_parser("lock"); lk.add_argument("id"); lk.add_argument("worker")
    ul = sub.add_parser("unlock"); ul.add_argument("id")
    sub.add_parser("status")
    d = sub.add_parser("done"); d.add_argument("id")
    a = ap.parse_args(argv)
    tickets = read()
    if a.cmd == "next":
        r = ready(tickets, a.worker, locked_ids())
        if not r:
            return 3  # nothing ready: the worker stops (empty queue, or the next ticket waits for the owner)
        print(r[0]["id"]); return 0
    if a.cmd == "lock":
        LOCKS.mkdir(parents=True, exist_ok=True)
        try:
            (LOCKS / a.id).touch(exist_ok=False)  # exclusive: two workers cannot take the same ticket
        except FileExistsError:
            return 4
        (LOCKS / a.id).write_text(a.worker, encoding="utf-8"); return 0
    if a.cmd == "unlock":
        (LOCKS / a.id).unlink(missing_ok=True); return 0
    if a.cmd == "done":
        text = TASKS.read_text(encoding="utf-8")
        new = re.sub(rf"^- \[ \] ({re.escape(a.id)} )", r"- [x] \1", text, count=1, flags=re.M)
        if new == text:
            return 5
        TASKS.write_text(new, encoding="utf-8"); return 0
    open_ = [t for t in tickets if not t["done"]]
    print(f"{len(tickets) - len(open_)} done, {len(open_)} open")
    for who in ("claude", "opencode", "owner", "any"):
        print(f"  {who}: {sum(1 for t in open_ if t['who'] == who)} open, ready now: {[t['id'] for t in ready(tickets, who, locked_ids())][:5]}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
