#!/usr/bin/env python3
"""Docs check (3 checks). Exit 1 and print which check failed.

1. The 12 expected docs exist (docs still to be written are in ALLOWED_MISSING).
2. Relative markdown links in docs/ resolve.
3. The failure log table in docs/AI-DEVELOPMENT.md has a row dated within 7 days.
"""
import datetime
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# The 12 docs (master plan section 4.1 and review doc 06): README, PRODUCT,
# ARCHITECTURE, DECISIONS (ADR folder), API-CONTRACT, SECURITY, QA, EVALS,
# AI-DEVELOPMENT, DISCLOSURE, AI-USAGE-POLICY, RUNBOOK.
# SECURITY.md is at the repo root in the master plan tree; the rest are in docs/.
EXPECTED = [
    "docs/README.md",
    "docs/PRODUCT.md",
    "docs/ARCHITECTURE.md",
    "docs/decisions/README.md",
    "docs/API-CONTRACT.md",
    "SECURITY.md",
    "docs/QA.md",
    "docs/EVALS.md",
    "docs/AI-DEVELOPMENT.md",
    "docs/DISCLOSURE.md",
    "docs/AI-USAGE-POLICY.md",
    "docs/RUNBOOK.md",
]
# Not written yet. Remove an entry when its file is created.
ALLOWED_MISSING = {
    "docs/README.md",
    "docs/PRODUCT.md",
    "docs/ARCHITECTURE.md",
    "docs/decisions/README.md",
    "docs/API-CONTRACT.md",
    "SECURITY.md",
    "docs/RUNBOOK.md",
}
MAX_AGE_DAYS = 7


def check_exist():
    errors = []
    for rel in EXPECTED:
        if not (ROOT / rel).is_file() and rel not in ALLOWED_MISSING:
            errors.append("missing doc: " + rel)
    for rel in sorted(ALLOWED_MISSING):
        if (ROOT / rel).is_file():
            errors.append(rel + " exists now: remove it from ALLOWED_MISSING")
    return errors


LINK = re.compile(r"\[[^\]]*\]\(([^)\s]+)\)")


def check_links():
    errors = []
    for md in sorted((ROOT / "docs").rglob("*.md")):
        if "plan" in md.relative_to(ROOT / "docs").parts[:1]:
            continue  # plan files have 2 old broken links; ticket A-080 aligns them
        in_fence = False
        for n, line in enumerate(md.read_text(encoding="utf-8").splitlines(), 1):
            if line.strip().startswith("```"):
                in_fence = not in_fence
            if in_fence:
                continue
            for target in LINK.findall(line):
                if re.match(r"^[a-z][a-z0-9+.-]*:", target) or target.startswith("#"):
                    continue
                path = target.split("#")[0]
                if path and not (md.parent / path).resolve().exists():
                    errors.append("%s:%d broken link: %s" % (md.relative_to(ROOT), n, target))
    return errors


def check_failure_log(today=None):
    today = today or datetime.date.today()
    f = ROOT / "docs" / "AI-DEVELOPMENT.md"
    if not f.is_file():
        return ["docs/AI-DEVELOPMENT.md is missing"]
    text = f.read_text(encoding="utf-8")
    m = re.search(r"^## .*Failure log.*$", text, re.M | re.I)
    if not m:
        return ["no 'Failure log' heading in docs/AI-DEVELOPMENT.md"]
    section = text[m.end():]
    nxt = re.search(r"^## ", section, re.M)
    section = section[: nxt.start()] if nxt else section
    dates = []
    for line in section.splitlines():
        row = re.match(r"^\|\s*(\d{4}-\d{2}-\d{2})\s*\|", line)
        if row:
            dates.append(datetime.date.fromisoformat(row.group(1)))
    if not dates:
        return ["failure log has no dated rows"]
    newest = max(dates)
    age = (today - newest).days
    if age > MAX_AGE_DAYS:
        return ["newest failure log row is %s (%d days old, limit %d)" % (newest, age, MAX_AGE_DAYS)]
    return []


def main():
    checks = [
        ("docs-exist", check_exist),
        ("links", check_links),
        ("failure-log-fresh", check_failure_log),
    ]
    failed = False
    for name, fn in checks:
        errs = fn()
        if errs:
            failed = True
            print("FAIL " + name)
            for e in errs:
                print("  - " + e)
        else:
            print("PASS " + name)
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
