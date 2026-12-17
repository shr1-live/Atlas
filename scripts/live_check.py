"""Live check for Atlas: is the web app up, do Core and AI answer, how slow is a cold start.

Plain Python, no packages, no sign-in, no secrets. Exit 0 = all good, 1 = something is down or too slow.
    python scripts/live_check.py            # the real Atlas addresses
    python scripts/live_check.py --retries 3 --slow 45
Free Render servers sleep when idle, so the first call may take 25-30 s; each address gets retries before it counts as down.
"""
from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request

WEB = "https://atlas-wheat-eta.vercel.app/ask"
CORE = "https://atlas-d2ir.onrender.com/health/ready"
AI = "https://atlas-ai-vjt0.onrender.com/health/ready"


def probe(url: str, timeout: float) -> tuple[int, float, str]:
    """One GET. Returns (status code or 0, seconds, short body)."""
    t0 = time.monotonic()
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "atlas-live-check"}), timeout=timeout) as r:
            return r.status, time.monotonic() - t0, r.read(300).decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, time.monotonic() - t0, ""
    except Exception as e:  # timeout, DNS, reset
        return 0, time.monotonic() - t0, type(e).__name__


def check(name: str, url: str, retries: int, timeout: float, slow: float, want_ok_json: bool, sleep=time.sleep) -> dict:
    """Try up to `retries` times; the first answer that is 200 (and, for health, status ok) wins."""
    first_secs = None
    for n in range(1, retries + 1):
        code, secs, body = probe(url, timeout)
        first_secs = secs if first_secs is None else first_secs
        ok = code == 200
        if ok and want_ok_json:
            try:
                ok = json.loads(body).get("status") == "ok"
            except ValueError:
                ok = False
        if ok:
            return {"name": name, "ok": True, "code": code, "seconds": round(secs, 1), "attempts": n, "cold": first_secs > 8, "slow": secs > slow, "body": body[:80]}
        sleep(5)
    return {"name": name, "ok": False, "code": code, "seconds": round(secs, 1), "attempts": retries, "cold": False, "slow": True, "body": body[:80]}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--retries", type=int, default=3)
    ap.add_argument("--timeout", type=float, default=60)
    ap.add_argument("--slow", type=float, default=45, help="seconds above which an answer counts as too slow")
    a = ap.parse_args(argv)
    rows = [
        check("web /ask", WEB, a.retries, a.timeout, a.slow, False),
        check("core /health/ready", CORE, a.retries, a.timeout, a.slow, True),
        check("ai /health/ready", AI, a.retries, a.timeout, a.slow, True),
    ]
    bad = False
    for r in rows:
        word = "DOWN" if not r["ok"] else ("SLOW" if r["slow"] else ("ok (was asleep)" if r["cold"] else "ok"))
        bad = bad or not r["ok"] or r["slow"]
        print(f"{word:16} {r['name']:20} code={r['code']} {r['seconds']}s attempts={r['attempts']}")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
