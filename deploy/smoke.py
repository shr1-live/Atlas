#!/usr/bin/env python3
# DRAFT, NOT DEPLOYED, NOT RUN ON A HOST. Tested only against a local stub server (scripts/tests/test_deploy_smoke.py).
"""Smoke checks for a deployed Atlas (API and AI service). Standard library only.

  python deploy/smoke.py --api https://YOUR-API.onrender.com --ai https://YOUR-AI.onrender.com

Without a token it checks health and that protected routes answer 401.
With a token in the env var ATLAS_SMOKE_TOKEN (a Supabase access token of a synthetic user) it also
calls GET /api/v1/me and POST /v1/ask. The token is read from the environment only and is never printed.
Exit code 0 = all checks passed, 1 = at least one failed, 2 = bad arguments.
Free hosts sleep: the first calls may be slow, so each call is retried (see --retries and --timeout).
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlparse

TOKEN_ENV = "ATLAS_SMOKE_TOKEN"
LOCAL_HOSTS = ("localhost", "127.0.0.1")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):  # a redirect on a health or auth route is a failure, not something to follow
        return None


def call(method: str, url: str, *, token: str = "", body: dict | None = None,
         timeout: float = 30.0, retries: int = 2, wait: float = 3.0) -> tuple[int, str]:
    """Return (status, body text). Status 0 = no answer. Retries only on no answer or 502/503/504."""
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = "Bearer " + token
    opener = urllib.request.build_opener(_NoRedirect)
    status, text = 0, ""
    for attempt in range(retries + 1):
        try:
            req = urllib.request.Request(url, data=data, headers=headers, method=method)
            with opener.open(req, timeout=timeout) as r:
                status, text = r.status, r.read(200_000).decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            status, text = e.code, e.read(200_000).decode("utf-8", "replace")
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            status, text = 0, type(e).__name__
        if status not in (0, 502, 503, 504) or attempt == retries:
            break
        time.sleep(wait)
    return status, text


def _json(text: str):
    try:
        return json.loads(text)
    except ValueError:
        return None


def run(api: str, ai: str, token: str = "", *, timeout: float = 30.0, retries: int = 2,
        wait: float = 3.0, question: str = "How many days of annual leave do I get?") -> list[tuple[str, bool, str]]:
    api, ai = api.rstrip("/"), ai.rstrip("/")
    kw = dict(timeout=timeout, retries=retries, wait=wait)
    out: list[tuple[str, bool, str]] = []

    def add(name: str, ok: bool, detail: str) -> None:
        out.append((name, ok, detail))

    for label, base in (("api", api), ("ai", ai)):
        st, tx = call("GET", base + "/health/live", **kw)
        add(f"{label} /health/live is 200", st == 200, f"status {st}")
        st, tx = call("GET", base + "/health/ready", **kw)
        add(f"{label} /health/ready is 200", st == 200, f"status {st}" + ("" if st == 200 else " " + tx[:120]))
    st, _ = call("GET", api + "/api/v1/me", **kw)
    add("api /api/v1/me without token is 401", st == 401, f"status {st}")
    st, _ = call("POST", ai + "/v1/ask", body={"question": question}, **kw)
    add("ai /v1/ask without token is 401", st == 401, f"status {st}")
    st, _ = call("GET", api + "/api/v1/me", token="not-a-real-token", **kw)
    add("api /api/v1/me with a garbage token is 401", st == 401, f"status {st}")

    if not token:
        add(f"token checks skipped ({TOKEN_ENV} is not set)", True, "skipped")
        return out
    st, tx = call("GET", api + "/api/v1/me", token=token, **kw)
    me = _json(tx) if st == 200 else None
    add("api /api/v1/me with token is 200 and has a role", st == 200 and isinstance(me, dict) and bool(me.get("role")),
        f"status {st}")
    st, tx = call("POST", ai + "/v1/ask", token=token, body={"question": question}, **kw)
    ans = _json(tx) if st == 200 else None
    add("ai /v1/ask with token is 200 (answer or refusal)", st == 200 and isinstance(ans, dict), f"status {st}")
    return out


def _is_safe_base(url: str) -> bool:
    u = urlparse(url)
    return bool(u.hostname) and (u.scheme == "https" or (u.scheme == "http" and u.hostname in LOCAL_HOSTS))


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Atlas deploy smoke checks")
    p.add_argument("--api", required=True, help="API root, for example https://YOUR-API.onrender.com")
    p.add_argument("--ai", required=True, help="AI service root, for example https://YOUR-AI.onrender.com")
    p.add_argument("--timeout", type=float, default=30.0, help="seconds per call (a cold free host needs about 30 to 60)")
    p.add_argument("--retries", type=int, default=2)
    p.add_argument("--wait", type=float, default=3.0, help="seconds between retries")
    a = p.parse_args(argv)
    for url in (a.api, a.ai):
        if not _is_safe_base(url):
            print("refused: use https (http only for localhost): " + url, file=sys.stderr)
            return 2
    results = run(a.api, a.ai, os.environ.get(TOKEN_ENV, ""), timeout=a.timeout, retries=a.retries, wait=a.wait)
    for name, ok, detail in results:
        print(("PASS " if ok else "FAIL ") + name + "  (" + detail + ")")
    failed = [r for r in results if not r[1]]
    print(f"{len(results) - len(failed)} passed, {len(failed)} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
